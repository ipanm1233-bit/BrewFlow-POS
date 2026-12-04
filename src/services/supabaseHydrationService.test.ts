import test from 'node:test';
import assert from 'node:assert/strict';
import type {
  CashierShiftRecord,
  PettyCashTransaction,
  PettyCashWeeklyBudget,
  StoreSettings,
} from '../types';
import {
  mapCashierShiftRow,
  mapPettyCashTransactionRow,
  mapPettyCashWeeklyBudgetRow,
  mapStoreSettingsRow,
  mergeIncomingCashierShifts,
  mergeIncomingPettyCashTransactions,
  mergeIncomingPettyCashWeeklyBudgets,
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
