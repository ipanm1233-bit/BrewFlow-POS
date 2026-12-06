import test from 'node:test';
import assert from 'node:assert/strict';
import type { AppNotification, InventoryItem, RestockRequestRecord } from '../types';
import {
  buildVendorOrderMessage,
  buildVendorWhatsAppUrl,
  countUnreadForRole,
  detectNewlyLowStockItems,
  isAutoSynthesizedNotificationId,
  isInventoryLowStock,
  isNotificationVisibleForRole,
  mergeIncomingOperationalNotifications,
  mergeIncomingRestockRequests,
  normalizeVendorWhatsAppPhone,
  reconcileRemoteOperationalNotifications,
  reconcileRemoteRestockRequests,
  shouldAlertDeviceForNotification,
} from './operationalNotifications';

const sampleNotifs: AppNotification[] = [
  {
    id: 'n1',
    type: 'new_order',
    title: 'Orderan Masuk #BF-001',
    message: 'Rp 65.000 oleh Kasir Dimas',
    targetPage: 'orders',
    targetRoles: ['owner', 'manager'],
    timestamp: 'Baru saja',
    unread: true,
  },
  {
    id: 'n2',
    type: 'owner_message',
    title: 'Pesan dari Owner',
    message: 'Pastikan stok susu dicek sebelum shift sore.',
    targetPage: 'pos',
    targetRoles: ['cashier'],
    timestamp: 'Baru saja',
    unread: true,
  },
  {
    id: 'n3',
    type: 'restock_request',
    title: 'Permintaan Restock dari Kasir',
    message: 'Susu Fresh Milk hampir habis, butuh 5000 ml.',
    targetPage: 'purchasing',
    targetRoles: ['owner', 'manager'],
    timestamp: 'Baru saja',
    unread: false,
  },
];

test('isNotificationVisibleForRole and countUnreadForRole enforce strict role targeting', () => {
  assert.equal(isNotificationVisibleForRole(sampleNotifs[0], 'owner'), true);
  assert.equal(isNotificationVisibleForRole(sampleNotifs[0], 'cashier'), false);
  assert.equal(isNotificationVisibleForRole(sampleNotifs[1], 'cashier'), true);
  assert.equal(isNotificationVisibleForRole(sampleNotifs[1], 'owner'), false);

  assert.equal(countUnreadForRole(sampleNotifs, 'owner'), 1);
  assert.equal(countUnreadForRole(sampleNotifs, 'cashier'), 1);
});

test('shouldAlertDeviceForNotification delivers Kasir restock request to Owner & Manager without self-buzzing Kasir', () => {
  const restockNotif: AppNotification = {
    id: 'uuid-req-notif-1',
    type: 'restock_request',
    title: 'Permintaan Restock (Mendesak)',
    message: 'Kasir Rina mengajukan pembelian Susu Fresh Milk sejumlah 5000 ml.',
    targetPage: 'purchasing',
    targetRoles: ['owner', 'manager'],
    senderName: 'Kasir Rina',
    senderRole: 'cashier',
    timestamp: '15:30',
    createdAt: '2026-12-01T08:30:00.000Z',
    unread: true,
  };

  assert.equal(
    shouldAlertDeviceForNotification({
      notification: restockNotif,
      activeUserRole: 'owner',
      activeUserName: 'Neny Andrika',
      seenIds: new Set(),
    }),
    true
  );

  assert.equal(
    shouldAlertDeviceForNotification({
      notification: restockNotif,
      activeUserRole: 'manager',
      activeUserName: 'Manager Shift',
      seenIds: new Set(),
    }),
    true
  );

  assert.equal(
    shouldAlertDeviceForNotification({
      notification: restockNotif,
      activeUserRole: 'cashier',
      activeUserName: 'Kasir Rina',
      seenIds: new Set(),
    }),
    false
  );
});

test('shouldAlertDeviceForNotification delivers Owner message & restock update to Kasir while suppressing Owner self-alert', () => {
  const ownerUpdateNotif: AppNotification = {
    id: 'uuid-owner-update-1',
    type: 'purchase',
    title: 'Update Restock: Susu Fresh Milk',
    message: 'Permintaan restock Susu Fresh Milk sedang diproses oleh Neny Andrika.',
    targetPage: 'pos',
    targetRoles: ['cashier', 'manager', 'owner'],
    senderName: 'Neny Andrika',
    senderRole: 'owner',
    timestamp: '15:35',
    createdAt: '2026-12-01T08:35:00.000Z',
    unread: true,
  };

  // Kasir device MUST ring/alert
  assert.equal(
    shouldAlertDeviceForNotification({
      notification: ownerUpdateNotif,
      activeUserRole: 'cashier',
      activeUserName: 'Kasir Rina',
      seenIds: new Set(),
    }),
    true
  );

  // Owner device (same sender) MUST NOT self-alert
  assert.equal(
    shouldAlertDeviceForNotification({
      notification: ownerUpdateNotif,
      activeUserRole: 'owner',
      activeUserName: 'Neny Andrika',
      seenIds: new Set(),
    }),
    false
  );

  // Locally dispatched notification ID is also suppressed
  assert.equal(
    shouldAlertDeviceForNotification({
      notification: ownerUpdateNotif,
      activeUserRole: 'manager',
      activeUserName: 'Budi',
      seenIds: new Set(),
      locallyDispatchedIds: new Set(['uuid-owner-update-1']),
    }),
    false
  );
});

test('mergeIncomingOperationalNotifications deduplicates optimistic local IDs with persisted Supabase UUIDs', () => {
  const optimistic: AppNotification = {
    id: 'ops-notif-1764578000000-abcd',
    type: 'restock_request',
    title: 'Permintaan Restock (Mendesak)',
    message: 'Kasir mengajukan Susu Fresh Milk 3000 ml.',
    targetPage: 'purchasing',
    targetRoles: ['owner', 'manager'],
    senderName: 'Kasir',
    senderRole: 'cashier',
    timestamp: '15:40',
    createdAt: '2026-12-01T08:40:00.000Z',
    unread: true,
  };

  const persistedFromRealtime: AppNotification = {
    ...optimistic,
    id: '550e8400-e29b-41d4-a716-446655440000',
    createdAt: '2026-12-01T08:40:02.000Z',
  };

  const brandNewFromOtherDevice: AppNotification = {
    id: '550e8400-e29b-41d4-a716-446655440001',
    type: 'owner_message',
    title: 'Pesan dari Owner',
    message: 'Susu segera dikirim kurir jam 4 sore.',
    targetPage: 'pos',
    targetRoles: ['cashier'],
    senderName: 'Owner',
    senderRole: 'owner',
    timestamp: '15:41',
    createdAt: '2026-12-01T08:41:00.000Z',
    unread: true,
  };

  const { merged, newlyAdded } = mergeIncomingOperationalNotifications(
    [optimistic],
    [persistedFromRealtime, brandNewFromOtherDevice]
  );

  assert.equal(merged.length, 2);
  assert.equal(merged[0].id, '550e8400-e29b-41d4-a716-446655440001');
  assert.equal(merged[1].id, '550e8400-e29b-41d4-a716-446655440000');
  assert.equal(newlyAdded.length, 1);
  assert.equal(newlyAdded[0].id, '550e8400-e29b-41d4-a716-446655440001');
});

test('mergeIncomingRestockRequests reconciles optimistic requests and applies status updates', () => {
  const localReq: RestockRequestRecord = {
    id: 'req-1764578000000-xyz',
    inventory_item_id: 'inv-1',
    item_name: 'Susu Fresh Milk',
    unit: 'ml',
    current_stock: 500,
    requested_quantity: 5000,
    urgency: 'urgent',
    requested_by_id: 'emp-1',
    requested_by_name: 'Kasir Rina',
    requested_by_role: 'cashier',
    status: 'pending',
    created_at: '2026-12-01T08:40:00.000Z',
    updated_at: '2026-12-01T08:40:00.000Z',
  };

  const remoteUpdated: RestockRequestRecord = {
    ...localReq,
    id: '660e8400-e29b-41d4-a716-446655440000',
    status: 'ordered',
    handled_by_name: 'Neny Andrika',
    created_at: '2026-12-01T08:40:01.000Z',
    updated_at: '2026-12-01T08:42:00.000Z',
  };

  const merged = mergeIncomingRestockRequests([localReq], [remoteUpdated]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].id, '660e8400-e29b-41d4-a716-446655440000');
  assert.equal(merged[0].status, 'ordered');
  assert.equal(merged[0].handled_by_name, 'Neny Andrika');
});

test('normalizeVendorWhatsAppPhone converts Indonesian formats to 62xxx', () => {
  assert.equal(normalizeVendorWhatsAppPhone('0812-3456-7890'), '6281234567890');
  assert.equal(normalizeVendorWhatsAppPhone('+62 813 9988 7766'), '6281399887766');
  assert.equal(normalizeVendorWhatsAppPhone('85712345678'), '6285712345678');
  assert.equal(normalizeVendorWhatsAppPhone(''), '');
});

test('buildVendorOrderMessage and buildVendorWhatsAppUrl generate formatted PO text & link', () => {
  const msg = buildVendorOrderMessage({
    vendor: { name: 'PT Kopi Nusantara', contact_person: 'Pak Budi' },
    shopName: 'BrewFlow Coffee',
    items: [
      { itemName: 'Biji Kopi Arabica', quantity: 5000, unit: 'gr' },
      { itemName: 'Sirup Gula Aren', quantity: 2000, unit: 'ml' },
    ],
    notes: 'Mohon dikirim besok pagi sebelum jam 09:00.',
  });

  assert.ok(msg.includes('Halo Pak Budi (PT Kopi Nusantara)'));
  assert.ok(msg.includes('1. Biji Kopi Arabica — 5000 gr'));
  assert.ok(msg.includes('2. Sirup Gula Aren — 2000 ml'));
  assert.ok(msg.includes('Mohon dikirim besok pagi sebelum jam 09:00.'));

  const url = buildVendorWhatsAppUrl('0812-8800-1122', msg);
  assert.ok(url?.startsWith('https://wa.me/6281288001122?text='));
});

test('reconcileRemoteOperationalNotifications removes DB-deleted UUID notifications and blocks stale poll resurrection', () => {
  const persistedA: AppNotification = {
    id: '550e8400-e29b-41d4-a716-446655440010',
    type: 'restock_request',
    title: 'Permintaan Restock A',
    message: 'Susu menipis',
    targetPage: 'purchasing',
    targetRoles: ['owner'],
    timestamp: '10:00',
    createdAt: '2026-12-01T03:00:00.000Z',
    unread: true,
  };
  const persistedB: AppNotification = {
    id: '550e8400-e29b-41d4-a716-446655440011',
    type: 'owner_message',
    title: 'Pesan B',
    message: 'Cek mesin kopi',
    targetPage: 'pos',
    targetRoles: ['owner', 'cashier'],
    timestamp: '10:05',
    createdAt: '2026-12-01T03:05:00.000Z',
    unread: true,
  };
  const optimisticLocal: AppNotification = {
    id: 'ops-notif-1764578500000-zz99',
    type: 'owner_message',
    title: 'Draft Lokal',
    message: 'Belum selesai sync',
    targetPage: 'pos',
    targetRoles: ['owner'],
    timestamp: '10:06',
    createdAt: '2026-12-01T03:06:00.000Z',
    unread: true,
  };

  // Remote deleted persistedA (only persistedB returned), and persistedB is in local deletedIds (in-flight delete)
  const { merged } = reconcileRemoteOperationalNotifications(
    [persistedA, persistedB, optimisticLocal],
    [persistedB],
    { deletedIds: new Set([persistedB.id]) }
  );

  // persistedA removed because absent in remote; persistedB blocked by deletedIds; optimisticLocal kept
  assert.deepEqual(
    merged.map((n) => n.id),
    [optimisticLocal.id]
  );

  // When remote returns empty array [], all persisted UUID rows are cleared cleanly
  const cleared = reconcileRemoteOperationalNotifications([persistedA, persistedB], []);
  assert.equal(cleared.merged.length, 0);
});

test('reconcileRemoteRestockRequests propagates remote deletions and suppresses stale poll resurrection', () => {
  const reqA: RestockRequestRecord = {
    id: '660e8400-e29b-41d4-a716-446655440020',
    inventory_item_id: 'inv-1',
    item_name: 'Susu Fresh Milk',
    unit: 'ml',
    current_stock: 500,
    requested_quantity: 5000,
    urgency: 'urgent',
    requested_by_id: 'emp-1',
    requested_by_name: 'Kasir Rina',
    requested_by_role: 'cashier',
    status: 'pending',
    created_at: '2026-12-01T03:00:00.000Z',
    updated_at: '2026-12-01T03:00:00.000Z',
  };
  const reqB: RestockRequestRecord = {
    ...reqA,
    id: '660e8400-e29b-41d4-a716-446655440021',
    item_name: 'Cup 16oz',
    unit: 'pcs',
    created_at: '2026-12-01T03:05:00.000Z',
    updated_at: '2026-12-01T03:05:00.000Z',
  };
  const localDraft: RestockRequestRecord = {
    ...reqA,
    id: 'req-1764578600000-ab12',
    item_name: 'Sirup Vanilla',
    created_at: '2026-12-01T03:06:00.000Z',
    updated_at: '2026-12-01T03:06:00.000Z',
  };

  // Remote deleted reqA; reqB was just deleted locally; localDraft hasn't synced yet
  const reconciled = reconcileRemoteRestockRequests([reqA, reqB, localDraft], [reqB], {
    deletedIds: new Set([reqB.id]),
  });
  assert.deepEqual(
    reconciled.map((r) => r.id),
    [localDraft.id]
  );

  // Remote empty snapshot removes all previously synced restock cards
  const emptied = reconcileRemoteRestockRequests([reqA, reqB], []);
  assert.equal(emptied.length, 0);
});

test('shouldAlertDeviceForNotification never fires live toast/push for auto-synthesized stock/opname IDs', () => {
  assert.equal(isAutoSynthesizedNotificationId('notif-stock-inv-1'), true);
  assert.equal(isAutoSynthesizedNotificationId('notif-opname-sch-1'), true);
  assert.equal(isAutoSynthesizedNotificationId('ops-notif-123'), false);

  const autoStockNotif: AppNotification = {
    id: 'notif-stock-550e8400-e29b-41d4-a716-446655440099',
    type: 'low_stock',
    title: 'Stok Habis: Susu Fresh Milk',
    message: 'Susu Fresh Milk HABIS (0 ml).',
    targetPage: 'inventory',
    targetRoles: ['owner', 'manager', 'cashier'],
    timestamp: 'Otomatis',
    unread: true,
  };

  assert.equal(
    shouldAlertDeviceForNotification({
      notification: autoStockNotif,
      activeUserRole: 'owner',
      activeUserName: 'Neny Andrika',
      seenIds: new Set(),
    }),
    false
  );
});

test('isInventoryLowStock ignores assets and unconfigured operational items while flagging low/depleted consumables', () => {
  const base: InventoryItem = {
    id: 'inv-1',
    name: 'Susu Fresh Milk',
    sku: 'RM-01',
    category_type: 'raw_material',
    unit: 'ml',
    current_stock: 0,
    min_stock_threshold: 1000,
    last_purchase_price: 25,
    updated_at: '2026-12-01T00:00:00.000Z',
  };

  assert.equal(isInventoryLowStock(base), true);
  assert.equal(isInventoryLowStock({ ...base, current_stock: 2500 }), false);
  assert.equal(isInventoryLowStock({ ...base, category_type: 'asset', current_stock: 0, min_stock_threshold: 0 }), false);
  assert.equal(
    isInventoryLowStock({ ...base, category_type: 'operational', current_stock: 0, min_stock_threshold: 0 }),
    false
  );
  assert.equal(
    isInventoryLowStock({ ...base, category_type: 'operational', current_stock: 1, min_stock_threshold: 2 }),
    true
  );
});

test('detectNewlyLowStockItems fires only on transition to low/zero stock and suppresses repeat alerts', () => {
  const milkOk: InventoryItem = {
    id: 'inv-milk',
    name: 'Susu Fresh Milk',
    sku: 'RM-MILK',
    category_type: 'raw_material',
    unit: 'ml',
    current_stock: 1200,
    min_stock_threshold: 1000,
    last_purchase_price: 20,
    updated_at: '2026-12-01T00:00:00.000Z',
  };
  const syrupAlreadyLow: InventoryItem = {
    id: 'inv-syrup',
    name: 'Sirup Gula Aren',
    sku: 'RM-SYRUP',
    category_type: 'raw_material',
    unit: 'ml',
    current_stock: 300,
    min_stock_threshold: 500,
    last_purchase_price: 40,
    updated_at: '2026-12-01T00:00:00.000Z',
  };
  const cupAlreadyZero: InventoryItem = {
    id: 'inv-cup',
    name: 'Cup 16oz',
    sku: 'PK-CUP',
    category_type: 'packaging',
    unit: 'pcs',
    current_stock: 0,
    min_stock_threshold: 50,
    last_purchase_price: 500,
    updated_at: '2026-12-01T00:00:00.000Z',
  };

  // Milk crosses 1200 -> 900 (newly low: YES); Syrup stays low 300 -> 250 (NO); Cup stays 0 -> 0 (NO)
  const firstDrop = detectNewlyLowStockItems(
    [milkOk, syrupAlreadyLow, cupAlreadyZero],
    [
      { ...milkOk, current_stock: 900 },
      { ...syrupAlreadyLow, current_stock: 250 },
      { ...cupAlreadyZero, current_stock: 0 },
    ],
    new Set(['inv-milk', 'inv-syrup', 'inv-cup'])
  );
  assert.deepEqual(
    firstDrop.map((i) => i.id),
    ['inv-milk']
  );

  // Syrup drops from 250 -> 0 (newly depleted: YES)
  const hitZero = detectNewlyLowStockItems(
    [{ ...syrupAlreadyLow, current_stock: 250 }],
    [{ ...syrupAlreadyLow, current_stock: 0 }],
    new Set(['inv-syrup'])
  );
  assert.deepEqual(
    hitZero.map((i) => i.id),
    ['inv-syrup']
  );
});

