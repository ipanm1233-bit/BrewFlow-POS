import test from 'node:test';
import assert from 'node:assert/strict';
import type {
  CashierShiftRecord,
  FinanceIncomeRecord,
  OrderRecord,
  PettyCashTransaction,
  PurchaseRecord,
} from '../types';
import {
  calculateDenominationsTotal,
  computeShiftFinancialSnapshot,
  evaluateCashReconciliation,
  formatShiftDuration,
  generateShiftNumber,
  getCashReconciliationLabel,
  recomputeShiftCashReconciliation,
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

function makePettyCash(overrides: Partial<PettyCashTransaction>): PettyCashTransaction {
  return {
    id: overrides.id ?? 'pc-1',
    reference_number: overrides.reference_number ?? 'PC-001',
    entry_type: overrides.entry_type ?? 'expense',
    category: overrides.category ?? 'es_batu_air',
    title: overrides.title ?? 'Es batu',
    amount: overrides.amount ?? 10000,
    transaction_date: overrides.transaction_date ?? '2026-12-01T10:00:00.000Z',
    recorded_by_id: 'emp-1',
    recorded_by_name: 'Kasir Uji',
    recorded_by_role: 'cashier',
    finance_approval_status: overrides.finance_approval_status ?? 'pending',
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

  // Cash drawer movement: the 35k cash purchase was paid from drawer (kas cafe)
  assert.equal(snap.shiftCashExpenses, 35000);
  // The 100k income is transfer, so it must not increase physical cash
  assert.equal(snap.shiftCashNonSalesIncome, 0);
});

test('computeShiftFinancialSnapshot deducts drawer petty cash without double counting linked purchases', () => {
  const shiftStart = new Date(2026, 11, 1, 9, 0, 0).toISOString();
  const shiftEnd = new Date(2026, 11, 1, 15, 0, 0).toISOString();

  const purchases: PurchaseRecord[] = [
    {
      id: 'po-pc-1',
      expense_category: 'pembelian_bahan_baku',
      supplier_name: 'Petty Cash Operasional',
      invoice_number: 'PC-1',
      total_cost: 15000,
      payment_method: 'cash',
      payment_source: 'kas_cafe',
      payment_status: 'paid',
      purchased_by_name: 'Kasir',
      purchase_date: new Date(2026, 11, 1, 10, 30, 0).toISOString(),
      items: [],
    },
    // Paid with cash but funded by Owner advance -> must NOT reduce the drawer
    {
      id: 'po-owner',
      expense_category: 'biaya_lain_lain',
      supplier_name: 'Dana Talang Owner',
      invoice_number: 'EXP-OWNER',
      total_cost: 25000,
      payment_method: 'cash',
      payment_source: 'dana_talang',
      payment_status: 'paid',
      purchased_by_name: 'Owner',
      purchase_date: new Date(2026, 11, 1, 11, 30, 0).toISOString(),
      items: [],
    },
  ];

  const pettyCashTransactions: PettyCashTransaction[] = [
    // Linked purchase PC-1 already counted above -> must not be counted twice
    makePettyCash({
      id: 'pc-linked',
      reference_number: 'PC-1',
      amount: 15000,
      transaction_date: new Date(2026, 11, 1, 10, 30, 0).toISOString(),
      finance_approval_status: 'confirmed',
      linked_finance_record_id: 'po-pc-1',
    }),
    // Pending expense is still real cash out of the drawer
    makePettyCash({
      id: 'pc-pending',
      reference_number: 'PC-2',
      amount: 20000,
      transaction_date: new Date(2026, 11, 1, 11, 0, 0).toISOString(),
      finance_approval_status: 'pending',
    }),
    // Before the shift -> ignored for shift reconciliation
    makePettyCash({
      id: 'pc-before',
      reference_number: 'PC-3',
      amount: 9000,
      transaction_date: new Date(2026, 11, 1, 8, 0, 0).toISOString(),
      finance_approval_status: 'confirmed',
    }),
    // Rejected -> assumed returned, ignored
    makePettyCash({
      id: 'pc-rejected',
      reference_number: 'PC-4',
      amount: 7000,
      transaction_date: new Date(2026, 11, 1, 12, 0, 0).toISOString(),
      finance_approval_status: 'rejected',
    }),
    // Top-up is not an expense
    makePettyCash({
      id: 'pc-topup',
      reference_number: 'PC-5',
      entry_type: 'topup',
      amount: 50000,
      transaction_date: new Date(2026, 11, 1, 12, 30, 0).toISOString(),
      finance_approval_status: 'confirmed',
    }),
  ];

  const snap = computeShiftFinancialSnapshot({
    shift: { started_at: shiftStart },
    orders: [],
    purchases,
    financeIncomes: [],
    pettyCashTransactions,
    closedAt: shiftEnd,
  });

  // 15k linked purchase + 20k pending petty cash = 35k
  assert.equal(snap.shiftCashExpenses, 35000);
});

test('computeShiftFinancialSnapshot uses the shift start date for cross-midnight daily reports', () => {
  const shiftStart = new Date(2026, 11, 7, 22, 0, 0).toISOString();
  const shiftEnd = new Date(2026, 11, 8, 2, 0, 0).toISOString();

  const orders: OrderRecord[] = [
    makeOrder({
      id: 'ord-a',
      total_amount: 30000,
      subtotal: 30000,
      payment_method: 'cash',
      created_at: new Date(2026, 11, 7, 23, 0, 0).toISOString(),
    }),
    makeOrder({
      id: 'ord-b',
      total_amount: 20000,
      subtotal: 20000,
      payment_method: 'qris',
      created_at: new Date(2026, 11, 8, 1, 0, 0).toISOString(),
    }),
  ];

  const snap = computeShiftFinancialSnapshot({
    shift: { started_at: shiftStart },
    orders,
    purchases: [],
    financeIncomes: [],
    closedAt: shiftEnd,
  });

  assert.equal(snap.dailyDateKey, '2026-12-07');
  assert.equal(snap.dailyOrderCount, 1);
  assert.equal(snap.dailyTotalSales, 30000);
  assert.equal(snap.shiftOrderCount, 2);
  assert.equal(snap.shiftTotalSales, 50000);
});

test('recomputeShiftCashReconciliation fixes old short status when petty cash was ignored', () => {
  const shiftStart = new Date(2026, 11, 5, 13, 34, 0).toISOString();
  const shiftEnd = new Date(2026, 11, 6, 1, 15, 0).toISOString();

  const shift: CashierShiftRecord = {
    id: 'shift-old',
    shift_number: 'SHF-20261205-01',
    status: 'closed',
    cashier_id: 'emp-1',
    cashier_name: 'Kasir Uji',
    cashier_role: 'cashier',
    shift_label: 'Shift Siang',
    started_at: shiftStart,
    ended_at: shiftEnd,
    opening_cash: 50000,
    has_cash_sales: true,
    expected_cash_total: 269000,
    counted_cash_total: 205000,
    cash_discrepancy: -64000,
    cash_reconciliation_status: 'short',
    summary: {
      shiftOrderCount: 3,
      shiftItemsSold: 5,
      shiftGrossSubtotal: 219000,
      shiftTotalDiscount: 0,
      shiftTotalTax: 0,
      shiftTotalSales: 219000,
      shiftCashSales: 219000,
      shiftCashOrderCount: 3,
      shiftQrisSales: 0,
      shiftQrisOrderCount: 0,
      shiftDebitSales: 0,
      shiftDebitOrderCount: 0,
      shiftCancelledCount: 0,
      dailyDateKey: '2026-12-05',
      dailyOrderCount: 3,
      dailyTotalSales: 219000,
      dailyCashSales: 219000,
      dailyQrisSales: 0,
      dailyDebitSales: 0,
      dailyNonSalesIncome: 0,
      dailyTotalExpenses: 0,
      dailyCashExpenses: 0,
      dailyNetCashFlow: 219000,
    },
  };

  const pettyCashTransactions: PettyCashTransaction[] = [
    makePettyCash({
      id: 'pc-a',
      reference_number: 'PC-A',
      amount: 20000,
      transaction_date: new Date(2026, 11, 5, 23, 38, 0).toISOString(),
    }),
    makePettyCash({
      id: 'pc-b',
      reference_number: 'PC-B',
      amount: 5000,
      transaction_date: new Date(2026, 11, 5, 23, 39, 0).toISOString(),
    }),
    makePettyCash({
      id: 'pc-c',
      reference_number: 'PC-C',
      amount: 39000,
      transaction_date: new Date(2026, 11, 5, 23, 41, 0).toISOString(),
    }),
  ];

  const recomputed = recomputeShiftCashReconciliation({
    shift,
    orders: [],
    purchases: [],
    financeIncomes: [],
    pettyCashTransactions,
  });

  assert.equal(recomputed.summary?.shiftCashExpenses, 64000);
  assert.equal(recomputed.expected_cash_total, 205000);
  assert.equal(recomputed.cash_discrepancy, 0);
  assert.equal(recomputed.cash_reconciliation_status, 'matched');
});

test('evaluateCashReconciliation deducts petty cash from expected drawer cash', () => {
  // Reproduces live SHF-20261205-01: 50k float + 219k cash sales - 64k petty cash = 205k
  const result = evaluateCashReconciliation({
    openingCash: 50000,
    shiftCashSales: 219000,
    shiftCashOrderCount: 3,
    countedCashInput: 205000,
    shiftCashExpenses: 64000,
  });
  assert.equal(result.expectedCashTotal, 205000);
  assert.equal(result.discrepancy, 0);
  assert.equal(result.status, 'matched');
});

test('evaluateCashReconciliation requires a count when there are cash expenses without cash sales', () => {
  const result = evaluateCashReconciliation({
    openingCash: 200000,
    shiftCashSales: 0,
    shiftCashOrderCount: 0,
    countedCashInput: null,
    shiftCashExpenses: 45000,
  });
  assert.equal(result.requiresCashCount, true);
  assert.equal(result.expectedCashTotal, 155000);
  assert.equal(result.isValidToClose, false);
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
