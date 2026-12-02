import test from 'node:test';
import assert from 'node:assert/strict';
import type { OrderRecord, PettyCashTransaction, PurchaseRecord } from '../types';
import { computePeriodicRecapSnapshot, isPeriodicRecapDue } from './whatsappRecap';

test('isPeriodicRecapDue enforces 5-hour interval cleanly', () => {
  const now = new Date('2026-12-01T15:00:00+07:00').getTime();

  // Never sent before -> due immediately
  assert.equal(isPeriodicRecapDue({ lastSentAtIso: null, nowMs: now, intervalHours: 5 }), true);

  // Sent 4h 59m ago -> not due yet
  assert.equal(
    isPeriodicRecapDue({
      lastSentAtIso: '2026-12-01T10:01:00+07:00',
      nowMs: now,
      intervalHours: 5,
    }),
    false
  );

  // Sent exactly 5h ago -> due
  assert.equal(
    isPeriodicRecapDue({
      lastSentAtIso: '2026-12-01T10:00:00+07:00',
      nowMs: now,
      intervalHours: 5,
    }),
    true
  );
});

test('computePeriodicRecapSnapshot aggregates 5-hour window orders, expenses, petty cash, and today totals accurately', () => {
  const now = new Date('2026-12-01T15:00:00+07:00');

  const orders: OrderRecord[] = [
    // Inside 5h window (10:00 - 15:00)
    {
      id: 'ord-1',
      order_number: 'BF-001',
      cashier_id: 'u-1',
      cashier_name: 'Rina',
      customer_id: null,
      customer_name: null,
      table_number: 'Meja 1',
      notes: '',
      order_type: 'dine_in',
      subtotal: 50000,
      discount_amount: 0,
      tax_amount: 5000,
      total_amount: 55000,
      payment_method: 'cash',
      status: 'completed',
      created_at: '2026-12-01T11:30:00+07:00',
      items: [
        { id: 'oi-1', menu_id: 'm-1', menu_name: 'Kopi Susu 80s', quantity: 2, unit_price: 25000, subtotal: 50000 },
      ],
    },
    // Inside 5h window (QRIS)
    {
      id: 'ord-2',
      order_number: 'BF-002',
      cashier_id: 'u-1',
      cashier_name: 'Rina',
      customer_id: null,
      customer_name: null,
      table_number: '',
      notes: '',
      order_type: 'takeaway',
      subtotal: 30000,
      discount_amount: 0,
      tax_amount: 3000,
      total_amount: 33000,
      payment_method: 'qris',
      status: 'completed',
      created_at: '2026-12-01T14:15:00+07:00',
      items: [
        { id: 'oi-2', menu_id: 'm-2', menu_name: 'Matcha Latte', quantity: 1, unit_price: 30000, subtotal: 30000 },
      ],
    },
    // Cancelled inside window -> counted in windowCancelledCount only
    {
      id: 'ord-3',
      order_number: 'BF-003',
      cashier_id: 'u-1',
      cashier_name: 'Rina',
      customer_id: null,
      customer_name: null,
      table_number: '',
      notes: '',
      order_type: 'dine_in',
      subtotal: 20000,
      discount_amount: 0,
      tax_amount: 2000,
      total_amount: 22000,
      payment_method: 'cash',
      status: 'cancelled',
      created_at: '2026-12-01T12:00:00+07:00',
      items: [],
    },
    // Earlier today (08:30) -> outside 5h window, counted in today totals only
    {
      id: 'ord-4',
      order_number: 'BF-004',
      cashier_id: 'u-1',
      cashier_name: 'Rina',
      customer_id: null,
      customer_name: null,
      table_number: 'Meja 2',
      notes: '',
      order_type: 'dine_in',
      subtotal: 40000,
      discount_amount: 0,
      tax_amount: 4000,
      total_amount: 44000,
      payment_method: 'debit',
      status: 'completed',
      created_at: '2026-12-01T08:30:00+07:00',
      items: [
        { id: 'oi-4', menu_id: 'm-1', menu_name: 'Kopi Susu 80s', quantity: 1, unit_price: 40000, subtotal: 40000 },
      ],
    },
  ];

  const purchases: PurchaseRecord[] = [
    {
      id: 'po-1',
      invoice_number: 'PO-001',
      supplier_name: 'Agen Susu',
      expense_category: 'pembelian_bahan_baku',
      payment_method: 'transfer',
      payment_status: 'paid',
      total_cost: 60000,
      purchase_date: '2026-12-01T13:00:00+07:00',
      purchased_by_name: 'Owner',
      notes: '',
      items: [],
    },
    {
      id: 'po-2',
      invoice_number: 'PO-002',
      supplier_name: 'Supplier Cup',
      expense_category: 'kemasan_perlengkapan',
      payment_method: 'transfer',
      payment_status: 'unpaid',
      total_cost: 25000,
      purchase_date: '2026-12-01T14:00:00+07:00',
      purchased_by_name: 'Owner',
      notes: '',
      items: [],
    },
  ];

  const pettyCashTransactions: PettyCashTransaction[] = [
    {
      id: 'pc-1',
      reference_number: 'PC-001',
      entry_type: 'expense',
      category: 'es_batu_air',
      title: 'Es Batu 2 Bal',
      amount: 15000,
      transaction_date: '2026-12-01T11:00:00+07:00',
      recorded_by_id: 'u-1',
      recorded_by_name: 'Rina',
      recorded_by_role: 'cashier',
    },
    // Top-up is NOT an expense
    {
      id: 'pc-2',
      reference_number: 'PC-002',
      entry_type: 'topup',
      category: 'lainnya',
      title: 'Isi Ulang Kas Kecil',
      amount: 200000,
      transaction_date: '2026-12-01T12:00:00+07:00',
      recorded_by_id: 'u-1',
      recorded_by_name: 'Rina',
      recorded_by_role: 'cashier',
    },
  ];

  const snap = computePeriodicRecapSnapshot({
    orders,
    purchases,
    pettyCashTransactions,
    now,
    intervalHours: 5,
  });

  assert.equal(snap.intervalHours, 5);
  assert.equal(snap.windowOrderCount, 2);
  assert.equal(snap.windowCancelledCount, 1);
  assert.equal(snap.windowItemsSold, 3);
  assert.equal(snap.windowTotalSales, 88000);
  assert.equal(snap.windowCashSales, 55000);
  assert.equal(snap.windowQrisSales, 33000);
  assert.equal(snap.windowDebitSales, 0);

  assert.equal(snap.windowPurchaseCount, 2);
  assert.equal(snap.windowPurchaseTotal, 85000);
  assert.equal(snap.windowUnpaidPurchaseTotal, 25000);
  assert.equal(snap.windowPettyCashCount, 1);
  assert.equal(snap.windowPettyCashTotal, 15000);
  assert.equal(snap.windowTotalExpenses, 100000);
  assert.equal(snap.windowNetCashFlow, -12000);

  assert.equal(snap.topMenus.length, 2);
  assert.equal(snap.topMenus[0].name, 'Kopi Susu 80s');
  assert.equal(snap.topMenus[0].quantity, 2);

  // Cumulative today includes 08:30 order (+44,000)
  assert.equal(snap.todayOrderCount, 3);
  assert.equal(snap.todayTotalSales, 132000);
  assert.equal(snap.todayTotalExpenses, 100000);
  assert.equal(snap.todayNetCashFlow, 32000);
});
