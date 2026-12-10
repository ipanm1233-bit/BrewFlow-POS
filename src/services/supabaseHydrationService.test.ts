import test from 'node:test';
import assert from 'node:assert/strict';
import type {
  CashierShiftRecord,
  MenuItem,
  PettyCashTransaction,
  PettyCashWeeklyBudget,
  StoreSettings,
} from '../types';
import {
  mapCashierShiftRow,
  mapFinanceIncomeRow,
  mapOrderRow,
  mapPettyCashTransactionRow,
  mapPettyCashWeeklyBudgetRow,
  mapStoreSettingsRow,
  mergeIncomingCashierShifts,
  mergeIncomingPettyCashTransactions,
  mergeIncomingPettyCashWeeklyBudgets,
  mergeRealtimeMenuRowIntoMenus,
} from './supabaseHydrationService';

const DEFAULT_SETTINGS: StoreSettings = {
  shopName: 'BrewFlow Coffee',
  address: 'Jl. Kopi No. 1',
  phone: '08123456789',
  customerServiceContact: '08123456789',
  shopLogoUrl: null,
  taxEnabled: true,
  taxPercent: 10,
  taxLabel: 'PPN',
  receiptPaperWidth: '58mm',
  receiptHeaderText: 'Selamat Datang',
  receiptFooterText: 'Terima Kasih',
  receiptShowLogo: true,
  receiptShowCashierAndTable: true,
  receiptShowMemberInfo: true,
  receiptShowCustomerService: true,
  printerConnectionType: 'browser',
  printerDeviceName: '',
  printerNetworkIp: '',
  printerNetworkPort: 9100,
  printerNetworkBridgeUrl: 'http://localhost:8765/print',
  printerBaudRate: 9600,
  printerAutoCut: true,
  printerOpenCashDrawer: false,
  printerAutoPrintAfterPayment: false,
  printerCopies: 1,
  whatsappGatewayProvider: 'fonnte',
  whatsappGatewayUrl: 'https://api.fonnte.com/send',
  whatsappOwnerPhone: '',
  whatsappManagerPhone: '',
  whatsappAutoReceipt: true,
  whatsappAutoOpnameReminder: true,
  whatsappAutoLowStock: true,
  whatsappAutoShiftAlert: true,
  whatsappAutoRestockRequest: true,
  whatsappAutoPeriodicRecap: true,
  whatsappPeriodicRecapHours: 5,
  ownerLoginAlertEmail: 'owner@example.com',
};

test('mapStoreSettingsRow maps all WhatsApp gateway fields and toggles cleanly', () => {
  const mapped = mapStoreSettingsRow(
    {
      shop_name: "80's Coffee",
      printer_connection_type: 'bluetooth',
      whatsapp_gateway_provider: 'wablas',
      whatsapp_gateway_url: 'https://solo.wablas.com/api/send-message',
      whatsapp_owner_phone: '081299998888',
      whatsapp_manager_phone: '081277776666',
      whatsapp_auto_receipt: false,
      whatsapp_auto_opname_reminder: false,
      whatsapp_auto_low_stock: false,
      whatsapp_auto_shift_alert: false,
      whatsapp_auto_restock_request: false,
      whatsapp_auto_periodic_recap: false,
      whatsapp_periodic_recap_hours: 3,
      owner_login_alert_email: 'owner@80scoffee.id',
    },
    DEFAULT_SETTINGS
  );

  assert.equal(mapped.shopName, "80's Coffee");
  assert.equal(mapped.printerConnectionType, 'bluetooth');
  assert.equal(mapped.whatsappGatewayProvider, 'wablas');
  assert.equal(mapped.whatsappGatewayUrl, 'https://solo.wablas.com/api/send-message');
  assert.equal(mapped.whatsappOwnerPhone, '081299998888');
  assert.equal(mapped.whatsappManagerPhone, '081277776666');
  assert.equal(mapped.whatsappAutoReceipt, false);
  assert.equal(mapped.whatsappAutoOpnameReminder, false);
  assert.equal(mapped.whatsappAutoLowStock, false);
  assert.equal(mapped.whatsappAutoShiftAlert, false);
  assert.equal(mapped.whatsappAutoRestockRequest, false);
  assert.equal(mapped.whatsappAutoPeriodicRecap, false);
  assert.equal(mapped.whatsappPeriodicRecapHours, 3);
  assert.equal(mapped.ownerLoginAlertEmail, 'owner@80scoffee.id');
});

test('mapStoreSettingsRow falls back to defaults when older DB rows omit new WhatsApp columns', () => {
  const mapped = mapStoreSettingsRow(
    {
      shop_name: 'Legacy Shop',
      whatsapp_owner_phone: '081111111111',
    },
    DEFAULT_SETTINGS
  );

  assert.equal(mapped.whatsappGatewayProvider, 'fonnte');
  assert.equal(mapped.whatsappGatewayUrl, 'https://api.fonnte.com/send');
  assert.equal(mapped.whatsappAutoReceipt, true);
  assert.equal(mapped.whatsappAutoOpnameReminder, true);
  assert.equal(mapped.whatsappAutoShiftAlert, true);
  assert.equal(mapped.whatsappAutoPeriodicRecap, true);
  assert.equal(mapped.whatsappPeriodicRecapHours, 5);
});

test('mapCashierShiftRow & mergeIncomingCashierShifts keep closed remote shift over local open shift', () => {
  const localOpen: CashierShiftRecord = {
    id: 'shift-local-1',
    shift_number: 'SHF-261203-01',
    status: 'open',
    cashier_id: 'emp-1',
    cashier_name: 'Budi',
    cashier_role: 'cashier',
    shift_label: 'Shift Pagi',
    started_at: '2026-12-03T01:00:00.000Z',
    opening_cash: 300000,
    has_cash_sales: false,
    expected_cash_total: 300000,
  };

  const remoteClosed = mapCashierShiftRow({
    id: '11111111-1111-4111-8111-111111111111',
    shift_number: 'SHF-261203-01',
    status: 'closed',
    cashier_id: 'emp-1',
    cashier_name: 'Budi',
    cashier_role: 'cashier',
    shift_label: 'Shift Pagi',
    started_at: '2026-12-03T01:00:00.000Z',
    ended_at: '2026-12-03T08:00:00.000Z',
    opening_cash: 300000,
    has_cash_sales: true,
    expected_cash_total: 750000,
    counted_cash_total: 750000,
    cash_discrepancy: 0,
    cash_reconciliation_status: 'matched',
  });

  const merged = mergeIncomingCashierShifts([localOpen], [remoteClosed]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].id, '11111111-1111-4111-8111-111111111111');
  assert.equal(merged[0].status, 'closed');
  assert.equal(merged[0].counted_cash_total, 750000);
  assert.equal(merged[0].cash_reconciliation_status, 'matched');
});

test('petty cash mappers and merge helpers reconcile transactions and weekly budgets across devices', () => {
  const localTx: PettyCashTransaction = {
    id: 'pc-local-1',
    reference_number: 'PC-261203-001',
    entry_type: 'expense',
    category: 'es_batu_air',
    title: 'Es Batu Kristal 2 Pack',
    amount: 30000,
    transaction_date: '2026-12-03T02:00:00.000Z',
    recorded_by_id: 'emp-1',
    recorded_by_name: 'Budi',
    recorded_by_role: 'cashier',
  };

  const remoteTx1 = mapPettyCashTransactionRow({
    id: '22222222-2222-4222-8222-222222222222',
    reference_number: 'PC-261203-001',
    entry_type: 'expense',
    category: 'es_batu_air',
    title: 'Es Batu Kristal 2 Pack',
    amount: 30000,
    transaction_date: '2026-12-03T02:00:00.000Z',
    recorded_by_id: 'emp-1',
    recorded_by_name: 'Budi',
    recorded_by_role: 'cashier',
  });

  const remoteTx2 = mapPettyCashTransactionRow({
    id: '33333333-3333-4333-8333-333333333333',
    reference_number: 'PC-261203-002',
    entry_type: 'expense',
    category: 'bahan_darurat',
    title: 'Susu Darurat 2 Kotak',
    amount: 42000,
    transaction_date: '2026-12-03T05:00:00.000Z',
    recorded_by_id: 'emp-2',
    recorded_by_name: 'Siti',
    recorded_by_role: 'cashier',
  });

  const mergedTx = mergeIncomingPettyCashTransactions([localTx], [remoteTx1, remoteTx2]);
  assert.equal(mergedTx.length, 2);
  assert.equal(mergedTx[0].reference_number, 'PC-261203-002');
  assert.equal(mergedTx[1].id, '22222222-2222-4222-8222-222222222222');

  const olderBudget: PettyCashWeeklyBudget = {
    week_start: '2026-11-30',
    week_end: '2026-12-06',
    allocated_amount: 500000,
    opening_balance: 0,
    set_by_id: 'emp-1',
    set_by_name: 'Budi',
    set_by_role: 'cashier',
    updated_at: '2026-11-30T01:00:00.000Z',
  };
  const newerBudget = mapPettyCashWeeklyBudgetRow({
    week_start: '2026-11-30',
    week_end: '2026-12-06',
    allocated_amount: 750000,
    opening_balance: 50000,
    set_by_id: 'emp-2',
    set_by_name: 'Siti',
    set_by_role: 'cashier',
    updated_at: '2026-12-01T04:00:00.000Z',
  });

  const mergedBudgets = mergeIncomingPettyCashWeeklyBudgets([olderBudget], [newerBudget]);
  assert.equal(mergedBudgets.length, 1);
  assert.equal(mergedBudgets[0].allocated_amount, 750000);
  assert.equal(mergedBudgets[0].opening_balance, 50000);
  assert.equal(mergedBudgets[0].set_by_name, 'Siti');
});

test('mergeRealtimeMenuRowIntoMenus updates selling_price/fields on UPDATE while preserving recipes and bundle metadata', () => {
  const initialMenus: MenuItem[] = [
    {
      id: 'menu-1',
      category_id: 'cat-1',
      name: "Kopi Susu 80's",
      description: 'Signature',
      image_url: 'https://example.com/old.jpg',
      selling_price: 28000,
      is_available: true,
      visual_tone: 'espresso',
      recipes: [
        { id: 'rec-1', menu_id: 'menu-1', inventory_item_id: 'inv-1', quantity_needed: 18 },
        { id: 'rec-2', menu_id: 'menu-1', inventory_item_id: 'inv-2', quantity_needed: 120 },
      ],
      is_bundle: true,
      bundle_items: [{ menu_id: 'menu-2', menu_name: 'Sambosa', quantity: 1 }],
    },
    {
      id: 'menu-2',
      category_id: 'cat-2',
      name: 'Sambosa',
      description: 'Snack',
      selling_price: 20000,
      is_available: true,
      visual_tone: 'pastry',
      recipes: [{ id: 'rec-3', menu_id: 'menu-2', inventory_item_id: 'inv-3', quantity_needed: 3 }],
    },
  ];

  const updated = mergeRealtimeMenuRowIntoMenus(
    initialMenus,
    {
      id: 'menu-1',
      category_id: 'cat-1',
      name: "Kopi Susu 80's Special",
      selling_price: 33500,
      is_available: false,
      image_url: 'https://example.com/new.jpg',
    },
    'UPDATE'
  );

  assert.equal(updated.length, 2);
  const kopi = updated.find((m) => m.id === 'menu-1');
  assert.ok(kopi);
  assert.equal(kopi.selling_price, 33500);
  assert.equal(kopi.name, "Kopi Susu 80's Special");
  assert.equal(kopi.is_available, false);
  assert.equal(kopi.image_url, 'https://example.com/new.jpg');
  // Strictly preserves BOM recipes and bundle metadata!
  assert.deepEqual(kopi.recipes, initialMenus[0].recipes);
  assert.equal(kopi.is_bundle, true);
  assert.deepEqual(kopi.bundle_items, [{ menu_id: 'menu-2', menu_name: 'Sambosa', quantity: 1 }]);
  // Does not touch other menus
  assert.deepEqual(updated.find((m) => m.id === 'menu-2'), initialMenus[1]);
});

test('mergeRealtimeMenuRowIntoMenus handles INSERT (sorted), DELETE, and invalid rows cleanly', () => {
  const initialMenus: MenuItem[] = [
    {
      id: 'menu-2',
      category_id: 'cat-1',
      name: 'Matcha Latte',
      description: '',
      selling_price: 30000,
      is_available: true,
      visual_tone: 'matcha',
      recipes: [],
    },
  ];

  const afterInsert = mergeRealtimeMenuRowIntoMenus(
    initialMenus,
    {
      id: 'menu-1',
      category_id: 'cat-1',
      name: 'Americano',
      selling_price: 22000,
      is_available: true,
    },
    'INSERT'
  );
  assert.equal(afterInsert.length, 2);
  assert.equal(afterInsert[0].name, 'Americano');
  assert.equal(afterInsert[0].selling_price, 22000);
  assert.equal(afterInsert[1].name, 'Matcha Latte');

  const afterDelete = mergeRealtimeMenuRowIntoMenus(afterInsert, { id: 'menu-2' }, 'DELETE');
  assert.equal(afterDelete.length, 1);
  assert.equal(afterDelete[0].id, 'menu-1');

  const afterInvalid = mergeRealtimeMenuRowIntoMenus(afterDelete, null, 'UPDATE');
  assert.strictEqual(afterInvalid, afterDelete);
});


test('mapFinanceIncomeRow memetakan pemasukan database dan mengamankan kategori tak dikenal', () => {
  const mapped = mapFinanceIncomeRow({
    id: '11111111-1111-4111-8111-111111111111',
    category: 'investor',
    source_name: 'Investor A',
    reference_number: 'INC-001',
    amount: '5000000',
    payment_method: 'transfer',
    notes: 'Termin 1',
    recorded_by_name: 'Owner',
    income_date: '2026-12-01T10:00:00+00:00',
  });

  assert.equal(mapped.category, 'investor');
  assert.equal(mapped.amount, 5_000_000);
  assert.equal(mapped.notes, 'Termin 1');
  assert.equal(mapped.income_date, '2026-12-01T10:00:00+00:00');

  const unknown = mapFinanceIncomeRow({ id: 'x', category: 'tidak_ada' });
  assert.equal(unknown.category, 'pendapatan_lainnya');
  assert.equal(unknown.source_name, 'Pemasukan Non-Penjualan');
  assert.equal(unknown.amount, 0);
});

test('mapOrderRow membawa item dan status order yang dinormalisasi', () => {
  const mapped = mapOrderRow(
    {
      id: '22222222-2222-4222-8222-222222222222',
      order_number: 'BF-261209-001',
      cashier_id: '',
      cashier_name: 'Kasir Pagi',
      subtotal: '30000',
      discount_amount: '0',
      tax_amount: '0',
      total_amount: '30000',
      payment_method: 'qris',
      status: 'completed',
      created_at: '2026-12-09T10:00:00+00:00',
    },
    [
      {
        id: 'item-1',
        menu_id: 'menu-1',
        menu_name: 'Americano',
        quantity: 2,
        unit_price: 15000,
        subtotal: 30000,
      },
    ]
  );

  assert.equal(mapped.order_number, 'BF-261209-001');
  assert.equal(mapped.total_amount, 30000);
  assert.equal(mapped.items.length, 1);
  assert.equal(mapped.items[0].menu_name, 'Americano');
  assert.equal(mapped.status, 'completed');
});
