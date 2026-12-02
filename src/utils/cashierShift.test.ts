import test from 'node:test';
import assert from 'node:assert/strict';
import type { FinanceIncomeRecord, OrderRecord, PurchaseRecord } from '../types';
import {
  calculateDenominationsTotal,
  computeShiftFinancialSnapshot,
  evaluateCashReconciliation,
  formatShiftDuration,
  generateShiftNumber,
  getCashReconciliationLabel,
} from './cashierShift';

function makeOrder(overrides: Partial<OrderRecord>): OrderRecord {
  return {
    id: overrides.id ?? 'ord-1',
    order_number: overrides.order_number ?? 'BF-001',
    customer_id: null,
    customer_name: null,
    cashier_id: 'emp-1',
    cashier_name: 'Kasir Uji',
    order_type: 'dine_in',
    table_number: 'Meja 01',
    subtotal: 25000,
    discount_amount: 0,
    tax_amount: 0,
    total_amount: 25000,
    payment_method: 'cash',
    status: 'completed',
    notes: '',
    created_at: '2026-12-01T09:30:00.000Z',
    items: [
      {
        id: 'oi-1',
        menu_id: 'menu-1',
        menu_name: 'Cafe Latte',
        quantity: 1,
        unit_price: 25000,
        subtotal: 25000,
      },
    ],
    ...overrides,
  };
}

test('generateShiftNumber increments sequential shift codes for the same day', () => {
  const date = new Date(2026, 11, 1, 8, 0, 0); // 2026-12-01 local
  assert.equal(generateShiftNumber([], date), 'SHF-20261201-01');
  assert.equal(
    generateShiftNumber(
      [{ shift_number: 'SHF-20261201-01' }, { shift_number: 'SHF-20261201-02' }],
      date
    ),
    'SHF-20261201-03'
  );
  assert.equal(
    generateShiftNumber([{ shift_number: 'SHF-20261130-05' }], date),
    'SHF-20261201-01'
  );
});

test('calculateDenominationsTotal sums Rupiah notes and coins accurately', () => {
  assert.equal(
    calculateDenominationsTotal([
      { denomination: 100000, count: 2 },
      { denomination: 50000, count: 1 },
      { denomination: 10000, count: 3 },
      { denomination: 500, count: 4 },
    ]),
    282000
  );
  assert.equal(calculateDenominationsTotal([{ denomination: 50000, count: -2 }]), 0);
});

test('computeShiftFinancialSnapshot separates shift window sales and same-day daily financial summary', () => {
  const shiftStart = new Date(2026, 11, 1, 9, 0, 0).toISOString();
  const shiftEnd = new Date(2026, 11, 1, 15, 0, 0).toISOString();

  const orders: OrderRecord[] = [
    // Earlier same-day order (before shift start) -> counted in daily, NOT shift
    makeOrder({
      id: 'ord-early',
      total_amount: 40000,
      subtotal: 40000,
      payment_method: 'qris',
      created_at: new Date(2026, 11, 1, 8, 15, 0).toISOString(),
    }),
    // Shift cash order
    makeOrder({
      id: 'ord-cash',
      total_amount: 30000,
      subtotal: 32000,
      discount_amount: 2000,
      payment_method: 'cash',
      created_at: new Date(2026, 11, 1, 10, 0, 0).toISOString(),
    }),
    // Shift QRIS order
    makeOrder({
      id: 'ord-qris',
      total_amount: 55000,
      subtotal: 50000,
      tax_amount: 5000,
      payment_method: 'qris',
      created_at: new Date(2026, 11, 1, 11, 30, 0).toISOString(),
    }),
    // Shift cancelled order -> excluded from revenue, counted in shiftCancelledCount
    makeOrder({
      id: 'ord-void',
      total_amount: 20000,
      status: 'cancelled',
      payment_method: 'cash',
      created_at: new Date(2026, 11, 1, 12, 0, 0).toISOString(),
    }),
  ];

  const purchases: PurchaseRecord[] = [
    {
      id: 'po-1',
      expense_category: 'pembelian_bahan_baku',
      supplier_name: 'Toko Susu',
      invoice_number: 'EXP-1',
      total_cost: 35000,
      payment_method: 'cash',
      payment_status: 'paid',
      purchased_by_name: 'Owner',
      purchase_date: new Date(2026, 11, 1, 10, 30, 0).toISOString(),
      items: [],
    },
  ];

  const incomes: FinanceIncomeRecord[] = [
    {
      id: 'inc-1',
      category: 'catering_event',
      source_name: 'Coffee Break',
      reference_number: 'INC-1',
      amount: 100000,
      payment_method: 'transfer',
      recorded_by_name: 'Owner',
      income_date: new Date(2026, 11, 1, 13, 0, 0).toISOString(),
    },
  ];

  const snap = computeShiftFinancialSnapshot({
    shift: { started_at: shiftStart },
    orders,
    purchases,
    financeIncomes: incomes,
    closedAt: shiftEnd,
  });

  // Shift totals
  assert.equal(snap.shiftOrderCount, 2);
  assert.equal(snap.shiftTotalSales, 85000);
  assert.equal(snap.shiftCashSales, 30000);
  assert.equal(snap.shiftCashOrderCount, 1);
  assert.equal(snap.shiftQrisSales, 55000);
  assert.equal(snap.shiftQrisOrderCount, 1);
  assert.equal(snap.shiftTotalDiscount, 2000);
  assert.equal(snap.shiftTotalTax, 5000);
  assert.equal(snap.shiftCancelledCount, 1);

  // Daily totals (includes early 40k order + 85k shift = 125k)
  assert.equal(snap.dailyOrderCount, 3);
  assert.equal(snap.dailyTotalSales, 125000);
  assert.equal(snap.dailyCashSales, 30000);
  assert.equal(snap.dailyQrisSales, 95000);
  assert.equal(snap.dailyNonSalesIncome, 100000);
  assert.equal(snap.dailyTotalExpenses, 35000);
  assert.equal(snap.dailyCashExpenses, 35000);
  // Net cash flow = 125000 + 100000 - 35000 = 190000
  assert.equal(snap.dailyNetCashFlow, 190000);
});

test('evaluateCashReconciliation enforces mandatory physical cash count when Tunai sales exist', () => {
  // Cash sales exist, cashier hasn't entered counted cash -> blocked
  const blocked = evaluateCashReconciliation({
    openingCash: 200000,
    shiftCashSales: 75000,
    shiftCashOrderCount: 2,
    countedCashInput: null,
  });
  assert.equal(blocked.requiresCashCount, true);
  assert.equal(blocked.expectedCashTotal, 275000);
  assert.equal(blocked.isValidToClose, false);
  assert.ok(blocked.validationError);

  // Exact match
  const matched = evaluateCashReconciliation({
    openingCash: 200000,
    shiftCashSales: 75000,
    shiftCashOrderCount: 2,
    countedCashInput: 275000,
  });
  assert.equal(matched.isValidToClose, true);
  assert.equal(matched.status, 'matched');
  assert.equal(matched.discrepancy, 0);
  assert.equal(getCashReconciliationLabel(matched.status, matched.discrepancy ?? 0), 'Sesuai Sistem (Rp 0)');

  // Cash short by 5000
  const shortRes = evaluateCashReconciliation({
    openingCash: 200000,
    shiftCashSales: 75000,
    shiftCashOrderCount: 2,
    countedCashInput: 270000,
  });
  assert.equal(shortRes.isValidToClose, true);
  assert.equal(shortRes.status, 'short');
  assert.equal(shortRes.discrepancy, -5000);

  // Cash over by 10000
  const overRes = evaluateCashReconciliation({
    openingCash: 200000,
    shiftCashSales: 75000,
    shiftCashOrderCount: 2,
    countedCashInput: 285000,
  });
  assert.equal(overRes.isValidToClose, true);
  assert.equal(overRes.status, 'over');
  assert.equal(overRes.discrepancy, 10000);

  // No cash sales -> optional count, valid to close immediately
  const noCash = evaluateCashReconciliation({
    openingCash: 100000,
    shiftCashSales: 0,
    shiftCashOrderCount: 0,
    countedCashInput: null,
  });
  assert.equal(noCash.requiresCashCount, false);
  assert.equal(noCash.isValidToClose, true);
  assert.equal(noCash.status, 'not_required');
});

test('formatShiftDuration renders readable Indonesian durations', () => {
  const start = '2026-12-01T08:00:00.000Z';
  assert.equal(formatShiftDuration(start, '2026-12-01T08:45:00.000Z'), '45 menit');
  assert.equal(formatShiftDuration(start, '2026-12-01T12:00:00.000Z'), '4 jam');
  assert.equal(formatShiftDuration(start, '2026-12-01T12:25:00.000Z'), '4 jam 25 mnt');
});
