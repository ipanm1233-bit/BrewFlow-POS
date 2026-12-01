import type { AppNotification, RestockRequestRecord, UserRole, VendorRecord } from '../types';

/**
 * Checks whether a given operational notification should be displayed for the active role.
 */
export function isNotificationVisibleForRole(
  notification: AppNotification,
  role: UserRole
): boolean {
  if (!notification.targetRoles || notification.targetRoles.length === 0) {
    return true;
  }
  return notification.targetRoles.includes(role);
}

/**
 * Counts unread notifications visible to the active role.
 */
export function countUnreadForRole(
  notifications: AppNotification[],
  role: UserRole
): number {
  return notifications.filter(
    (notif) => notif.unread && isNotificationVisibleForRole(notif, role)
  ).length;
}

const PEER_TO_PEER_TYPES: ReadonlySet<AppNotification['type']> = new Set([
  'restock_request',
  'owner_message',
  'purchase',
  'new_order',
]);

/**
 * Decides whether a newly arrived notification should ring/pop a device notification
 * for the currently logged-in user on THIS device.
 * - Never alerts for already-read or already-seen notifications.
 * - Never self-alerts the device that originated the notification (`locallyDispatchedIds`).
 * - Never self-alerts the same sender (`senderRole` + `senderName`) on peer-to-peer events
 *   when Realtime echoes the row back from Supabase.
 * - Always delivers when the active user's role is targeted (e.g. Kasir -> Owner restock,
 *   Owner -> Kasir message or restock status update).
 */
export function shouldAlertDeviceForNotification(params: {
  notification: AppNotification;
  activeUserRole: UserRole;
  activeUserName?: string;
  seenIds: ReadonlySet<string>;
  locallyDispatchedIds?: ReadonlySet<string>;
}): boolean {
  const { notification, activeUserRole, activeUserName, seenIds, locallyDispatchedIds } = params;
  if (!notification.unread) return false;
  if (seenIds.has(notification.id)) return false;
  if (locallyDispatchedIds?.has(notification.id)) return false;
  if (!isNotificationVisibleForRole(notification, activeUserRole)) return false;

  if (PEER_TO_PEER_TYPES.has(notification.type)) {
    const senderRole = notification.senderRole;
    const normalizedSender = (notification.senderName ?? '').trim().toLowerCase();
    const normalizedActive = (activeUserName ?? '').trim().toLowerCase();
    if (
      senderRole &&
      senderRole === activeUserRole &&
      normalizedSender.length > 0 &&
      normalizedActive.length > 0 &&
      normalizedSender === normalizedActive
    ) {
      return false;
    }
  }

  return true;
}

function getNotifTimeMs(notif: AppNotification): number {
  if (!notif.createdAt) return 0;
  const parsed = Date.parse(notif.createdAt);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Merges remote (Supabase Realtime / polling) notifications into local state without duplicating
 * optimistic `ops-notif-...` entries that were just saved and echoed back with a UUID.
 */
export function mergeIncomingOperationalNotifications(
  existing: AppNotification[],
  incoming: AppNotification[],
  limit = 60
): { merged: AppNotification[]; newlyAdded: AppNotification[] } {
  const next = [...existing];
  const newlyAdded: AppNotification[] = [];

  for (const item of incoming) {
    const exactIdx = next.findIndex((n) => n.id === item.id);
    if (exactIdx >= 0) {
      next[exactIdx] = {
        ...next[exactIdx],
        ...item,
        unread: next[exactIdx].unread && item.unread,
      };
      continue;
    }

    // Reconcile optimistic local notification with its newly persisted Supabase UUID row
    const itemMs = getNotifTimeMs(item);
    const optimisticIdx = next.findIndex((n) => {
      if (!n.id.startsWith('ops-notif-')) return false;
      if (n.type !== item.type || n.title !== item.title || n.message !== item.message) {
        return false;
      }
      const diffMs = Math.abs(getNotifTimeMs(n) - itemMs);
      return diffMs <= 30_000;
    });

    if (optimisticIdx >= 0) {
      next[optimisticIdx] = {
        ...item,
        unread: next[optimisticIdx].unread && item.unread,
      };
      continue;
    }

    next.push(item);
    newlyAdded.push(item);
  }

  next.sort((a, b) => getNotifTimeMs(b) - getNotifTimeMs(a));
  return {
    merged: next.slice(0, limit),
    newlyAdded,
  };
}

/**
 * Merges incoming remote restock requests (from Realtime or polling) into local state cleanly.
 */
export function mergeIncomingRestockRequests(
  existing: RestockRequestRecord[],
  incoming: RestockRequestRecord[],
  limit = 100
): RestockRequestRecord[] {
  const next = [...existing];

  for (const item of incoming) {
    const exactIdx = next.findIndex((r) => r.id === item.id);
    if (exactIdx >= 0) {
      next[exactIdx] = { ...next[exactIdx], ...item };
      continue;
    }

    const itemMs = Date.parse(item.created_at) || 0;
    const optimisticIdx = next.findIndex((r) => {
      if (!r.id.startsWith('req-')) return false;
      if (
        r.item_name !== item.item_name ||
        r.requested_quantity !== item.requested_quantity ||
        r.requested_by_name !== item.requested_by_name
      ) {
        return false;
      }
      return Math.abs((Date.parse(r.created_at) || 0) - itemMs) <= 30_000;
    });

    if (optimisticIdx >= 0) {
      next[optimisticIdx] = item;
      continue;
    }

    next.push(item);
  }

  next.sort((a, b) => (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0));
  return next.slice(0, limit);
}

/**
 * Normalizes an Indonesian phone/WhatsApp number to digits starting with 62 for wa.me links.
 */
export function normalizeVendorWhatsAppPhone(rawPhone: string): string {
  const digits = rawPhone.replace(/\D+/g, '');
  if (!digits) return '';
  if (digits.startsWith('62')) return digits;
  if (digits.startsWith('0')) return `62${digits.slice(1)}`;
  if (digits.startsWith('8')) return `62${digits}`;
  return digits;
}

export interface VendorOrderLineDraft {
  itemName: string;
  quantity: number;
  unit: string;
}

/**
 * Builds a clean, polite Indonesian Purchase Order message ready for WhatsApp or clipboard copy.
 */
export function buildVendorOrderMessage(params: {
  vendor: Pick<VendorRecord, 'name' | 'contact_person'>;
  shopName: string;
  items: VendorOrderLineDraft[];
  notes?: string;
}): string {
  const greetingName = params.vendor.contact_person.trim() || params.vendor.name.trim();
  const lines = [
    `Halo ${greetingName} (${params.vendor.name}),`,
    `Kami dari *${params.shopName}* ingin melakukan pemesanan restock barang berikut:`,
    '',
  ];

  if (params.items.length === 0) {
    lines.push('- Mohon info ketersediaan stok & daftar harga terbaru.');
  } else {
    params.items.forEach((item, idx) => {
      lines.push(`${idx + 1}. ${item.itemName} — ${item.quantity} ${item.unit}`);
    });
  }

  if (params.notes?.trim()) {
    lines.push('', `Catatan: ${params.notes.trim()}`);
  }

  lines.push('', 'Mohon konfirmasi total tagihan & estimasi jadwal pengiriman. Terima kasih!');
  return lines.join('\n');
}

/**
 * Builds a wa.me deep link with encoded Purchase Order text.
 */
export function buildVendorWhatsAppUrl(phone: string, message: string): string | null {
  const normalized = normalizeVendorWhatsAppPhone(phone);
  if (!normalized) return null;
  return `https://wa.me/${normalized}?text=${encodeURIComponent(message)}`;
}
