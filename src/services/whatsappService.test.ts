import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPeriodicRecapPayload,
  buildRestockRequestPayload,
  buildShiftEndedPayload,
  buildShiftStartedPayload,
  evaluateWhatsAppGatewayResponse,
  isEdgeFunctionTransportFailure,
  isWhatsAppEdgeFunctionUnavailable,
  markWhatsAppEdgeFunctionUnavailable,
  resetWhatsAppEdgeFunctionCircuit,
} from './whatsappService';

test('evaluateWhatsAppGatewayResponse detects Fonnte HTTP 200 status:false as failure', () => {
  const res = evaluateWhatsAppGatewayResponse(true, {
    status: false,
    reason: 'invalid token',
  });
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'invalid token');
});

test('evaluateWhatsAppGatewayResponse detects Wablas HTTP 200 status:false with message as failure', () => {
  const res = evaluateWhatsAppGatewayResponse(true, {
    status: false,
    message: 'device disconnected',
  });
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'device disconnected');
});

test('evaluateWhatsAppGatewayResponse fails closed on empty/ambiguous HTTP 200 body', () => {
  assert.equal(evaluateWhatsAppGatewayResponse(true, {}).ok, false);
  assert.equal(evaluateWhatsAppGatewayResponse(true, null).ok, false);
});

test('evaluateWhatsAppGatewayResponse detects Edge Function partial/full failure payloads', () => {
  const res = evaluateWhatsAppGatewayResponse(true, {
    success: false,
    results: [
      { targetPhone: '6281234567890', ok: false, reason: 'device not connected' },
    ],
  });
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'device not connected');
});

test('evaluateWhatsAppGatewayResponse handles HTTP 500 error cleanly', () => {
  const res = evaluateWhatsAppGatewayResponse(false, { error: 'Gateway timeout' });
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'Gateway timeout');
});

test('evaluateWhatsAppGatewayResponse succeeds only when explicitly confirmed', () => {
  assert.deepEqual(evaluateWhatsAppGatewayResponse(true, { success: true, sentCount: 1 }), {
    ok: true,
  });
  assert.deepEqual(evaluateWhatsAppGatewayResponse(true, { status: true }), {
    ok: true,
  });
});

test('WhatsApp Edge Function circuit breaker detects CORS/network failures and resets cleanly', () => {
  resetWhatsAppEdgeFunctionCircuit();
  assert.equal(isWhatsAppEdgeFunctionUnavailable(), false);
  assert.equal(
    isEdgeFunctionTransportFailure('Failed to send a request to the Edge Function'),
    true
  );
  assert.equal(isEdgeFunctionTransportFailure('blocked by CORS policy'), true);
  assert.equal(isEdgeFunctionTransportFailure('invalid phone number'), false);

  markWhatsAppEdgeFunctionUnavailable('Edge Function belum dideploy');
  assert.equal(isWhatsAppEdgeFunctionUnavailable(), true);

  resetWhatsAppEdgeFunctionCircuit();
  assert.equal(isWhatsAppEdgeFunctionUnavailable(), false);
});

test('shift, restock, and periodic recap WhatsApp payload builders populate structured fields', () => {
  const started = buildShiftStartedPayload({
    id: 'sh-1',
    shift_number: 'SHF-261201-01',
    status: 'open',
    cashier_id: 'u-1',
    cashier_name: 'Rina Kasir',
    cashier_role: 'cashier',
    shift_label: 'Shift Pagi',
    started_at: '2026-12-01T08:00:00+07:00',
    opening_cash: 300000,
    has_cash_sales: false,
    expected_cash_total: 300000,
    notes: 'Laci kas lengkap',
  });
  assert.equal(started.shiftNumber, 'SHF-261201-01');
  assert.equal(started.openingCash, 300000);

  const ended = buildShiftEndedPayload({
    id: 'sh-1',
    shift_number: 'SHF-261201-01',
    status: 'closed',
    cashier_id: 'u-1',
    cashier_name: 'Rina Kasir',
    cashier_role: 'cashier',
    shift_label: 'Shift Pagi',
    started_at: '2026-12-01T08:00:00+07:00',
    ended_at: '2026-12-01T16:00:00+07:00',
    opening_cash: 300000,
    has_cash_sales: true,
    expected_cash_total: 450000,
    counted_cash_total: 450000,
    cash_discrepancy: 0,
    cash_reconciliation_status: 'matched',
    summary: {
      shiftOrderCount: 6,
      shiftItemsSold: 9,
      shiftGrossSubtotal: 250000,
      shiftTotalDiscount: 0,
      shiftTotalTax: 25000,
      shiftTotalSales: 275000,
      shiftCashSales: 150000,
      shiftCashOrderCount: 3,
      shiftQrisSales: 125000,
      shiftQrisOrderCount: 3,
      shiftDebitSales: 0,
      shiftDebitOrderCount: 0,
      shiftCancelledCount: 0,
      dailyDateKey: '2026-12-01',
      dailyOrderCount: 6,
      dailyTotalSales: 275000,
      dailyCashSales: 150000,
      dailyQrisSales: 125000,
      dailyDebitSales: 0,
      dailyNonSalesIncome: 0,
      dailyTotalExpenses: 80000,
      dailyCashExpenses: 30000,
      dailyNetCashFlow: 195000,
    },
  });
  assert.equal(ended.shiftTotalSales, 275000);
  assert.equal(ended.countedCashTotal, 450000);

  const restock = buildRestockRequestPayload({
    id: 'req-1',
    inventory_item_id: 'inv-1',
    item_name: 'Susu Fresh Milk',
    unit: 'ml',
    current_stock: 500,
    requested_quantity: 5000,
    urgency: 'urgent',
    notes: 'Stok tinggal 1 karton',
    requested_by_id: 'u-1',
    requested_by_name: 'Rina Kasir',
    requested_by_role: 'cashier',
    status: 'pending',
    created_at: '2026-12-01T10:15:00+07:00',
    updated_at: '2026-12-01T10:15:00+07:00',
  });
  assert.equal(restock.itemName, 'Susu Fresh Milk');
  assert.equal(restock.urgency, 'urgent');

  const recap = buildPeriodicRecapPayload({
    intervalHours: 5,
    windowStartIso: '2026-12-01T03:00:00.000Z',
    windowEndIso: '2026-12-01T08:00:00.000Z',
    windowLabel: '10:00 – 15:00 WIB',
    windowOrderCount: 8,
    windowCancelledCount: 0,
    windowItemsSold: 12,
    windowTotalSales: 320000,
    windowCashSales: 120000,
    windowQrisSales: 200000,
    windowDebitSales: 0,
    windowPurchaseCount: 1,
    windowPurchaseTotal: 90000,
    windowUnpaidPurchaseTotal: 0,
    windowPettyCashCount: 1,
    windowPettyCashTotal: 25000,
    windowTotalExpenses: 115000,
    windowNonSalesIncome: 0,
    windowNetCashFlow: 205000,
    topMenus: [{ name: 'Kopi Susu 80s', quantity: 5, revenue: 125000 }],
    todayDateKey: '2026-12-01',
    todayOrderCount: 14,
    todayTotalSales: 560000,
    todayTotalExpenses: 140000,
    todayNetCashFlow: 420000,
  });
  assert.equal(recap.intervalHours, 5);
  assert.equal(recap.windowTotalExpenses, 115000);
});
