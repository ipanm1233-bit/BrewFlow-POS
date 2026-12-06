import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildWeeklyPettyCashExcelData,
  calculateMonthlyPettyCashSummary,
  calculateWeeklyPettyCashReport,
  generatePettyCashRefNumber,
  getInitialPettyCashApprovalStatus,
  getMondayOfWeek,
  getMonthWeekSlices,
  getWeekBounds,
  mapPettyCashCategoryToExpenseCategory,
  resolvePettyCashApprovalStatus,
  shiftWeekStart,
  summarizePettyCashApprovals,
} from './pettyCash';
import type { PettyCashTransaction, PettyCashWeeklyBudget } from '../types';

test('getMondayOfWeek and getWeekBounds compute Monday-Sunday ranges accurately', () => {
  // 2026-12-01 is Tuesday -> Monday is 2026-11-30, Sunday is 2026-12-06
  assert.equal(getMondayOfWeek('2026-12-01'), '2026-11-30');
  const bounds = getWeekBounds('2026-12-01');
  assert.equal(bounds.weekStart, '2026-11-30');
  assert.equal(bounds.weekEnd, '2026-12-06');

  // Sunday 2026-12-06 should still map to Monday 2026-11-30
  assert.equal(getMondayOfWeek('2026-12-06'), '2026-11-30');

  // Shift +/- 1 week
  assert.equal(shiftWeekStart('2026-11-30', -1), '2026-11-23');
  assert.equal(shiftWeekStart('2026-11-30', 1), '2026-12-07');
});

test('calculateWeeklyPettyCashReport applies cashier weekly budget, top-ups, and detects over-budget', () => {
  const budgets: PettyCashWeeklyBudget[] = [
    {
      week_start: '2026-11-30',
      week_end: '2026-12-06',
      allocated_amount: 400_000,
      opening_balance: 50_000,
      set_by_id: 'cashier-1',
      set_by_name: 'Rina Kasir',
      set_by_role: 'cashier',
      notes: 'Anggaran kas kecil minggu pertama Desember',
      updated_at: '2026-11-30T08:00:00.000Z',
    },
  ];

  const transactions: PettyCashTransaction[] = [
    {
      id: 'pc-1',
      reference_number: 'PC-20261201-001',
      entry_type: 'expense',
      category: 'es_batu_air',
      title: 'Es Batu Kristal 5 Bal',
      recipient: 'Agen Es Jaya',
      amount: 75_000,
      transaction_date: '2026-12-01T09:00:00.000Z',
      recorded_by_id: 'cashier-1',
      recorded_by_name: 'Rina Kasir',
      recorded_by_role: 'cashier',
    },
    {
      id: 'pc-2',
      reference_number: 'PC-20261202-001',
      entry_type: 'expense',
      category: 'bahan_darurat',
      title: 'Beli Susu Fresh Milk 4L Darurat',
      recipient: 'Superindo',
      amount: 125_000,
      transaction_date: '2026-12-02T11:30:00.000Z',
      recorded_by_id: 'cashier-1',
      recorded_by_name: 'Rina Kasir',
      recorded_by_role: 'cashier',
    },
    {
      id: 'pc-3',
      reference_number: 'PC-20261203-001',
      entry_type: 'topup',
      category: 'lainnya',
      title: 'Isi Ulang Kas Kecil dari Laci',
      amount: 100_000,
      transaction_date: '2026-12-03T10:00:00.000Z',
      recorded_by_id: 'cashier-1',
      recorded_by_name: 'Rina Kasir',
      recorded_by_role: 'cashier',
    },
    {
      id: 'pc-outside',
      reference_number: 'PC-20261125-001',
      entry_type: 'expense',
      category: 'kebersihan_operasional',
      title: 'Sabun Cuci Piring',
      amount: 45_000,
      transaction_date: '2026-11-25T10:00:00.000Z',
      recorded_by_id: 'cashier-1',
      recorded_by_name: 'Rina Kasir',
      recorded_by_role: 'cashier',
    },
  ];

  const report = calculateWeeklyPettyCashReport({
    weekStart: '2026-11-30',
    transactions,
    weeklyBudgets: budgets,
  });

  assert.equal(report.hasCustomBudget, true);
  assert.equal(report.budgetSetByName, 'Rina Kasir');
  assert.equal(report.allocatedBudget, 400_000);
  assert.equal(report.openingBalance, 50_000);
  assert.equal(report.totalTopUp, 100_000);
  assert.equal(report.totalAvailableFunds, 550_000);
  assert.equal(report.totalExpense, 200_000);
  assert.equal(report.expenseCount, 2);
  assert.equal(report.remainingBalance, 350_000);
  assert.equal(report.isOverBudget, false);
  assert.equal(report.dailyBreakdown.length, 7);
  assert.equal(report.categoryBreakdown.length, 2);
  assert.equal(report.categoryBreakdown[0].categoryId, 'bahan_darurat');
  assert.equal(report.categoryBreakdown[0].total, 125_000);

  const excel = buildWeeklyPettyCashExcelData({ report, shopName: "80's Coffee" });
  assert.equal(excel.sheets.length, 3);
  assert.equal(excel.recordCount, 3);
  assert.match(excel.fileName, /Laporan_Petty_Cash_Mingguan_2026-11-30_sd_2026-12-06\.xlsx$/);
});

test('calculateMonthlyPettyCashSummary splits month into weekly slices without double-counting', () => {
  const slices = getMonthWeekSlices('2026-12');
  assert.equal(slices[0].periodStart, '2026-12-01');
  assert.equal(slices[slices.length - 1].periodEnd, '2026-12-31');

  const budgets: PettyCashWeeklyBudget[] = [
    {
      week_start: '2026-11-30',
      week_end: '2026-12-06',
      allocated_amount: 500_000,
      opening_balance: 0,
      set_by_id: 'c1',
      set_by_name: 'Kasir A',
      set_by_role: 'cashier',
      updated_at: '2026-12-01T08:00:00.000Z',
    },
    {
      week_start: '2026-12-07',
      week_end: '2026-12-13',
      allocated_amount: 450_000,
      opening_balance: 0,
      set_by_id: 'c2',
      set_by_name: 'Kasir B',
      set_by_role: 'cashier',
      updated_at: '2026-12-07T08:00:00.000Z',
    },
  ];

  const transactions: PettyCashTransaction[] = [
    {
      id: 'pc-m1',
      reference_number: 'PC-20261202-001',
      entry_type: 'expense',
      category: 'es_batu_air',
      title: 'Es Batu',
      amount: 80_000,
      transaction_date: '2026-12-02T09:00:00.000Z',
      recorded_by_id: 'c1',
      recorded_by_name: 'Kasir A',
      recorded_by_role: 'cashier',
    },
    {
      id: 'pc-m2',
      reference_number: 'PC-20261209-001',
      entry_type: 'expense',
      category: 'transport_parkir_kurir',
      title: 'Ongkir Kurir Instan',
      amount: 45_000,
      transaction_date: '2026-12-09T14:00:00.000Z',
      recorded_by_id: 'c2',
      recorded_by_name: 'Kasir B',
      recorded_by_role: 'cashier',
    },
    {
      // Belongs to November, must NOT appear in December rollup even though its Monday is 2026-11-30
      id: 'pc-nov',
      reference_number: 'PC-20261130-001',
      entry_type: 'expense',
      category: 'lainnya',
      title: 'Pengeluaran 30 Nov',
      amount: 99_000,
      transaction_date: '2026-11-30T15:00:00.000Z',
      recorded_by_id: 'c1',
      recorded_by_name: 'Kasir A',
      recorded_by_role: 'cashier',
    },
  ];

  const summary = calculateMonthlyPettyCashSummary({
    yearMonth: '2026-12',
    transactions,
    weeklyBudgets: budgets,
  });

  assert.equal(summary.totalExpense, 125_000);
  assert.equal(summary.expenseCount, 2);
  assert.equal(summary.totalAllocatedBudget, 950_000);
  assert.equal(summary.remainingBalance, 825_000);
  assert.equal(summary.weeklyBreakdown[0].totalExpense, 80_000);
  assert.equal(summary.weeklyBreakdown[0].budgetSetByName, 'Kasir A');
  assert.equal(summary.weeklyBreakdown[1].totalExpense, 45_000);
  assert.equal(summary.weeklyBreakdown[1].budgetSetByName, 'Kasir B');
});

test('generatePettyCashRefNumber increments daily sequence cleanly', () => {
  const date = new Date(2026, 11, 1, 10, 0, 0);
  const existing: PettyCashTransaction[] = [
    {
      id: '1',
      reference_number: 'PC-20261201-002',
      entry_type: 'expense',
      category: 'es_batu_air',
      title: 'Test',
      amount: 10000,
      transaction_date: date.toISOString(),
      recorded_by_id: 'u1',
      recorded_by_name: 'Kasir',
      recorded_by_role: 'cashier',
    },
  ];
  assert.equal(generatePettyCashRefNumber(existing, date), 'PC-20261201-003');
});

test('petty cash finance confirmation workflow sets non-owner inputs pending, maps categories, and excludes rejected rows', () => {
  assert.equal(getInitialPettyCashApprovalStatus('cashier'), 'pending');
  assert.equal(getInitialPettyCashApprovalStatus('head_barista'), 'pending');
  assert.equal(getInitialPettyCashApprovalStatus('manager'), 'pending');
  assert.equal(getInitialPettyCashApprovalStatus('owner'), 'confirmed');

  assert.equal(mapPettyCashCategoryToExpenseCategory('es_batu_air'), 'pembelian_bahan_baku');
  assert.equal(mapPettyCashCategoryToExpenseCategory('utilitas_darurat'), 'listrik_air_internet');
  assert.equal(mapPettyCashCategoryToExpenseCategory('kebersihan_operasional'), 'gas_kebersihan');
  assert.equal(mapPettyCashCategoryToExpenseCategory('atk_perlengkapan'), 'kemasan_perlengkapan');

  const txs: PettyCashTransaction[] = [
    {
      id: 'tx-1',
      reference_number: 'PC-20261204-001',
      entry_type: 'expense',
      category: 'es_batu_air',
      title: 'Es Batu',
      amount: 40_000,
      transaction_date: '2026-12-04T09:00:00.000Z',
      recorded_by_id: 'bar-1',
      recorded_by_name: 'Siti Barista',
      recorded_by_role: 'cashier',
      finance_approval_status: 'pending',
    },
    {
      id: 'tx-2',
      reference_number: 'PC-20261204-002',
      entry_type: 'topup',
      category: 'lainnya',
      title: 'Tambah Saldo Kas Kecil',
      amount: 200_000,
      transaction_date: '2026-12-04T10:00:00.000Z',
      recorded_by_id: 'hb-1',
      recorded_by_name: 'Budi Head Barista',
      recorded_by_role: 'head_barista',
      finance_approval_status: 'pending',
    },
    {
      id: 'tx-3',
      reference_number: 'PC-20261204-003',
      entry_type: 'expense',
      category: 'lainnya',
      title: 'Input Salah Nominal',
      amount: 999_000,
      transaction_date: '2026-12-04T11:00:00.000Z',
      recorded_by_id: 'bar-1',
      recorded_by_name: 'Siti Barista',
      recorded_by_role: 'cashier',
      finance_approval_status: 'rejected',
    },
  ];

  assert.equal(resolvePettyCashApprovalStatus(txs[0]), 'pending');
  assert.equal(resolvePettyCashApprovalStatus({ finance_approval_status: undefined }), 'confirmed');

  const summary = summarizePettyCashApprovals(txs);
  assert.equal(summary.pendingCount, 2);
  assert.equal(summary.pendingExpenseTotal, 40_000);
  assert.equal(summary.pendingTopUpTotal, 200_000);
  assert.equal(summary.rejectedCount, 1);

  const report = calculateWeeklyPettyCashReport({
    weekStart: '2026-11-30',
    transactions: txs,
    weeklyBudgets: [],
    defaultWeeklyBudget: 500_000,
  });
  // Rejected 999_000 must NOT inflate expense total
  assert.equal(report.totalExpense, 40_000);
  assert.equal(report.totalTopUp, 200_000);
  assert.equal(report.remainingBalance, 660_000);
});
