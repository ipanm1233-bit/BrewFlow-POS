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
 * Identifies passive status-summary notifications synthesized client-side from current
 * inventory or opname schedules (`notif-stock-*`, `notif-opname-*`).
 */
export function isAutoSynthesizedNotificationId(id: string): boolean {
  return id.startsWith('notif-stock-') || id.startsWith('notif-opname-');
}

/**
 * Determines whether an inventory item should appear in the low-stock warning list.
 * - Assets never trigger consumable low-stock alerts.
 * - Operational supplies only alert when a positive `min_stock_threshold` is configured.
 * - Raw materials & packaging alert when depleted (`<= 0`) or at/below a positive threshold.
 */
export function isInventoryLowStock(item: {
  category_type: string;
  current_stock: number;
  min_stock_threshold: number;
}): boolean {
  if (item.category_type === 'asset') return false;
  const stock = Number(item.current_stock) || 0;
  const threshold = Number(item.min_stock_threshold) || 0;
  if (item.category_type === 'operational') {
    return threshold > 0 && stock <= threshold;
  }
  return stock <= 0 || (threshold > 0 && stock <= threshold);
}

/**
 * Detects ONLY ingredients that newly crossed into low-stock (from `> threshold` to `<= threshold`)
 * or newly became completely depleted (from `> 0` to `<= 0`) on the latest checkout,
 * preventing repeated "Stok Bahan Habis" spam on every subsequent transaction.
 */
export function detectNewlyLowStockItems<
  T extends {
    id: string;
    category_type: string;
    current_stock: number;
    min_stock_threshold: number;
  },
>(prevInventory: T[], nextInventory: T[], touchedIds: ReadonlySet<string>): T[] {
  const prevById = new Map(prevInventory.map((item) => [item.id, item]));
  return nextInventory.filter((nextItem) => {
    if (!touchedIds.has(nextItem.id)) return false;
    if (!isInventoryLowStock(nextItem)) return false;
    const prevItem = prevById.get(nextItem.id);
    if (!prevItem) return true;
    const prevStock = Number(prevItem.current_stock) || 0;
    const nextStock = Number(nextItem.current_stock) || 0;
    const wasAlreadyLow = isInventoryLowStock(prevItem);
    const newlyDepleted = prevStock > 0 && nextStock <= 0;
    return !wasAlreadyLow || newlyDepleted;
  });
}

/**
 * Decides whether a newly arrived notification should ring/pop a device notification
 * for the currently logged-in user on THIS device.
 * - Never alerts for passive auto-synthesized status summaries (`notif-stock-*`, `notif-opname-*`)
 *   so page refreshes and Supabase hydration never repeatedly pop "Stok Habis" toasts.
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
  if (isAutoSynthesizedNotificationId(notification.id)) return false;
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

const UUID_LIKE_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isPersistedRemoteId(id: string): boolean {
  return UUID_LIKE_RE.test(id);
}

/**
 * Reconciles an authoritative remote snapshot of operational notifications from Supabase
 * into local state:
 * - Drops any notifications present in `deletedIds` (prevents stale poll resurrection).
 * - Removes persisted remote UUID notifications that no longer exist in the remote snapshot
 *   (so deletions from another device or the database propagate cleanly, even when remote is `[]`).
 * - Preserves unsynced optimistic local drafts (`ops-notif-...`) until matched with a remote row.
 */
export function reconcileRemoteOperationalNotifications(
  existing: AppNotification[],
  remote: AppNotification[],
  options?: {
    deletedIds?: ReadonlySet<string>;
    limit?: number;
    remoteFetchLimit?: number;
  }
): { merged: AppNotification[]; newlyAdded: AppNotification[] } {
  const deletedIds = options?.deletedIds;
  const limit = options?.limit ?? 60;
  const remoteFetchLimit = options?.remoteFetchLimit ?? 60;

  const filteredRemote = deletedIds
    ? remote.filter((item) => !deletedIds.has(item.id))
    : remote;
  const remoteIds = new Set(filteredRemote.map((item) => item.id));
  const remoteTruncated = remote.length >= remoteFetchLimit;
  const oldestRemoteMs =
    remoteTruncated && remote.length > 0
      ? Math.min(...remote.map((item) => getNotifTimeMs(item)))
      : 0;

  const retainedExisting = existing.filter((item) => {
    if (deletedIds?.has(item.id)) return false;
    if (!isPersistedRemoteId(item.id)) return true; // Keep unsynced optimistic local item
    if (remoteIds.has(item.id)) return true;
    // If remote snapshot was capped at `remoteFetchLimit`, keep older rows outside the window
    if (remoteTruncated && getNotifTimeMs(item) < oldestRemoteMs) return true;
    return false;
  });

  return mergeIncomingOperationalNotifications(retainedExisting, filteredRemote, limit);
}

/**
 * Reconciles an authoritative remote snapshot of restock requests from Supabase into local state,
 * removing persisted UUID requests deleted from the database while keeping unsynced local drafts.
 */
export function reconcileRemoteRestockRequests(
  existing: RestockRequestRecord[],
  remote: RestockRequestRecord[],
  options?: {
    deletedIds?: ReadonlySet<string>;
    limit?: number;
    remoteFetchLimit?: number;
  }
): RestockRequestRecord[] {
  const deletedIds = options?.deletedIds;
  const limit = options?.limit ?? 100;
  const remoteFetchLimit = options?.remoteFetchLimit ?? 60;

  const filteredRemote = deletedIds
    ? remote.filter((item) => !deletedIds.has(item.id))
    : remote;
  const remoteIds = new Set(filteredRemote.map((item) => item.id));
  const remoteTruncated = remote.length >= remoteFetchLimit;
  const oldestRemoteMs =
    remoteTruncated && remote.length > 0
      ? Math.min(...remote.map((item) => Date.parse(item.created_at) || 0))
      : 0;

  const retainedExisting = existing.filter((item) => {
    if (deletedIds?.has(item.id)) return false;
    if (!isPersistedRemoteId(item.id)) return true; // Keep unsynced optimistic local draft
    if (remoteIds.has(item.id)) return true;
    if (remoteTruncated && (Date.parse(item.created_at) || 0) < oldestRemoteMs) return true;
    return false;
  });

  return mergeIncomingRestockRequests(retainedExisting, filteredRemote, limit);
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
