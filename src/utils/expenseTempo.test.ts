import test from 'node:test';
import assert from 'node:assert/strict';
import type { PurchaseRecord } from '../types';
import {
  applyTempoStatusUpdate,
  buildDueDateOffset,
  calculateFundingSourceSummary,
  calculateTempoPayablesSummary,
  evaluateTempoDueStatus,
  getFundingSourceLabel,
  matchesExpenseStatusFilter,
  parseExpenseFundingSource,
  resolvePurchasePayeeType,
  resolvePurchasePaymentSource,
  resolvePurchasePaymentStatus,
  resolvePurchasePaymentTerm,
} from './expenseTempo';

function makePurchase(overrides: Partial<PurchaseRecord> = {}): PurchaseRecord {
  return {
    id: 'po-1',
    expense_category: 'pembelian_bahan_baku',
    supplier_name: 'PT Kopi Nusantara',
    invoice_number: 'INV-001',
    total_cost: 500000,
    payment_method: 'transfer',
    purchased_by_name: 'Owner',
    purchase_date: '2026-11-20T08:00:00.000Z',
    items: [
      {
        inventory_item_id: null,
        item_name: 'Biji Kopi Arabica',
        unit: 'gr',
        quantity: 2000,
        unit_price: 250,
      },
    ],
    ...overrides,
  };
}

test('legacy purchases without tempo or funding fields default safely', () => {
  const legacy = makePurchase();
  assert.equal(resolvePurchasePayeeType(legacy), 'supplier');
  assert.equal(resolvePurchasePaymentTerm(legacy), 'cash_immediate');
  assert.equal(resolvePurchasePaymentStatus(legacy), 'paid');
  assert.equal(resolvePurchasePaymentSource(legacy), 'kas_cafe');
  assert.equal(getFundingSourceLabel(legacy.payment_source), 'Kas Cafe');
  assert.equal(evaluateTempoDueStatus(legacy).state, 'paid');
});

test('evaluateTempoDueStatus distinguishes overdue, due_soon, upcoming, and no_due_date accurately', () => {
  const now = new Date(2026, 10, 30); // 2026-11-30 local

  const overdue = makePurchase({
    payment_term: 'tempo',
    payment_status: 'unpaid',
    due_date: '2026-11-27',
  });
  const overdueEval = evaluateTempoDueStatus(overdue, now);
  assert.equal(overdueEval.state, 'overdue');
  assert.equal(overdueEval.daysRemaining, -3);
  assert.equal(overdueEval.label, 'Lewat 3 hari');

  const dueToday = makePurchase({
    payment_term: 'tempo',
    payment_status: 'unpaid',
    due_date: '2026-11-30',
  });
  assert.equal(evaluateTempoDueStatus(dueToday, now).state, 'due_soon');
  assert.equal(evaluateTempoDueStatus(dueToday, now).label, 'Jatuh tempo hari ini');

  const dueInTwoDays = makePurchase({
    payment_term: 'tempo',
    payment_status: 'unpaid',
    due_date: '2026-12-02',
  });
  assert.equal(evaluateTempoDueStatus(dueInTwoDays, now).state, 'due_soon');
  assert.equal(evaluateTempoDueStatus(dueInTwoDays, now).daysRemaining, 2);

  const upcoming = makePurchase({
    payment_term: 'tempo',
    payment_status: 'unpaid',
    due_date: '2026-12-15',
  });
  assert.equal(evaluateTempoDueStatus(upcoming, now).state, 'upcoming');
  assert.equal(evaluateTempoDueStatus(upcoming, now).daysRemaining, 15);

  const noDueDate = makePurchase({
    payment_term: 'tempo',
    payment_status: 'unpaid',
  });
  assert.equal(evaluateTempoDueStatus(noDueDate, now).state, 'no_due_date');
});

test('calculateTempoPayablesSummary separates supplier vs individual unpaid totals and overdue counts', () => {
  const now = new Date(2026, 10, 30);
  const list: PurchaseRecord[] = [
    makePurchase({
      id: 'po-sup-overdue',
      payee_type: 'supplier',
      payment_term: 'tempo',
      payment_status: 'unpaid',
      due_date: '2026-11-25',
      total_cost: 1200000,
    }),
    makePurchase({
      id: 'po-ind-upcoming',
      payee_type: 'individual',
      supplier_name: 'Pak Hendra Teknisi',
      payment_term: 'tempo',
      payment_status: 'unpaid',
      due_date: '2026-12-02',
      total_cost: 450000,
    }),
    makePurchase({
      id: 'po-tempo-paid',
      payee_type: 'supplier',
      payment_term: 'tempo',
      payment_status: 'paid',
      due_date: '2026-11-28',
      paid_at: '2026-11-27T10:00:00.000Z',
      total_cost: 800000,
    }),
    makePurchase({
      id: 'po-cash',
      total_cost: 300000,
    }),
  ];

  const summary = calculateTempoPayablesSummary(list, now);
  assert.equal(summary.unpaidCount, 2);
  assert.equal(summary.unpaidTotal, 1650000);
  assert.equal(summary.overdueCount, 1);
  assert.equal(summary.overdueTotal, 1200000);
  assert.equal(summary.dueSoonCount, 1);
  assert.equal(summary.supplierUnpaidCount, 1);
  assert.equal(summary.supplierUnpaidTotal, 1200000);
  assert.equal(summary.individualUnpaidCount, 1);
  assert.equal(summary.individualUnpaidTotal, 450000);
  assert.equal(summary.paidTempoCount, 1);
  assert.equal(summary.paidTempoTotal, 800000);
});

test('applyTempoStatusUpdate transitions cleanly between unpaid and paid with custom payer and funding source', () => {
  const unpaid = makePurchase({
    payee_type: 'individual',
    supplier_name: 'Ibu Sari',
    payment_term: 'tempo',
    payment_status: 'unpaid',
    payment_source: 'dana_talang',
    due_date: '2026-12-10',
  });

  const settled = applyTempoStatusUpdate(unpaid, {
    nextStatus: 'paid',
    settlementPaymentMethod: 'qris',
    paymentSource: 'owner_lain',
    paidByName: 'Pak Budi (Owner)',
    settlementNotes: 'Lunas via QRIS BCA',
    paidAtIso: '2026-12-01T09:30:00.000Z',
    actorName: 'Owner Test',
  });

  assert.equal(settled.payment_term, 'tempo');
  assert.equal(settled.payment_status, 'paid');
  assert.equal(settled.payment_method, 'qris');
  assert.equal(settled.payment_source, 'owner_lain');
  assert.equal(settled.settlement_payment_method, 'qris');
  assert.equal(settled.paid_at, '2026-12-01T09:30:00.000Z');
  assert.equal(settled.paid_by_name, 'Pak Budi (Owner)');
  assert.equal(settled.settlement_notes, 'Lunas via QRIS BCA');
  assert.equal(settled.payee_type, 'individual');

  const reverted = applyTempoStatusUpdate(settled, {
    nextStatus: 'unpaid',
    paymentSource: 'dana_talang',
    actorName: 'Owner Test',
  });

  assert.equal(reverted.payment_term, 'tempo');
  assert.equal(reverted.payment_status, 'unpaid');
  assert.equal(reverted.payment_source, 'dana_talang');
  assert.equal(reverted.paid_at, undefined);
  assert.equal(reverted.paid_by_name, undefined);
  assert.equal(reverted.settlement_payment_method, undefined);
  assert.equal(reverted.settlement_notes, undefined);
});

test('calculateFundingSourceSummary aggregates all 4 funding sources and paid/unpaid splits accurately', () => {
  assert.equal(parseExpenseFundingSource('dana_talang'), 'dana_talang');
  assert.equal(parseExpenseFundingSource('keuntungan_cafe'), 'keuntungan_cafe');
  assert.equal(parseExpenseFundingSource('invalid_source'), undefined);

  const list: PurchaseRecord[] = [
    makePurchase({ id: '1', payment_source: 'dana_talang', payment_status: 'paid', total_cost: 250000 }),
    makePurchase({ id: '2', payment_source: 'dana_talang', payment_status: 'unpaid', total_cost: 150000 }),
    makePurchase({ id: '3', payment_source: 'kas_cafe', payment_status: 'paid', total_cost: 500000 }),
    makePurchase({ id: '4', payment_source: 'owner_lain', payment_status: 'paid', total_cost: 750000 }),
    makePurchase({ id: '5', payment_source: 'keuntungan_cafe', payment_status: 'paid', total_cost: 300000 }),
    makePurchase({ id: '6', payment_source: undefined, total_cost: 100000 }), // legacy defaults to kas_cafe
  ];

  const summary = calculateFundingSourceSummary(list);
  assert.equal(summary.bySource.dana_talang.total, 400000);
  assert.equal(summary.bySource.dana_talang.count, 2);
  assert.equal(summary.bySource.dana_talang.paidTotal, 250000);
  assert.equal(summary.bySource.dana_talang.unpaidTotal, 150000);
  assert.equal(summary.bySource.kas_cafe.total, 600000);
  assert.equal(summary.bySource.kas_cafe.count, 2);
  assert.equal(summary.bySource.owner_lain.total, 750000);
  assert.equal(summary.bySource.keuntungan_cafe.total, 300000);
  assert.equal(summary.totalPaidAmount, 1900000);
  assert.equal(summary.totalUnpaidAmount, 150000);
  assert.equal(summary.ordered.length, 4);
});

test('matchesExpenseStatusFilter and buildDueDateOffset work deterministically', () => {
  const now = new Date(2026, 10, 30);
  assert.equal(buildDueDateOffset(14, now), '2026-12-14');

  const overduePo = makePurchase({
    payment_term: 'tempo',
    payment_status: 'unpaid',
    due_date: '2026-11-28',
  });
  const paidTempoPo = makePurchase({
    payment_term: 'tempo',
    payment_status: 'paid',
    due_date: '2026-12-05',
  });
  const cashPo = makePurchase();

  assert.equal(matchesExpenseStatusFilter(overduePo, 'tempo_unpaid', now), true);
  assert.equal(matchesExpenseStatusFilter(overduePo, 'tempo_overdue', now), true);
  assert.equal(matchesExpenseStatusFilter(overduePo, 'tempo_paid', now), false);

  assert.equal(matchesExpenseStatusFilter(paidTempoPo, 'tempo_paid', now), true);
  assert.equal(matchesExpenseStatusFilter(paidTempoPo, 'tempo_unpaid', now), false);
  assert.equal(matchesExpenseStatusFilter(paidTempoPo, 'cash_paid', now), false);

  assert.equal(matchesExpenseStatusFilter(cashPo, 'cash_paid', now), true);
  assert.equal(matchesExpenseStatusFilter(cashPo, 'tempo_unpaid', now), false);
});
