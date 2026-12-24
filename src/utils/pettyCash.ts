import type {
  ExpenseCategoryId,
  PettyCashCategoryId,
  PettyCashFinanceApprovalStatus,
  PettyCashTransaction,
  UserRole,
} from '../types';
import type { ExcelExportPayload } from './excelExport';

function formatLocalYmd(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export interface PettyCashCategoryDef {
  id: PettyCashCategoryId;
  label: string;
  shortLabel: string;
  description: string;
}

export const SHIFT_OPENING_PETTY_REF_PREFIX = 'PC-SHF-';

export const PETTY_CASH_CATEGORIES: PettyCashCategoryDef[] = [
  {
    id: 'es_batu_air',
    label: 'Es Batu & Air Galon',
    shortLabel: 'Es & Air',
    description: 'Pembelian es batu kristal, air mineral galon, dan air masak harian.',
  },
  {
    id: 'bahan_darurat',
    label: 'Bahan Darurat / Belanja Harian',
    shortLabel: 'Bahan Harian',
    description: 'Belanja cepat susu, buah, roti, atau bahan dapur yang mendadak habis.',
  },
  {
    id: 'kebersihan_operasional',
    label: 'Kebersihan & Perlengkapan',
    shortLabel: 'Kebersihan',
    description: 'Sabun cuci, tisu, plastik sampah, lap microfiber, dan pembersih lantai.',
  },
  {
    id: 'transport_parkir_kurir',
    label: 'Parkir, Kurir & Transport',
    shortLabel: 'Transport',
    description: 'Ongkir ojek online instan, parkir belanja, dan biaya kirim darurat.',
  },
  {
    id: 'utilitas_darurat',
    label: 'Gas, Listrik & Utilitas Kecil',
    shortLabel: 'Utilitas',
    description: 'Isi ulang gas LPG, token listrik darurat, bohlam, atau perbaikan ringan.',
  },
  {
    id: 'atk_perlengkapan',
    label: 'ATK, Struk & Perlengkapan Kasir',
    shortLabel: 'ATK & Kasir',
    description: 'Kertas thermal struk, pulpen, spidol, lakban, dan kebutuhan meja kasir.',
  },
  {
    id: 'lainnya',
    label: 'Kebutuhan Petty Cash Lainnya',
    shortLabel: 'Lainnya',
    description: 'Pengeluaran kas kecil operasional lainnya yang disetujui kasir/store.',
  },
];

const PETTY_CASH_CAT_MAP = new Map<PettyCashCategoryId, PettyCashCategoryDef>(
  PETTY_CASH_CATEGORIES.map((c) => [c.id, c])
);

export function getPettyCashCategory(id?: PettyCashCategoryId): PettyCashCategoryDef {
  if (id && PETTY_CASH_CAT_MAP.has(id)) {
    return PETTY_CASH_CAT_MAP.get(id)!;
  }
  return PETTY_CASH_CATEGORIES[PETTY_CASH_CATEGORIES.length - 1];
}

export function getPettyCashCategoryLabel(id?: PettyCashCategoryId): string {
  return getPettyCashCategory(id).label;
}

export function resolvePettyCashApprovalStatus(
  tx: Pick<PettyCashTransaction, 'finance_approval_status'>
): PettyCashFinanceApprovalStatus {
  if (
    tx.finance_approval_status === 'pending' ||
    tx.finance_approval_status === 'confirmed' ||
    tx.finance_approval_status === 'rejected'
  ) {
    return tx.finance_approval_status;
  }
  return 'confirmed';
}

export function getInitialPettyCashApprovalStatus(role: UserRole): PettyCashFinanceApprovalStatus {
  return role === 'owner' ? 'confirmed' : 'pending';
}

export function mapPettyCashCategoryToExpenseCategory(
  category: PettyCashCategoryId
): ExpenseCategoryId {
  switch (category) {
    case 'es_batu_air':
    case 'bahan_darurat':
      return 'pembelian_bahan_baku';
    case 'kebersihan_operasional':
      return 'gas_kebersihan';
    case 'utilitas_darurat':
      return 'listrik_air_internet';
    case 'atk_perlengkapan':
      return 'kemasan_perlengkapan';
    case 'transport_parkir_kurir':
    case 'lainnya':
    default:
      return 'biaya_lain_lain';
  }
}

export interface PettyCashApprovalSummary {
  pendingCount: number;
  pendingExpenseCount: number;
  pendingTopUpCount: number;
  pendingExpenseTotal: number;
  pendingTopUpTotal: number;
  confirmedCount: number;
  confirmedExpenseTotal: number;
  confirmedTopUpTotal: number;
  rejectedCount: number;
}

export function summarizePettyCashApprovals(
  transactions: PettyCashTransaction[]
): PettyCashApprovalSummary {
  let pendingCount = 0;
  let pendingExpenseCount = 0;
  let pendingTopUpCount = 0;
  let pendingExpenseTotal = 0;
  let pendingTopUpTotal = 0;
  let confirmedCount = 0;
  let confirmedExpenseTotal = 0;
  let confirmedTopUpTotal = 0;
  let rejectedCount = 0;

  for (const tx of transactions) {
    const status = resolvePettyCashApprovalStatus(tx);
    const amt = Math.max(0, Math.round(Number(tx.amount) || 0));
    if (status === 'pending') {
      pendingCount += 1;
      if (tx.entry_type === 'topup') {
        pendingTopUpCount += 1;
        pendingTopUpTotal += amt;
      } else {
        pendingExpenseCount += 1;
        pendingExpenseTotal += amt;
      }
    } else if (status === 'confirmed') {
      confirmedCount += 1;
      if (tx.entry_type === 'topup') {
        confirmedTopUpTotal += amt;
      } else {
        confirmedExpenseTotal += amt;
      }
    } else {
      rejectedCount += 1;
    }
  }

  return {
    pendingCount,
    pendingExpenseCount,
    pendingTopUpCount,
    pendingExpenseTotal,
    pendingTopUpTotal,
    confirmedCount,
    confirmedExpenseTotal,
    confirmedTopUpTotal,
    rejectedCount,
  };
}

/**
 * Parses a YYYY-MM-DD string or Date into a local calendar Date at 00:00:00.
 */
export function parseLocalDateOnly(input: Date | string): Date {
  if (input instanceof Date) {
    return new Date(input.getFullYear(), input.getMonth(), input.getDate());
  }
  const trimmed = input.trim();
  const ymdMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (ymdMatch) {
    return new Date(Number(ymdMatch[1]), Number(ymdMatch[2]) - 1, Number(ymdMatch[3]));
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  }
  return new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
}

/**
 * Returns the Monday (start of week) YYYY-MM-DD for any local date.
 */
export function getMondayOfWeek(input: Date | string = new Date()): string {
  const d = parseLocalDateOnly(input);
  const day = d.getDay(); // 0=Sun, 1=Mon, ..., 6=Sat
  const diffToMonday = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diffToMonday);
  return formatLocalYmd(d);
}

export interface PettyCashWeekBounds {
  weekStart: string; // YYYY-MM-DD (Monday)
  weekEnd: string; // YYYY-MM-DD (Sunday)
  label: string; // e.g. "30 Nov – 06 Des 2026"
  shortLabel: string; // e.g. "30 Nov – 06 Des"
}

export function getWeekBounds(input: Date | string = new Date()): PettyCashWeekBounds {
  const startYmd = getMondayOfWeek(input);
  const startDate = parseLocalDateOnly(startYmd);
  const endDate = new Date(startDate);
  endDate.setDate(endDate.getDate() + 6);
  const endYmd = formatLocalYmd(endDate);

  const fmtShort = new Intl.DateTimeFormat('id-ID', { day: '2-digit', month: 'short' });
  const fmtFull = new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });

  const label =
    startDate.getFullYear() === endDate.getFullYear()
      ? `${fmtShort.format(startDate)} – ${fmtFull.format(endDate)}`
      : `${fmtFull.format(startDate)} – ${fmtFull.format(endDate)}`;

  return {
    weekStart: startYmd,
    weekEnd: endYmd,
    label,
    shortLabel: `${fmtShort.format(startDate)} – ${fmtShort.format(endDate)}`,
  };
}

export function shiftWeekStart(weekStartYmd: string, deltaWeeks: number): string {
  const d = parseLocalDateOnly(getMondayOfWeek(weekStartYmd));
  d.setDate(d.getDate() + deltaWeeks * 7);
  return formatLocalYmd(d);
}

export function extractTransactionYmd(isoOrYmd: string): string {
  return formatLocalYmd(parseLocalDateOnly(isoOrYmd));
}

export function isDateWithinRangeYmd(ymd: string, startYmd: string, endYmd: string): boolean {
  return ymd >= startYmd && ymd <= endYmd;
}

export function generatePettyCashRefNumber(
  existing: PettyCashTransaction[],
  date: Date = new Date()
): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const prefix = `PC-${y}${m}${d}-`;
  let maxSeq = 0;
  for (const tx of existing) {
    if (tx.reference_number.startsWith(prefix)) {
      const seq = Number(tx.reference_number.slice(prefix.length));
      if (Number.isFinite(seq) && seq > maxSeq) maxSeq = seq;
    }
  }
  return `${prefix}${String(maxSeq + 1).padStart(3, '0')}`;
}

/**
 * Deterministic petty cash reference for the automatic top-up created when a
 * cashier shift opens with opening cash. Using the shift number keeps the
 * record idempotent across retries/reloads (reference_number is UNIQUE).
 */
export function buildShiftOpeningPettyCashRef(shiftNumber: string): string {
  const normalized = shiftNumber.trim().replace(/^SHF-/i, '');
  return `${SHIFT_OPENING_PETTY_REF_PREFIX}${normalized}`;
}

/**
 * True for the automatic petty cash top-up generated by `startCashierShift`.
 * These records are system-managed and must not be deleted manually.
 */
export function isShiftOpeningPettyCashTransaction(
  tx: Pick<PettyCashTransaction, 'entry_type' | 'reference_number'>
): boolean {
  return (
    tx.entry_type === 'topup' &&
    String(tx.reference_number || '')
      .trim()
      .toUpperCase()
      .startsWith(SHIFT_OPENING_PETTY_REF_PREFIX)
  );
}

export interface ShiftOpeningPettyCashInput {
  shiftNumber: string;
  shiftLabel: string;
  openingCash: number;
  cashierId: string;
  cashierName: string;
  cashierRole: UserRole;
  startedAtIso: string;
  notes?: string;
}

/**
 * Builds the automatic `topup` transaction that funds petty cash from the
 * opening cash of a newly opened shift. Returns null when opening cash is 0.
 */
export function buildShiftOpeningPettyCashTransaction(
  input: ShiftOpeningPettyCashInput
): PettyCashTransaction | null {
  const amount = Math.max(0, Math.round(Number(input.openingCash) || 0));
  if (amount <= 0) return null;
  const shiftNumber = input.shiftNumber.trim();
  const reference = buildShiftOpeningPettyCashRef(shiftNumber);
  const cleanLabel = input.shiftLabel.trim() || 'Shift';
  const cleanName = input.cashierName.trim() || 'Kasir';
  const cleanNotes = input.notes?.trim();
  return {
    id: `pc-shift-${shiftNumber}`,
    reference_number: reference,
    entry_type: 'topup',
    category: 'lainnya',
    title: `Modal Awal Shift ${shiftNumber}`,
    recipient: 'Kas Drawer',
    amount,
    transaction_date: input.startedAtIso,
    recorded_by_id: input.cashierId,
    recorded_by_name: cleanName,
    recorded_by_role: input.cashierRole,
    notes: `Modal awal buka ${cleanLabel} oleh ${cleanName}${cleanNotes ? ` · ${cleanNotes}` : ''}`,
    finance_approval_status: 'confirmed',
    finance_confirmed_by_name: 'Sistem (Modal Awal Shift)',
    finance_confirmed_at: input.startedAtIso,
  };
}

/**
 * Running petty cash balance from all non-rejected transactions dated strictly
 * before `beforeYmd`. Top-ups (including automatic shift-opening top-ups) add
 * to the balance; expenses reduce it.
 */
export function calculatePettyCashBalanceBefore(params: {
  transactions: PettyCashTransaction[];
  beforeYmd: string;
}): number {
  let balance = 0;
  for (const tx of params.transactions) {
    if (resolvePettyCashApprovalStatus(tx) === 'rejected') continue;
    const ymd = extractTransactionYmd(tx.transaction_date);
    if (ymd >= params.beforeYmd) continue;
    const amt = Math.max(0, Math.round(Number(tx.amount) || 0));
    balance += tx.entry_type === 'topup' ? amt : -amt;
  }
  return balance;
}

export interface PettyCashDailyBucket {
  dateYmd: string;
  dayName: string;
  shortDate: string;
  expenseTotal: number;
  topUpTotal: number;
  expenseCount: number;
}

export interface PettyCashCategorySummary {
  categoryId: PettyCashCategoryId;
  label: string;
  shortLabel: string;
  total: number;
  count: number;
  sharePercent: number;
}

export interface PettyCashCashierSummary {
  cashierName: string;
  role: UserRole;
  expenseTotal: number;
  expenseCount: number;
  topUpTotal: number;
}

export interface WeeklyPettyCashReport {
  weekStart: string;
  weekEnd: string;
  weekLabel: string;
  /** Saldo berjalan sebelum minggu ini (top-up/modal shift − pengeluaran sebelumnya) */
  openingBalance: number;
  /** Semua penambahan saldo pada minggu ini (top-up manual + modal awal shift) */
  totalTopUp: number;
  /** Porsi totalTopUp yang berasal dari modal awal buka shift */
  shiftOpeningTotal: number;
  totalAvailableFunds: number; // openingBalance + totalTopUp
  totalExpense: number;
  expenseCount: number;
  topUpCount: number;
  remainingBalance: number; // totalAvailableFunds - totalExpense
  usagePercent: number; // totalExpense / totalAvailableFunds * 100
  isOverBudget: boolean; // saldo berjalan minus
  averageDailyExpense: number;
  dailyBreakdown: PettyCashDailyBucket[];
  categoryBreakdown: PettyCashCategorySummary[];
  cashierBreakdown: PettyCashCashierSummary[];
  transactions: PettyCashTransaction[];
}

const INDONESIAN_WEEKDAYS = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu'];

export function calculateWeeklyPettyCashReport(params: {
  weekStart: string;
  transactions: PettyCashTransaction[];
}): WeeklyPettyCashReport {
  const bounds = getWeekBounds(params.weekStart);
  const openingBalance = calculatePettyCashBalanceBefore({
    transactions: params.transactions,
    beforeYmd: bounds.weekStart,
  });

  const weekTransactions = params.transactions
    .filter((tx) => {
      const ymd = extractTransactionYmd(tx.transaction_date);
      return isDateWithinRangeYmd(ymd, bounds.weekStart, bounds.weekEnd);
    })
    .sort((a, b) => new Date(b.transaction_date).getTime() - new Date(a.transaction_date).getTime());

  // Build 7 daily buckets Monday..Sunday
  const startDate = parseLocalDateOnly(bounds.weekStart);
  const fmtDayShort = new Intl.DateTimeFormat('id-ID', { day: '2-digit', month: 'short' });
  const dailyMap = new Map<string, PettyCashDailyBucket>();
  const dailyBreakdown: PettyCashDailyBucket[] = [];

  for (let i = 0; i < 7; i += 1) {
    const dt = new Date(startDate);
    dt.setDate(dt.getDate() + i);
    const ymd = formatLocalYmd(dt);
    const bucket: PettyCashDailyBucket = {
      dateYmd: ymd,
      dayName: INDONESIAN_WEEKDAYS[i],
      shortDate: fmtDayShort.format(dt),
      expenseTotal: 0,
      topUpTotal: 0,
      expenseCount: 0,
    };
    dailyMap.set(ymd, bucket);
    dailyBreakdown.push(bucket);
  }

  let totalExpense = 0;
  let totalTopUp = 0;
  let shiftOpeningTotal = 0;
  let expenseCount = 0;
  let topUpCount = 0;

  const catMap = new Map<PettyCashCategoryId, { total: number; count: number }>();
  const cashierMap = new Map<string, PettyCashCashierSummary>();

  for (const tx of weekTransactions) {
    if (resolvePettyCashApprovalStatus(tx) === 'rejected') continue;
    const amt = Math.max(0, Math.round(Number(tx.amount) || 0));
    const ymd = extractTransactionYmd(tx.transaction_date);
    const dayBucket = dailyMap.get(ymd);

    const cashierKey = `${tx.recorded_by_name}::${tx.recorded_by_role}`;
    const existingCashier = cashierMap.get(cashierKey) ?? {
      cashierName: tx.recorded_by_name || 'Kasir',
      role: tx.recorded_by_role,
      expenseTotal: 0,
      expenseCount: 0,
      topUpTotal: 0,
    };

    if (tx.entry_type === 'topup') {
      totalTopUp += amt;
      topUpCount += 1;
      if (isShiftOpeningPettyCashTransaction(tx)) shiftOpeningTotal += amt;
      if (dayBucket) dayBucket.topUpTotal += amt;
      existingCashier.topUpTotal += amt;
    } else {
      totalExpense += amt;
      expenseCount += 1;
      if (dayBucket) {
        dayBucket.expenseTotal += amt;
        dayBucket.expenseCount += 1;
      }
      const prevCat = catMap.get(tx.category) ?? { total: 0, count: 0 };
      prevCat.total += amt;
      prevCat.count += 1;
      catMap.set(tx.category, prevCat);

      existingCashier.expenseTotal += amt;
      existingCashier.expenseCount += 1;
    }

    cashierMap.set(cashierKey, existingCashier);
  }

  const totalAvailableFunds = openingBalance + totalTopUp;
  const remainingBalance = totalAvailableFunds - totalExpense;
  const usagePercent =
    totalAvailableFunds > 0 ? Math.round((totalExpense / totalAvailableFunds) * 1000) / 10 : 0;

  const categoryBreakdown: PettyCashCategorySummary[] = Array.from(catMap.entries())
    .map(([categoryId, stat]) => {
      const def = getPettyCashCategory(categoryId);
      return {
        categoryId,
        label: def.label,
        shortLabel: def.shortLabel,
        total: stat.total,
        count: stat.count,
        sharePercent: totalExpense > 0 ? Math.round((stat.total / totalExpense) * 1000) / 10 : 0,
      };
    })
    .sort((a, b) => b.total - a.total);

  const cashierBreakdown = Array.from(cashierMap.values()).sort(
    (a, b) => b.expenseTotal - a.expenseTotal
  );

  const activeDaysWithExpense = dailyBreakdown.filter((d) => d.expenseCount > 0).length;
  const averageDailyExpense =
    activeDaysWithExpense > 0 ? Math.round(totalExpense / activeDaysWithExpense) : 0;

  return {
    weekStart: bounds.weekStart,
    weekEnd: bounds.weekEnd,
    weekLabel: bounds.label,
    openingBalance,
    totalTopUp,
    shiftOpeningTotal,
    totalAvailableFunds,
    totalExpense,
    expenseCount,
    topUpCount,
    remainingBalance,
    usagePercent,
    isOverBudget: remainingBalance < 0,
    averageDailyExpense,
    dailyBreakdown,
    categoryBreakdown,
    cashierBreakdown,
    transactions: weekTransactions,
  };
}

export interface MonthlyPettyCashWeekSlice {
  weekNumber: number;
  weekStart: string;
  periodStart: string; // Clipped inside the month YYYY-MM-DD
  periodEnd: string; // Clipped inside the month YYYY-MM-DD
  periodLabel: string;
  openingBalance: number;
  totalTopUp: number;
  shiftOpeningTotal: number;
  totalExpense: number;
  expenseCount: number;
  remainingBalance: number;
  usagePercent: number;
}

export interface MonthlyPettyCashSummary {
  yearMonth: string;
  startDate: string;
  endDate: string;
  openingBalance: number;
  totalTopUp: number;
  shiftOpeningTotal: number;
  totalAvailableFunds: number;
  totalExpense: number;
  expenseCount: number;
  topUpCount: number;
  remainingBalance: number;
  usagePercent: number;
  weeklyBreakdown: MonthlyPettyCashWeekSlice[];
  categoryBreakdown: PettyCashCategorySummary[];
  transactions: PettyCashTransaction[];
}

/**
 * Splits a calendar month (YYYY-MM) into consecutive weekly slices aligned to Monday–Sunday,
 * clipped cleanly to the month's first and last day so monthly totals never double-count.
 */
export function getMonthWeekSlices(yearMonth: string): Array<{
  weekNumber: number;
  weekStart: string;
  periodStart: string;
  periodEnd: string;
  periodLabel: string;
}> {
  const match = /^(\d{4})-(\d{2})$/.exec(yearMonth.trim());
  const now = new Date();
  const year = match ? Number(match[1]) : now.getFullYear();
  const monthIdx = match ? Math.max(0, Math.min(11, Number(match[2]) - 1)) : now.getMonth();

  const monthStart = new Date(year, monthIdx, 1);
  const monthEnd = new Date(year, monthIdx + 1, 0);
  const monthEndYmd = formatLocalYmd(monthEnd);
  const fmtShort = new Intl.DateTimeFormat('id-ID', { day: '2-digit', month: 'short' });

  const slices: Array<{
    weekNumber: number;
    weekStart: string;
    periodStart: string;
    periodEnd: string;
    periodLabel: string;
  }> = [];

  let cursor = new Date(monthStart);
  let weekNum = 1;

  while (formatLocalYmd(cursor) <= monthEndYmd) {
    const periodStartDate = new Date(cursor);
    const weekStart = getMondayOfWeek(periodStartDate);
    const dayOfWeek = periodStartDate.getDay(); // 0=Sun..6=Sat
    const daysUntilSunday = dayOfWeek === 0 ? 0 : 7 - dayOfWeek;
    const rawEnd = new Date(periodStartDate);
    rawEnd.setDate(rawEnd.getDate() + daysUntilSunday);
    const periodEndDate = rawEnd.getTime() > monthEnd.getTime() ? new Date(monthEnd) : rawEnd;

    const periodStart = formatLocalYmd(periodStartDate);
    const periodEnd = formatLocalYmd(periodEndDate);
    const periodLabel =
      periodStart === periodEnd
        ? fmtShort.format(periodStartDate)
        : `${fmtShort.format(periodStartDate)} – ${fmtShort.format(periodEndDate)}`;

    slices.push({
      weekNumber: weekNum,
      weekStart,
      periodStart,
      periodEnd,
      periodLabel,
    });

    const nextDay = new Date(periodEndDate);
    nextDay.setDate(nextDay.getDate() + 1);
    cursor = nextDay;
    weekNum += 1;
  }

  return slices;
}

export function calculateMonthlyPettyCashSummary(params: {
  yearMonth: string;
  transactions: PettyCashTransaction[];
}): MonthlyPettyCashSummary {
  const slices = getMonthWeekSlices(params.yearMonth);
  const startDate = slices[0]?.periodStart ?? `${params.yearMonth}-01`;
  const endDate = slices[slices.length - 1]?.periodEnd ?? `${params.yearMonth}-31`;
  const openingBalance = calculatePettyCashBalanceBefore({
    transactions: params.transactions,
    beforeYmd: startDate,
  });

  const monthTransactions = params.transactions
    .filter((tx) => {
      const ymd = extractTransactionYmd(tx.transaction_date);
      return isDateWithinRangeYmd(ymd, startDate, endDate);
    })
    .sort((a, b) => new Date(b.transaction_date).getTime() - new Date(a.transaction_date).getTime());

  let totalTopUp = 0;
  let shiftOpeningTotal = 0;
  let totalExpense = 0;
  let expenseCount = 0;
  let topUpCount = 0;

  const catMap = new Map<PettyCashCategoryId, { total: number; count: number }>();
  let runningBalance = openingBalance;

  const weeklyBreakdown: MonthlyPettyCashWeekSlice[] = slices.map((slice) => {
    const sliceOpening = runningBalance;
    const sliceTxs = monthTransactions.filter((tx) => {
      const ymd = extractTransactionYmd(tx.transaction_date);
      return isDateWithinRangeYmd(ymd, slice.periodStart, slice.periodEnd);
    });

    let sliceExpense = 0;
    let sliceTopUp = 0;
    let sliceShiftOpening = 0;
    let sliceExpenseCount = 0;

    for (const tx of sliceTxs) {
      if (resolvePettyCashApprovalStatus(tx) === 'rejected') continue;
      const amt = Math.max(0, Math.round(Number(tx.amount) || 0));
      if (tx.entry_type === 'topup') {
        sliceTopUp += amt;
        if (isShiftOpeningPettyCashTransaction(tx)) sliceShiftOpening += amt;
        topUpCount += 1;
      } else {
        sliceExpense += amt;
        sliceExpenseCount += 1;
        expenseCount += 1;
        const prev = catMap.get(tx.category) ?? { total: 0, count: 0 };
        prev.total += amt;
        prev.count += 1;
        catMap.set(tx.category, prev);
      }
    }

    totalTopUp += sliceTopUp;
    shiftOpeningTotal += sliceShiftOpening;
    totalExpense += sliceExpense;

    const sliceAvailable = sliceOpening + sliceTopUp;
    const remainingBalance = sliceAvailable - sliceExpense;
    runningBalance = remainingBalance;
    const usagePercent =
      sliceAvailable > 0 ? Math.round((sliceExpense / sliceAvailable) * 1000) / 10 : 0;

    return {
      weekNumber: slice.weekNumber,
      weekStart: slice.weekStart,
      periodStart: slice.periodStart,
      periodEnd: slice.periodEnd,
      periodLabel: slice.periodLabel,
      openingBalance: sliceOpening,
      totalTopUp: sliceTopUp,
      shiftOpeningTotal: sliceShiftOpening,
      totalExpense: sliceExpense,
      expenseCount: sliceExpenseCount,
      remainingBalance,
      usagePercent,
    };
  });

  const totalAvailableFunds = openingBalance + totalTopUp;
  const remainingBalance = totalAvailableFunds - totalExpense;
  const usagePercent =
    totalAvailableFunds > 0 ? Math.round((totalExpense / totalAvailableFunds) * 1000) / 10 : 0;

  const categoryBreakdown: PettyCashCategorySummary[] = Array.from(catMap.entries())
    .map(([categoryId, stat]) => {
      const def = getPettyCashCategory(categoryId);
      return {
        categoryId,
        label: def.label,
        shortLabel: def.shortLabel,
        total: stat.total,
        count: stat.count,
        sharePercent: totalExpense > 0 ? Math.round((stat.total / totalExpense) * 1000) / 10 : 0,
      };
    })
    .sort((a, b) => b.total - a.total);

  return {
    yearMonth: params.yearMonth,
    startDate,
    endDate,
    openingBalance,
    totalTopUp,
    shiftOpeningTotal,
    totalAvailableFunds,
    totalExpense,
    expenseCount,
    topUpCount,
    remainingBalance,
    usagePercent,
    weeklyBreakdown,
    categoryBreakdown,
    transactions: monthTransactions,
  };
}

function formatDateTimeId(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(dt);
}

/**
 * Builds an Excel/CSV export payload for the Weekly Petty Cash Report.
 */
export function buildWeeklyPettyCashExcelData(params: {
  report: WeeklyPettyCashReport;
  shopName?: string;
}): ExcelExportPayload {
  const { report, shopName } = params;
  const prefix = (shopName || 'BrewFlow').replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'BrewFlow';

  const summaryRows: Array<Record<string, string | number>> = [
    { Keterangan: 'Nama Outlet', Nilai: shopName || 'BrewFlow Coffee' },
    { Keterangan: 'Periode Laporan Mingguan', Nilai: report.weekLabel },
    { Keterangan: 'Rentang Tanggal', Nilai: `${report.weekStart} s/d ${report.weekEnd}` },
    { Keterangan: 'Saldo Awal / Saldo Berjalan Sebelum Minggu Ini (Rp)', Nilai: report.openingBalance },
    {
      Keterangan: 'Total Penambahan Saldo / Top-Up Termasuk Modal Awal Shift (Rp)',
      Nilai: report.totalTopUp,
    },
    { Keterangan: '  Termasuk Modal Awal Buka Shift (Rp)', Nilai: report.shiftOpeningTotal },
    { Keterangan: 'Total Dana Tersedia (Rp)', Nilai: report.totalAvailableFunds },
    { Keterangan: 'Total Penggunaan Petty Cash (Rp)', Nilai: report.totalExpense },
    { Keterangan: 'Jumlah Transaksi Pengeluaran', Nilai: report.expenseCount },
    { Keterangan: 'Sisa Saldo Berjalan Petty Cash (Rp)', Nilai: report.remainingBalance },
    { Keterangan: 'Persentase Terpakai (%)', Nilai: `${report.usagePercent}%` },
    {
      Keterangan: 'Status Saldo',
      Nilai: report.isOverBudget ? 'SALDO KURANG — PERLU TOP-UP' : 'Saldo Cukup',
    },
  ];

  const txRows: Array<Record<string, string | number>> = report.transactions.map((tx) => ({
    'Tanggal & Jam': formatDateTimeId(tx.transaction_date),
    'No. Referensi': tx.reference_number,
    Jenis:
      tx.entry_type === 'topup'
        ? isShiftOpeningPettyCashTransaction(tx)
          ? 'Modal Awal Shift'
          : 'Isi Ulang / Top-Up'
        : 'Pengeluaran Petty Cash',
    Kategori:
      tx.entry_type === 'topup'
        ? isShiftOpeningPettyCashTransaction(tx)
          ? 'Modal Awal Buka Shift'
          : 'Isi Ulang Kas Kecil'
        : getPettyCashCategoryLabel(tx.category),
    'Keperluan / Deskripsi': tx.title,
    'Toko / Penerima': tx.recipient || '-',
    'Nominal (Rp)': tx.amount,
    'Dicatat Oleh': tx.recorded_by_name,
    'No. Nota / Bukti': tx.receipt_note || '-',
    Catatan: tx.notes || '-',
  }));

  const dailyAndCategoryRows: Array<Record<string, string | number>> = [
    ...report.dailyBreakdown.map((d) => ({
      Kelompok: 'Harian',
      Label: `${d.dayName} (${d.shortDate})`,
      'Jumlah Transaksi': d.expenseCount,
      'Pengeluaran (Rp)': d.expenseTotal,
      'Top-Up (Rp)': d.topUpTotal,
      'Porsi (%)':
        report.totalExpense > 0
          ? `${Math.round((d.expenseTotal / report.totalExpense) * 1000) / 10}%`
          : '0%',
    })),
    ...report.categoryBreakdown.map((c) => ({
      Kelompok: 'Kategori',
      Label: c.label,
      'Jumlah Transaksi': c.count,
      'Pengeluaran (Rp)': c.total,
      'Top-Up (Rp)': 0,
      'Porsi (%)': `${c.sharePercent}%`,
    })),
  ];

  return {
    fileName: `${prefix}_Laporan_Petty_Cash_Mingguan_${report.weekStart}_sd_${report.weekEnd}.xlsx`,
    sheets: [
      { name: 'Ringkasan Petty Cash', rows: summaryRows },
      { name: 'Transaksi Petty Cash', rows: txRows },
      { name: 'Rekap Harian & Kategori', rows: dailyAndCategoryRows },
    ],
    recordCount: report.transactions.length,
    summaryText: `Laporan Petty Cash Mingguan (${report.weekLabel}): ${report.expenseCount} pengeluaran`,
  };
}
