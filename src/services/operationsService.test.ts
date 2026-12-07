import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyPurchaseToInventory,
  buildMenuSupabasePayloads,
  buildStoreSettingsSupabasePayload,
  diffMenuRecipesForSync,
  formatInventoryDeleteErrorMessage,
  formatMenuDeleteErrorMessage,
  getInventoryStockStatus,
  haveMenuRecipesChanged,
  isInventoryForeignKeyError,
  isMenuForeignKeyError,
  mergeInventoryWithNewItems,
  persistStockOpnameToSupabase,
  removeInventoryAndPruneRecipes,
  shouldOmitMenuImageFromDb,
  verifyPersistedMenuImage,
  verifyPersistedMenuPrice,
} from './operationsService';
import {
  buildMissingCatalog80sRecipesForExistingMenus,
  countMenusWithMissingCatalog80sRecipes,
} from '../data/clientCatalog80s';
import { isUuid } from './supabaseHydrationService';
import { getAppSessionToken, setAppSessionToken } from '../lib/supabase';
import { calculateMenuHpp } from '../utils/posCalculations';
import type { InventoryItem, MenuItem, PurchaseItemRecord, StoreSettings } from '../types';

const seedInventory: InventoryItem[] = [
  {
    id: 'inv-coffee',
    name: 'Biji Kopi House Blend',
    sku: 'RM-001',
    category_type: 'raw_material',
    unit: 'gr',
    current_stock: 200,
    min_stock_threshold: 500,
    last_purchase_price: 250,
    updated_at: '2026-11-25T08:00:00Z',
  },
  {
    id: 'inv-milk',
    name: 'Susu Fresh Milk',
    sku: 'RM-002',
    category_type: 'raw_material',
    unit: 'ml',
    current_stock: 1800,
    min_stock_threshold: 2000,
    last_purchase_price: 22,
    updated_at: '2026-11-25T08:00:00Z',
  },
  {
    id: 'inv-cup',
    name: 'Cup 16oz',
    sku: 'PK-001',
    category_type: 'packaging',
    unit: 'pcs',
    current_stock: 300,
    min_stock_threshold: 50,
    last_purchase_price: 950,
    updated_at: '2026-11-25T08:00:00Z',
  },
  {
    id: 'inv-machine',
    name: 'Mesin Espresso',
    sku: 'AS-001',
    category_type: 'asset',
    unit: 'unit',
    current_stock: 1,
    min_stock_threshold: 0,
    last_purchase_price: 45000000,
    asset_condition: 'Baik',
    updated_at: '2026-11-25T08:00:00Z',
  },
];

const seedMenus: MenuItem[] = [
  {
    id: 'menu-1',
    category_id: 'cat-coffee',
    name: 'Es Kopi Susu',
    description: 'Signature',
    selling_price: 28000,
    is_available: true,
    visual_tone: 'latte',
    recipes: [
      { id: 'r1', menu_id: 'menu-1', inventory_item_id: 'inv-coffee', quantity_needed: 18 },
      { id: 'r2', menu_id: 'menu-1', inventory_item_id: 'inv-milk', quantity_needed: 120 },
      { id: 'r3', menu_id: 'menu-1', inventory_item_id: 'inv-cup', quantity_needed: 1 },
    ],
  },
];

test('getInventoryStockStatus distinguishes critical, low, ok, and asset rows', () => {
  assert.equal(getInventoryStockStatus(seedInventory[0]), 'critical'); // 200 <= 250 (50% of 500)
  assert.equal(getInventoryStockStatus(seedInventory[1]), 'low'); // 1800 <= 2000
  assert.equal(getInventoryStockStatus(seedInventory[2]), 'ok'); // 300 > 50
  assert.equal(getInventoryStockStatus(seedInventory[3]), 'asset');
});

test('applyPurchaseToInventory increments stock, updates last_purchase_price, and cascades to HPP', () => {
  const beforeHpp = calculateMenuHpp(
    seedMenus[0].selling_price,
    seedMenus[0].recipes,
    seedInventory
  );
  // 18*250 + 120*22 + 1*950 = 4500 + 2640 + 950 = 8090
  assert.equal(beforeHpp.totalHpp, 8090);

  const lines: PurchaseItemRecord[] = [
    {
      inventory_item_id: 'inv-coffee',
      item_name: 'Biji Kopi House Blend',
      unit: 'gr',
      quantity: 1000,
      unit_price: 300,
    },
    {
      inventory_item_id: 'inv-milk',
      item_name: 'Susu Fresh Milk',
      unit: 'ml',
      quantity: 2000,
      unit_price: 25,
    },
  ];

  const updated = applyPurchaseToInventory(seedInventory, lines, '2026-11-25T10:00:00Z');
  const coffee = updated.find((i) => i.id === 'inv-coffee');
  const milk = updated.find((i) => i.id === 'inv-milk');
  assert.equal(coffee?.current_stock, 1200);
  assert.equal(coffee?.last_purchase_price, 300);
  assert.equal(milk?.current_stock, 3800);
  assert.equal(milk?.last_purchase_price, 25);

  const afterHpp = calculateMenuHpp(seedMenus[0].selling_price, seedMenus[0].recipes, updated);
  // 18*300 + 120*25 + 1*950 = 5400 + 3000 + 950 = 9350
  assert.equal(afterHpp.totalHpp, 9350);
  assert.equal(afterHpp.grossProfit, 28000 - 9350);
});

test('removeInventoryAndPruneRecipes deletes item and cleans recipe references', () => {
  const result = removeInventoryAndPruneRecipes(seedInventory, seedMenus, 'inv-milk');
  assert.equal(result.inventory.length, 3);
  assert.equal(result.affectedMenuCount, 1);
  assert.equal(result.menus[0].recipes.length, 2);
  assert.equal(
    result.menus[0].recipes.some((r) => r.inventory_item_id === 'inv-milk'),
    false
  );
});

test('isUuid accurately distinguishes Supabase UUIDs from local seed IDs', () => {
  assert.equal(isUuid('550e8400-e29b-41d4-a716-446655440000'), true);
  assert.equal(isUuid('inv-1'), false);
  assert.equal(isUuid('sch-1'), false);
  assert.equal(isUuid(''), false);
  assert.equal(isUuid(null), false);
});

test('appSessionToken accepts 64-hex tokens in memory, rejects malformed ones, and clears safely', () => {
  const validHex64 = 'a'.repeat(64);
  setAppSessionToken(`  ${validHex64}  `);
  assert.equal(getAppSessionToken(), validHex64);
  setAppSessionToken('too-short');
  assert.equal(getAppSessionToken(), null);
  setAppSessionToken(null);
  assert.equal(getAppSessionToken(), null);
});

test('persistStockOpnameToSupabase returns local synced status when Supabase sync disabled', async () => {
  const status = await persistStockOpnameToSupabase({
    log: {
      id: 'oplog-1',
      schedule_id: 'sch-1',
      schedule_title: 'Opname Harian',
      performed_by_name: 'Budi',
      notes: 'Tes',
      total_items_checked: 1,
      discrepancy_count: 1,
      completed_at: '2026-11-26T10:00:00Z',
    },
    performedById: 'emp-1',
    details: [
      {
        inventory_item_id: 'inv-coffee',
        item_name: 'Biji Kopi House Blend',
        sku: 'RM-001',
        unit: 'gr',
        system_stock: 200,
        actual_stock: 180,
        variance: -20,
        unit_price: 250,
      },
    ],
    enableSupabaseSync: false,
  });
  assert.equal(status.mode, 'local');
  assert.equal(status.synced, true);
});

test('mergeInventoryWithNewItems + applyPurchaseToInventory adds new Lainnya item and increments its stock cleanly', () => {
  const newItem: InventoryItem = {
    id: 'inv-new-hazelnut',
    name: 'Sirup Hazelnut Monin',
    sku: 'RM-901',
    category_type: 'raw_material',
    expense_category: 'pembelian_bahan_baku',
    unit: 'ml',
    current_stock: 0,
    min_stock_threshold: 250,
    last_purchase_price: 180,
    updated_at: '2026-11-26T10:00:00Z',
  };

  const merged = mergeInventoryWithNewItems(seedInventory, [newItem]);
  assert.equal(merged.length, seedInventory.length + 1);
  // Deduplicates if already present
  assert.equal(mergeInventoryWithNewItems(merged, [newItem]).length, merged.length);

  const lines: PurchaseItemRecord[] = [
    {
      inventory_item_id: 'inv-new-hazelnut',
      item_name: 'Sirup Hazelnut Monin',
      unit: 'ml',
      quantity: 750,
      unit_price: 185,
    },
  ];
  const afterPurchase = applyPurchaseToInventory(merged, lines, '2026-11-26T10:05:00Z');
  const created = afterPurchase.find((i) => i.id === 'inv-new-hazelnut');
  assert.equal(created?.current_stock, 750);
  assert.equal(created?.last_purchase_price, 185);
  assert.equal(created?.category_type, 'raw_material');
});

test('buildStoreSettingsSupabasePayload constructs 3-tier fallback payloads with all 11 WhatsApp fields', () => {
  const settings: StoreSettings = {
    shopName: 'Kopi Senja',
    address: 'Jl. Braga 12',
    phone: '0811111111',
    customerServiceContact: 'cs@kopisenja.id',
    shopLogoUrl: '',
    taxEnabled: true,
    taxPercent: 11,
    taxLabel: 'PPN',
    receiptPaperWidth: '80mm',
    receiptHeaderText: 'Selamat Datang',
    receiptFooterText: 'Terima Kasih',
    receiptShowLogo: true,
    receiptShowCashierAndTable: true,
    receiptShowMemberInfo: true,
    receiptShowCustomerService: true,
    printerConnectionType: 'bluetooth',
    printerDeviceName: 'RPP02N',
    printerNetworkIp: '192.168.1.50',
    printerNetworkPort: 9100,
    printerNetworkBridgeUrl: '',
    printerBaudRate: 9600,
    printerAutoCut: true,
    printerOpenCashDrawer: false,
    printerAutoPrintAfterPayment: false,
    printerCopies: 1,
    whatsappGatewayProvider: 'fonnte',
    whatsappGatewayUrl: 'https://api.fonnte.com/send',
    whatsappOwnerPhone: '6281234567890',
    whatsappManagerPhone: '6289876543210',
    whatsappAutoReceipt: true,
    whatsappAutoOpnameReminder: true,
    whatsappAutoLowStock: false,
    whatsappAutoShiftAlert: true,
    whatsappAutoRestockRequest: true,
    whatsappAutoPeriodicRecap: true,
    whatsappPeriodicRecapHours: 5,
    ownerLoginAlertEmail: 'owner@kopisenja.id',
  };

  const { corePayload, legacyWhatsAppPayload, fullPayload } =
    buildStoreSettingsSupabasePayload(settings);

  assert.equal(corePayload.id, 'default');
  assert.equal(corePayload.shop_name, 'Kopi Senja');
  assert.equal('whatsapp_owner_phone' in corePayload, false);

  assert.equal(legacyWhatsAppPayload.printer_connection_type, 'bluetooth');
  assert.equal(legacyWhatsAppPayload.whatsapp_gateway_provider, 'fonnte');
  assert.equal(legacyWhatsAppPayload.whatsapp_gateway_url, 'https://api.fonnte.com/send');
  assert.equal(legacyWhatsAppPayload.whatsapp_owner_phone, '6281234567890');
  assert.equal(legacyWhatsAppPayload.whatsapp_manager_phone, '6289876543210');
  assert.equal(legacyWhatsAppPayload.whatsapp_auto_receipt, true);
  assert.equal(legacyWhatsAppPayload.whatsapp_auto_opname_reminder, true);
  assert.equal(legacyWhatsAppPayload.whatsapp_auto_low_stock, false);
  assert.equal(legacyWhatsAppPayload.owner_login_alert_email, 'owner@kopisenja.id');
  assert.equal('whatsapp_auto_shift_alert' in legacyWhatsAppPayload, false);

  assert.equal(fullPayload.whatsapp_auto_shift_alert, true);
  assert.equal(fullPayload.whatsapp_auto_restock_request, true);
  assert.equal(fullPayload.whatsapp_auto_periodic_recap, true);
  assert.equal(fullPayload.whatsapp_periodic_recap_hours, 5);

  // Clamps invalid/zero periodic hours to at least 1 (or defaults to 5 when 0/NaN)
  const fallbackHours = buildStoreSettingsSupabasePayload({
    ...settings,
    whatsappPeriodicRecapHours: 0,
  });
  assert.equal(fallbackHours.fullPayload.whatsapp_periodic_recap_hours, 5);
});

test('applyPurchaseToInventory preserves ml/gr HPP price when unconverted pcs/package purchase arrives', () => {
  const unconvertedMilkLine: PurchaseItemRecord[] = [
    {
      inventory_item_id: 'inv-milk', // seedInventory has unit: 'ml', last_purchase_price: 22
      item_name: 'Susu Fresh Milk',
      unit: 'pcs', // container unit without stock_conversion_factor
      quantity: 12,
      unit_price: 20000, // Rp 20.000 per liter carton, NOT per ml!
    },
  ];
  const after = applyPurchaseToInventory(seedInventory, unconvertedMilkLine, '2026-11-26T11:00:00Z');
  const milk = after.find((i) => i.id === 'inv-milk');
  assert.equal(milk?.last_purchase_price, 22); // Must NOT become 20000 Rp/ml!
});

test('isInventoryForeignKeyError and formatInventoryDeleteErrorMessage detect stock_opname_details FK violations cleanly', () => {
  const rawPgError =
    'update or delete on table "inventory_items" violates foreign key constraint "stock_opname_details_inventory_item_id_fkey" on table "stock_opname_details"';
  assert.equal(isInventoryForeignKeyError(rawPgError), true);
  assert.equal(isInventoryForeignKeyError('Some other error', '23503'), true);
  assert.equal(isInventoryForeignKeyError('permission denied', '42501'), false);

  const formatted = formatInventoryDeleteErrorMessage(rawPgError, '23503');
  assert.match(formatted, /Stock Opname/i);
  assert.match(formatted, /Supabase SQL Editor/i);
  assert.equal(
    formatInventoryDeleteErrorMessage('network timeout', '500'),
    'network timeout'
  );
});

test('isMenuForeignKeyError and formatMenuDeleteErrorMessage explain order_items FK violations', () => {
  const rawPgError =
    'update or delete on table "menus" violates foreign key constraint "order_items_menu_id_fkey" on table "order_items"';
  assert.equal(isMenuForeignKeyError(rawPgError), true);
  assert.equal(isMenuForeignKeyError('Some other error', '23503'), true);
  assert.equal(isMenuForeignKeyError('permission denied', '42501'), false);

  const formatted = formatMenuDeleteErrorMessage(rawPgError, '23503');
  assert.match(formatted, /riwayat transaksi/i);
  assert.match(formatted, /fix_menu_delete_rls\.sql/i);
  assert.equal(formatMenuDeleteErrorMessage('network timeout', '500'), 'network timeout');
  assert.equal(formatMenuDeleteErrorMessage(undefined), 'Gagal menghapus menu di Supabase.');
});

test('haveMenuRecipesChanged returns false for unchanged recipes regardless of order or local IDs', () => {
  const prev = [
    { id: 'r1', menu_id: 'm1', inventory_item_id: 'inv-a', quantity_needed: 20 },
    { id: 'r2', menu_id: 'm1', inventory_item_id: 'inv-b', quantity_needed: 100 },
  ];
  const sameReordered = [
    { id: 'draft-2', menu_id: 'm1', inventory_item_id: 'inv-b', quantity_needed: 100 },
    { id: 'draft-1', menu_id: 'm1', inventory_item_id: 'inv-a', quantity_needed: 20 },
  ];
  assert.equal(haveMenuRecipesChanged(prev, sameReordered), false);

  const qtyChanged = [
    { id: 'r1', menu_id: 'm1', inventory_item_id: 'inv-a', quantity_needed: 25 },
    { id: 'r2', menu_id: 'm1', inventory_item_id: 'inv-b', quantity_needed: 100 },
  ];
  assert.equal(haveMenuRecipesChanged(prev, qtyChanged), true);

  const added = [
    ...prev,
    { id: 'r3', menu_id: 'm1', inventory_item_id: 'inv-c', quantity_needed: 1 },
  ];
  assert.equal(haveMenuRecipesChanged(prev, added), true);
  assert.equal(haveMenuRecipesChanged(prev, [prev[0]]), true);
});

test('buildMenuSupabasePayloads preserves remote category_id when local category_id is non-UUID on UPDATE', () => {
  const menuNonUuidCat: MenuItem = {
    ...seedMenus[0],
    category_id: 'cat-coffee',
    selling_price: 31500,
    image_url: 'data:image/jpeg;base64,abc',
  };
  const updatePayloads = buildMenuSupabasePayloads(menuNonUuidCat, false);
  assert.equal('category_id' in updatePayloads.fullPayload, false);
  assert.equal(updatePayloads.fullPayload.selling_price, 31500);
  assert.equal(updatePayloads.withoutVisualTonePayload.image_url, 'data:image/jpeg;base64,abc');
  assert.equal('visual_tone' in updatePayloads.withoutVisualTonePayload, false);
  assert.equal('image_url' in updatePayloads.corePayload, false);

  const insertPayloads = buildMenuSupabasePayloads(menuNonUuidCat, true);
  assert.equal(insertPayloads.fullPayload.category_id, null);

  const validCatUuid = '11111111-1111-4111-8111-111111111111';
  const menuUuidCat: MenuItem = { ...menuNonUuidCat, category_id: validCatUuid };
  assert.equal(buildMenuSupabasePayloads(menuUuidCat, false).fullPayload.category_id, validCatUuid);
});

test('buildMenuSupabasePayloads never writes multi-megabyte base64 photos to menus.image_url', () => {
  const hugeInline = `data:image/jpeg;base64,${'A'.repeat(3_000_000)}`;
  const menuWithHugePhoto: MenuItem = {
    ...seedMenus[0],
    selling_price: 27000,
    image_url: hugeInline,
  };

  // The price/name update must still be sent, but the oversized photo is omitted
  // so it can never bloat the table again (polling/realtime would break again).
  const payloads = buildMenuSupabasePayloads(menuWithHugePhoto, false);
  assert.equal(payloads.fullPayload.selling_price, 27000);
  assert.equal('image_url' in payloads.fullPayload, false);
  assert.equal('image_url' in payloads.withoutVisualTonePayload, false);

  // Short cloud URLs and small inline fallbacks are still written normally.
  const cloudUrl = 'https://abc.supabase.co/storage/v1/object/public/menu-images/m1/a.jpg';
  assert.equal(
    buildMenuSupabasePayloads({ ...menuWithHugePhoto, image_url: cloudUrl }, false).fullPayload
      .image_url,
    cloudUrl
  );
  assert.equal(
    buildMenuSupabasePayloads(
      { ...menuWithHugePhoto, image_url: 'data:image/jpeg;base64,abc' },
      false
    ).fullPayload.image_url,
    'data:image/jpeg;base64,abc'
  );
});

test('shouldOmitMenuImageFromDb only drops oversized inline data URLs', () => {
  const hugeInline = `data:image/jpeg;base64,${'A'.repeat(70_000)}`;
  assert.equal(shouldOmitMenuImageFromDb(hugeInline), true);
  assert.equal(shouldOmitMenuImageFromDb('data:image/jpeg;base64,abc'), false);
  assert.equal(shouldOmitMenuImageFromDb('https://x/a.jpg'), false);
  assert.equal(shouldOmitMenuImageFromDb(undefined), false);
  assert.equal(shouldOmitMenuImageFromDb(null), false);
});

test('diffMenuRecipesForSync computes non-destructive update/insert/delete diff without wiping unchanged rows', () => {
  const menuId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const itemA = '11111111-1111-4111-8111-111111111111';
  const itemB = '22222222-2222-4222-8222-222222222222';
  const itemC = '33333333-3333-4333-8333-333333333333';
  const itemD = '44444444-4444-4444-8444-444444444444';

  const existingRows = [
    { id: 'db-1', inventory_item_id: itemA, quantity_needed: 20 }, // unchanged
    { id: 'db-2', inventory_item_id: itemB, quantity_needed: 100 }, // qty changes to 150
    { id: 'db-2-dup', inventory_item_id: itemB, quantity_needed: 100 }, // duplicate row -> delete
    { id: 'db-3', inventory_item_id: itemC, quantity_needed: 1 }, // removed -> delete
  ];

  const targetRecipes = [
    { id: 'local-1', menu_id: menuId, inventory_item_id: itemA, quantity_needed: 20 },
    { id: 'local-2', menu_id: menuId, inventory_item_id: itemB, quantity_needed: 150 },
    { id: 'local-4', menu_id: menuId, inventory_item_id: itemD, quantity_needed: 2 }, // newly added
  ];

  const diff = diffMenuRecipesForSync(menuId, existingRows, targetRecipes);
  assert.deepEqual(diff.toUpdate, [{ id: 'db-2', inventory_item_id: itemB, quantity_needed: 150 }]);
  assert.deepEqual(diff.toInsert, [{ menu_id: menuId, inventory_item_id: itemD, quantity_needed: 2 }]);
  assert.deepEqual(diff.toDeleteIds, ['db-2-dup', 'db-3']);
});

test('buildMissingCatalog80sRecipesForExistingMenus restores missing HPP recipes without altering edited prices or existing recipes', () => {
  const invSambosaId = '11111111-1111-4111-8111-111111111111';
  const invFrySeasoningId = '22222222-2222-4222-8222-222222222222';
  const existingInventory: InventoryItem[] = [
    {
      id: invSambosaId,
      name: 'Bahan Sambosa', // word-set matches "Sambosa (Bahan)" even if renamed!
      sku: 'CUSTOM-SMB',
      category_type: 'raw_material',
      unit: 'porsi',
      current_stock: 15,
      min_stock_threshold: 5,
      last_purchase_price: 8200,
      updated_at: '2026-12-06T00:00:00Z',
    },
    {
      id: invFrySeasoningId,
      name: 'Packaging + Seasoning Gorengan',
      sku: 'PK-80S-FRY',
      category_type: 'packaging',
      unit: 'pcs',
      current_stock: 100,
      min_stock_threshold: 20,
      last_purchase_price: 1100,
      updated_at: '2026-12-06T00:00:00Z',
    },
  ];

  const existingMenus: MenuItem[] = [
    {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      category_id: 'cat-snack',
      name: 'Sambosa',
      description: 'Custom edited sambosa',
      selling_price: 19500, // User's custom edited price (default catalog is 15000)
      is_available: true,
      visual_tone: 'pastry',
      recipes: [], // HPP recipes lost!
    },
    {
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      category_id: 'cat-snack',
      name: 'Roti Bakar',
      description: 'Already has custom recipe',
      selling_price: 22000,
      is_available: true,
      visual_tone: 'pastry',
      recipes: [
        {
          id: 'custom-rec-1',
          menu_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
          inventory_item_id: invFrySeasoningId,
          quantity_needed: 3,
        },
      ],
    },
  ];

  const count = countMenusWithMissingCatalog80sRecipes(existingMenus, existingInventory);
  assert.equal(count.restorableMenuCount, 1);
  assert.deepEqual(count.menuNames, ['Sambosa']);

  const backfills = buildMissingCatalog80sRecipesForExistingMenus(existingMenus, existingInventory);
  assert.equal(backfills.length, 1);
  assert.equal(backfills[0].menuId, existingMenus[0].id);
  assert.equal(backfills[0].recipes.length, 2);
  assert.equal(backfills[0].recipes[0].inventory_item_id, invSambosaId);
  assert.equal(backfills[0].recipes[1].inventory_item_id, invFrySeasoningId);

  // Confirm HPP is restored cleanly while user's edited selling_price (19500) is untouched
  const restoredHpp = calculateMenuHpp(
    existingMenus[0].selling_price,
    backfills[0].recipes,
    existingInventory
  );
  assert.equal(existingMenus[0].selling_price, 19500);
  assert.equal(restoredHpp.totalHpp, 8200 + 1100);
  assert.equal(restoredHpp.grossProfit, 19500 - 9300);
});

test('verifyPersistedMenuPrice catches mismatched or silent stale selling_price returned by database', () => {
  assert.equal(verifyPersistedMenuPrice({ id: 'm1', selling_price: 33500 }, 33500), true);
  assert.equal(verifyPersistedMenuPrice({ id: 'm1', selling_price: '33500.00' }, 33500), true);
  assert.equal(verifyPersistedMenuPrice({ id: 'm1', selling_price: 28000 }, 33500), false);
  assert.equal(verifyPersistedMenuPrice({ id: 'm1', selling_price: 'not-a-number' }, 33500), false);
  assert.equal(verifyPersistedMenuPrice({ id: 'm1' }, 33500), true);
  assert.equal(verifyPersistedMenuPrice(null, 33500), false);
  assert.equal(verifyPersistedMenuPrice({}, 33500), false);
});

test('verifyPersistedMenuImage catches photos dropped by the legacy schema fallback', () => {
  const url = 'https://abc.supabase.co/storage/v1/object/public/menu-images/m1/a.jpg';
  assert.equal(verifyPersistedMenuImage({ id: 'm1', image_url: url }, url), true);
  assert.equal(verifyPersistedMenuImage({ id: 'm1', image_url: ` ${url} ` }, url), true);
  // Missing column / silent fallback that saved the menu without the photo
  assert.equal(verifyPersistedMenuImage({ id: 'm1' }, url), false);
  assert.equal(verifyPersistedMenuImage({ id: 'm1', image_url: null }, url), false);
  assert.equal(verifyPersistedMenuImage({ id: 'm1', image_url: 'https://x/old.jpg' }, url), false);
  // No photo expected: nothing to verify
  assert.equal(verifyPersistedMenuImage({ id: 'm1' }, undefined), true);
  assert.equal(verifyPersistedMenuImage({ id: 'm1' }, ''), true);
  // Oversized inline fallback photos are local-only by design, so a menu save
  // must not fail just because the DB row has no image_url.
  const localOnly = `data:image/jpeg;base64,${'A'.repeat(70_000)}`;
  assert.equal(verifyPersistedMenuImage({ id: 'm1', image_url: null }, localOnly), true);
  assert.equal(verifyPersistedMenuImage(null, localOnly), true);
});
