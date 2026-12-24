import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildShiftOpeningPettyCashRef,
  buildShiftOpeningPettyCashTransaction,
  buildWeeklyPettyCashExcelData,
  calculateMonthlyPettyCashSummary,
  calculatePettyCashBalanceBefore,
  calculateWeeklyPettyCashReport,
  generatePettyCashRefNumber,
  getInitialPettyCashApprovalStatus,
  getMondayOfWeek,
  getMonthWeekSlices,
  getWeekBounds,
  isShiftOpeningPettyCashTransaction,
  mapPettyCashCategoryToExpenseCategory,
  resolvePettyCashApprovalStatus,
  shiftWeekStart,
  summarizePettyCashApprovals,
} from './pettyCash';
import type { PettyCashTransaction } from '../types';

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

test('calculateWeeklyPettyCashReport uses running balance from top-ups, shift opening modal, and expenses', () => {
  const transactions: PettyCashTransaction[] = [
    {
      id: 'pc-prev-topup',
      reference_number: 'PC-20261124-001',
      entry_type: 'topup',
      category: 'lainnya',
      title: 'Top-Up Minggu Lalu',
      amount: 100_000,
      transaction_date: '2026-11-24T08:00:00.000Z',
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
      id: 'pc-shift-SHF-20261203-01',
      reference_number: 'PC-SHF-20261203-01',
      entry_type: 'topup',
      category: 'lainnya',
      title: 'Modal Awal Shift SHF-20261203-01',
      amount: 150_000,
      transaction_date: '2026-12-03T07:00:00.000Z',
      recorded_by_id: 'cashier-1',
      recorded_by_name: 'Rina Kasir',
      recorded_by_role: 'cashier',
      finance_approval_status: 'confirmed',
    },
  ];

  const report = calculateWeeklyPettyCashReport({
    weekStart: '2026-11-30',
    transactions,
  });

  assert.equal(report.openingBalance, 55_000);
  assert.equal(report.totalTopUp, 250_000);
  assert.equal(report.shiftOpeningTotal, 150_000);
  assert.equal(report.totalAvailableFunds, 305_000);
  assert.equal(report.totalExpense, 200_000);
  assert.equal(report.expenseCount, 2);
  assert.equal(report.remainingBalance, 105_000);
  assert.equal(report.isOverBudget, false);
  assert.equal(report.dailyBreakdown.length, 7);
  assert.equal(report.categoryBreakdown.length, 2);
  assert.equal(report.categoryBreakdown[0].categoryId, 'bahan_darurat');
  assert.equal(report.categoryBreakdown[0].total, 125_000);

  const excel = buildWeeklyPettyCashExcelData({ report, shopName: "80's Coffee" });
  assert.equal(excel.sheets.length, 3);
  assert.equal(excel.recordCount, 4);
  assert.match(excel.fileName, /Laporan_Petty_Cash_Mingguan_2026-11-30_sd_2026-12-06\.xlsx$/);
  const summaryRows = excel.sheets[0].rows;
  assert.equal(
    summaryRows.some((row) =>
      String(row.Keterangan ?? '').includes('Alokasi Petty Cash Mingguan')
    ),
    false
  );
  assert.equal(
    summaryRows.some((row) => String(row.Keterangan ?? '').includes('Saldo Berjalan')),
    true
  );
});

test('weekly petty cash without any transaction/top-up starts at 0 (no default Rp 500.000 allocation)', () => {
  const report = calculateWeeklyPettyCashReport({
    weekStart: '2026-11-30',
    transactions: [],
  });
  assert.equal(report.openingBalance, 0);
  assert.equal(report.totalTopUp, 0);
  assert.equal(report.totalAvailableFunds, 0);
  assert.equal(report.remainingBalance, 0);
  assert.equal(report.totalExpense, 0);
});

test('calculateMonthlyPettyCashSummary splits month into weekly slices with running balance', () => {
  const slices = getMonthWeekSlices('2026-12');
  assert.equal(slices[0].periodStart, '2026-12-01');
  assert.equal(slices[slices.length - 1].periodEnd, '2026-12-31');

  const transactions: PettyCashTransaction[] = [
    {
      id: 'pc-nov-topup',
      reference_number: 'PC-20261129-001',
      entry_type: 'topup',
      category: 'lainnya',
      title: 'Top-Up Akhir November',
      amount: 200_000,
      transaction_date: '2026-11-29T09:00:00.000Z',
      recorded_by_id: 'c1',
      recorded_by_name: 'Kasir A',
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
    {
      id: 'pc-m0',
      reference_number: 'PC-20261202-000',
      entry_type: 'topup',
      category: 'lainnya',
      title: 'Top-Up Manual Desember',
      amount: 50_000,
      transaction_date: '2026-12-02T08:00:00.000Z',
      recorded_by_id: 'c1',
      recorded_by_name: 'Kasir A',
      recorded_by_role: 'cashier',
    },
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
      id: 'pc-shift-SHF-20261207-01',
      reference_number: 'PC-SHF-20261207-01',
      entry_type: 'topup',
      category: 'lainnya',
      title: 'Modal Awal Shift SHF-20261207-01',
      amount: 150_000,
      transaction_date: '2026-12-07T07:00:00.000Z',
      recorded_by_id: 'c2',
      recorded_by_name: 'Kasir B',
      recorded_by_role: 'cashier',
      finance_approval_status: 'confirmed',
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
      id: 'pc-rejected',
      reference_number: 'PC-20261210-001',
      entry_type: 'expense',
      category: 'lainnya',
      title: 'Ditolak Owner',
      amount: 500_000,
      transaction_date: '2026-12-10T10:00:00.000Z',
      recorded_by_id: 'c2',
      recorded_by_name: 'Kasir B',
      recorded_by_role: 'cashier',
      finance_approval_status: 'rejected',
    },
  ];

  const summary = calculateMonthlyPettyCashSummary({
    yearMonth: '2026-12',
    transactions,
  });

  assert.equal(summary.openingBalance, 101_000);
  assert.equal(summary.totalTopUp, 200_000);
  assert.equal(summary.shiftOpeningTotal, 150_000);
  assert.equal(summary.totalAvailableFunds, 301_000);
  assert.equal(summary.totalExpense, 125_000);
  assert.equal(summary.expenseCount, 2);
  assert.equal(summary.remainingBalance, 176_000);
  assert.equal(summary.weeklyBreakdown[0].openingBalance, 101_000);
  assert.equal(summary.weeklyBreakdown[0].totalTopUp, 50_000);
  assert.equal(summary.weeklyBreakdown[0].totalExpense, 80_000);
  assert.equal(summary.weeklyBreakdown[0].remainingBalance, 71_000);
  assert.equal(summary.weeklyBreakdown[1].openingBalance, 71_000);
  assert.equal(summary.weeklyBreakdown[1].totalTopUp, 150_000);
  assert.equal(summary.weeklyBreakdown[1].shiftOpeningTotal, 150_000);
  assert.equal(summary.weeklyBreakdown[1].totalExpense, 45_000);
  assert.equal(summary.weeklyBreakdown[1].remainingBalance, 176_000);
});

test('shift opening modal creates deterministic confirmed top-up that adds to petty cash balance', () => {
  const tx = buildShiftOpeningPettyCashTransaction({
    shiftNumber: 'SHF-20261203-01',
    shiftLabel: 'Shift Pagi',
    openingCash: 150_000,
    cashierId: 'cashier-9',
    cashierName: 'Rina Kasir',
    cashierRole: 'cashier',
    startedAtIso: '2026-12-03T07:00:00.000Z',
  });
  assert.ok(tx);
  assert.equal(tx.reference_number, 'PC-SHF-20261203-01');
  assert.equal(tx.id, 'pc-shift-SHF-20261203-01');
  assert.equal(tx.entry_type, 'topup');
  assert.equal(tx.amount, 150_000);
  assert.equal(tx.finance_approval_status, 'confirmed');
  assert.equal(isShiftOpeningPettyCashTransaction(tx), true);
  // Hydrated rows from Supabase carry UUID ids; protection still relies on reference prefix.
  assert.equal(
    isShiftOpeningPettyCashTransaction({
      entry_type: 'topup',
      reference_number: 'pc-shf-20261203-01',
    }),
    true
  );
  assert.equal(buildShiftOpeningPettyCashRef('SHF-20261203-01'), 'PC-SHF-20261203-01');
  assert.equal(buildShiftOpeningPettyCashRef('shf-20261203-01'), 'PC-SHF-20261203-01');

  // Opening cash 0 does not create a top-up record.
  assert.equal(
    buildShiftOpeningPettyCashTransaction({
      shiftNumber: 'SHF-20261203-02',
      shiftLabel: 'Shift Siang',
      openingCash: 0,
      cashierId: 'cashier-9',
      cashierName: 'Rina Kasir',
      cashierRole: 'cashier',
      startedAtIso: '2026-12-03T12:00:00.000Z',
    }),
    null
  );

  // Manual top-up is not treated as a shift-opening transaction.
  assert.equal(
    isShiftOpeningPettyCashTransaction({
      entry_type: 'topup',
      reference_number: 'PC-20261203-001',
    }),
    false
  );

  const balanceBeforeNextDay = calculatePettyCashBalanceBefore({
    transactions: [tx],
    beforeYmd: '2026-12-04',
  });
  assert.equal(balanceBeforeNextDay, 150_000);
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
  });
  // Rejected 999_000 must NOT inflate expense total; pending top-up counts toward balance.
  assert.equal(report.totalExpense, 40_000);
  assert.equal(report.totalTopUp, 200_000);
  assert.equal(report.remainingBalance, 160_000);
});
