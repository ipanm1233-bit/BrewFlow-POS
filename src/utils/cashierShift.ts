import type {
  CashDenominationCount,
  CashierShiftRecord,
  CashReconciliationStatus,
  FinanceIncomeRecord,
  OrderRecord,
  PettyCashTransaction,
  PurchaseRecord,
  ShiftFinancialSnapshot,
} from '../types';
import { resolvePurchasePaymentSource } from './expenseTempo';
import { isOrderCancelled, isOrderRevenueEligible } from './financeAnalytics';
import { formatRupiah } from './format';

export const IDR_CASH_DENOMINATIONS = [100000, 50000, 20000, 10000, 5000, 2000, 1000, 500] as const;

export const SHIFT_LABEL_OPTIONS = [
  'Shift Pagi',
  'Shift Siang',
  'Shift Sore',
  'Shift Malam',
  'Full Day',
] as const;

export function getLocalDateKey(isoOrDate: string | Date): string {
  const d = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
  if (Number.isNaN(d.getTime())) {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  }
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function getDefaultShiftLabel(date: Date = new Date()): string {
  const hour = date.getHours();
  if (hour >= 5 && hour < 11) return 'Shift Pagi';
  if (hour >= 11 && hour < 15) return 'Shift Siang';
  if (hour >= 15 && hour < 19) return 'Shift Sore';
  return 'Shift Malam';
}

export function generateShiftNumber(
  existingShifts: Pick<CashierShiftRecord, 'shift_number'>[],
  now: Date = new Date()
): string {
  const dateSlug = getLocalDateKey(now).replaceAll('-', '');
  const prefix = `SHF-${dateSlug}-`;
  let maxSeq = 0;
  for (const s of existingShifts) {
    if (s.shift_number.startsWith(prefix)) {
      const seq = Number.parseInt(s.shift_number.slice(prefix.length), 10);
      if (Number.isFinite(seq) && seq > maxSeq) {
        maxSeq = seq;
      }
    }
  }
  return `${prefix}${String(maxSeq + 1).padStart(2, '0')}`;
}

export function calculateDenominationsTotal(denominations: CashDenominationCount[]): number {
  let total = 0;
  for (const item of denominations) {
    const denom = Math.max(0, Math.round(Number(item.denomination) || 0));
    const count = Math.max(0, Math.floor(Number(item.count) || 0));
    total += denom * count;
  }
  return total;
}

export function computeShiftFinancialSnapshot(params: {
  shift: Pick<CashierShiftRecord, 'started_at' | 'ended_at'>;
  orders: OrderRecord[];
  purchases: PurchaseRecord[];
  financeIncomes: FinanceIncomeRecord[];
  pettyCashTransactions?: PettyCashTransaction[];
  closedAt?: string;
}): ShiftFinancialSnapshot {
  const { shift, orders, purchases, financeIncomes } = params;
  const closedAtIso = params.closedAt ?? shift.ended_at ?? new Date().toISOString();
  const startMs = new Date(shift.started_at).getTime();
  const endMs = new Date(closedAtIso).getTime();
  // Use the shift start date as the business date. A shift that closes after
  // midnight should still report the day it belongs to (e.g. Shift Siang 7 Des
  // that closes 01:00 on 8 Des must report 7 Des, not 8 Des with zeroes).
  const dailyDateKey = getLocalDateKey(shift.started_at);

  let shiftOrderCount = 0;
  let shiftItemsSold = 0;
  let shiftGrossSubtotal = 0;
  let shiftTotalDiscount = 0;
  let shiftTotalTax = 0;
  let shiftTotalSales = 0;
  let shiftCashSales = 0;
  let shiftCashOrderCount = 0;
  let shiftQrisSales = 0;
  let shiftQrisOrderCount = 0;
  let shiftDebitSales = 0;
  let shiftDebitOrderCount = 0;
  let shiftCancelledCount = 0;

  let shiftCashExpenses = 0;
  let shiftCashNonSalesIncome = 0;

  let dailyOrderCount = 0;
  let dailyTotalSales = 0;
  let dailyCashSales = 0;
  let dailyQrisSales = 0;
  let dailyDebitSales = 0;

  for (const order of orders) {
    const orderMs = new Date(order.created_at).getTime();
    if (Number.isNaN(orderMs)) continue;

    const inShiftWindow = orderMs >= startMs && orderMs <= endMs;
    const inDailyWindow = getLocalDateKey(order.created_at) === dailyDateKey;

    if (inShiftWindow && isOrderCancelled(order)) {
      shiftCancelledCount += 1;
      continue;
    }

    if (!isOrderRevenueEligible(order)) continue;

    const totalAmount = Math.max(0, Math.round(Number(order.total_amount) || 0));
    const subtotal = Math.max(0, Math.round(Number(order.subtotal) || 0));
    const discount = Math.max(0, Math.round(Number(order.discount_amount) || 0));
    const tax = Math.max(0, Math.round(Number(order.tax_amount) || 0));
    const itemsQty = order.items.reduce((sum, it) => sum + (Number(it.quantity) || 0), 0);

    if (inShiftWindow) {
      shiftOrderCount += 1;
      shiftItemsSold += itemsQty;
      shiftGrossSubtotal += subtotal;
      shiftTotalDiscount += discount;
      shiftTotalTax += tax;
      shiftTotalSales += totalAmount;

      if (order.payment_method === 'cash') {
        shiftCashSales += totalAmount;
        shiftCashOrderCount += 1;
      } else if (order.payment_method === 'qris') {
        shiftQrisSales += totalAmount;
        shiftQrisOrderCount += 1;
      } else if (order.payment_method === 'debit') {
        shiftDebitSales += totalAmount;
        shiftDebitOrderCount += 1;
      }
    }

    if (inDailyWindow) {
      dailyOrderCount += 1;
      dailyTotalSales += totalAmount;
      if (order.payment_method === 'cash') {
        dailyCashSales += totalAmount;
      } else if (order.payment_method === 'qris') {
        dailyQrisSales += totalAmount;
      } else if (order.payment_method === 'debit') {
        dailyDebitSales += totalAmount;
      }
    }
  }

  let dailyNonSalesIncome = 0;
  for (const inc of financeIncomes) {
    const amount = Math.max(0, Math.round(Number(inc.amount) || 0));
    if (getLocalDateKey(inc.income_date) === dailyDateKey) {
      dailyNonSalesIncome += amount;
    }
    const incomeMs = new Date(inc.income_date).getTime();
    if (
      !Number.isNaN(incomeMs) &&
      incomeMs >= startMs &&
      incomeMs <= endMs &&
      inc.payment_method === 'cash'
    ) {
      shiftCashNonSalesIncome += amount;
    }
  }

  let dailyTotalExpenses = 0;
  let dailyCashExpenses = 0;
  const drawerCashPurchaseRefs = new Set<string>();
  for (const po of purchases) {
    const cost = Math.max(0, Math.round(Number(po.total_cost) || 0));
    const effectiveMethod = po.settlement_payment_method ?? po.payment_method;
    const isPaidCash = effectiveMethod === 'cash' && po.payment_status !== 'unpaid';
    const isDrawerCash = isPaidCash && resolvePurchasePaymentSource(po) === 'kas_cafe';
    const purchaseMs = new Date(po.purchase_date).getTime();
    const inShiftWindow = !Number.isNaN(purchaseMs) && purchaseMs >= startMs && purchaseMs <= endMs;

    if (getLocalDateKey(po.purchase_date) === dailyDateKey) {
      dailyTotalExpenses += cost;
      if (isPaidCash) {
        dailyCashExpenses += cost;
      }
    }

    if (inShiftWindow && isDrawerCash) {
      shiftCashExpenses += cost;
      const ref = (po.invoice_number ?? '').trim().toLowerCase();
      if (ref) drawerCashPurchaseRefs.add(ref);
    }
  }

  // Model 1 (cash drawer payout): petty cash expenses are paid from the drawer,
  // so they must reduce "Kas Seharusnya". Pending expenses are still real cash
  // out, so include them; rejected expenses are assumed returned and excluded.
  // Purchases created from the owner confirmation are already counted above,
  // so skip petty cash rows that share the same reference number.
  for (const tx of params.pettyCashTransactions ?? []) {
    if (tx.entry_type !== 'expense') continue;
    if (tx.finance_approval_status === 'rejected') continue;
    const txMs = new Date(tx.transaction_date).getTime();
    if (Number.isNaN(txMs) || txMs < startMs || txMs > endMs) continue;
    const ref = (tx.reference_number ?? '').trim().toLowerCase();
    if (ref && drawerCashPurchaseRefs.has(ref)) continue;
    shiftCashExpenses += Math.max(0, Math.round(Number(tx.amount) || 0));
  }

  const dailyNetCashFlow = dailyTotalSales + dailyNonSalesIncome - dailyTotalExpenses;

  return {
    shiftOrderCount,
    shiftItemsSold,
    shiftGrossSubtotal,
    shiftTotalDiscount,
    shiftTotalTax,
    shiftTotalSales,
    shiftCashSales,
    shiftCashOrderCount,
    shiftCashExpenses,
    shiftCashNonSalesIncome,
    shiftQrisSales,
    shiftQrisOrderCount,
    shiftDebitSales,
    shiftDebitOrderCount,
    shiftCancelledCount,
    dailyDateKey,
    dailyOrderCount,
    dailyTotalSales,
    dailyCashSales,
    dailyQrisSales,
    dailyDebitSales,
    dailyNonSalesIncome,
    dailyTotalExpenses,
    dailyCashExpenses,
    dailyNetCashFlow,
  };
}

export interface CashReconciliationEvaluation {
  requiresCashCount: boolean;
  openingCash: number;
  systemCashSales: number;
  cashIncome: number;
  cashExpenses: number;
  expectedCashTotal: number;
  countedCashTotal: number | null;
  discrepancy: number | null;
  status: CashReconciliationStatus;
  isValidToClose: boolean;
  validationError: string | null;
}

export function evaluateCashReconciliation(params: {
  openingCash: number;
  shiftCashSales: number;
  shiftCashOrderCount: number;
  countedCashInput: number | null;
  shiftCashExpenses?: number;
  shiftCashNonSalesIncome?: number;
}): CashReconciliationEvaluation {
  const openingCash = Math.max(0, Math.round(Number(params.openingCash) || 0));
  const systemCashSales = Math.max(0, Math.round(Number(params.shiftCashSales) || 0));
  const cashIncome = Math.max(0, Math.round(Number(params.shiftCashNonSalesIncome) || 0));
  const cashExpenses = Math.max(0, Math.round(Number(params.shiftCashExpenses) || 0));
  const requiresCashCount =
    params.shiftCashOrderCount > 0 || systemCashSales > 0 || cashIncome > 0 || cashExpenses > 0;
  const expectedCashTotal = openingCash + systemCashSales + cashIncome - cashExpenses;

  const hasCountedValue =
    params.countedCashInput !== null &&
    params.countedCashInput !== undefined &&
    Number.isFinite(params.countedCashInput) &&
    params.countedCashInput >= 0;

  if (requiresCashCount && !hasCountedValue) {
    return {
      requiresCashCount: true,
      openingCash,
      systemCashSales,
      cashIncome,
      cashExpenses,
      expectedCashTotal,
      countedCashTotal: null,
      discrepancy: null,
      status: 'short',
      isValidToClose: false,
      validationError:
        'Terdapat transaksi atau pengeluaran Tunai pada shift ini. Kasir wajib menghitung dan mengisi jumlah uang tunai fisik sebelum mengakhiri shift.',
    };
  }

  if (!hasCountedValue) {
    return {
      requiresCashCount: false,
      openingCash,
      systemCashSales,
      cashIncome,
      cashExpenses,
      expectedCashTotal,
      countedCashTotal: null,
      discrepancy: null,
      status: 'not_required',
      isValidToClose: true,
      validationError: null,
    };
  }

  const countedCashTotal = Math.max(0, Math.round(params.countedCashInput!));
  const discrepancy = countedCashTotal - expectedCashTotal;
  const status: CashReconciliationStatus =
    discrepancy === 0 ? 'matched' : discrepancy > 0 ? 'over' : 'short';

  return {
    requiresCashCount,
    openingCash,
    systemCashSales,
    cashIncome,
    cashExpenses,
    expectedCashTotal,
    countedCashTotal,
    discrepancy,
    status,
    isValidToClose: true,
    validationError: null,
  };
}

/**
 * Recalculates the cash reconciliation of an already-closed shift without
 * mutating the stored row. Used when reprinting history so old reports that
 * were saved before petty-cash deductions keep showing the corrected numbers.
 */
export function recomputeShiftCashReconciliation(params: {
  shift: CashierShiftRecord;
  orders: OrderRecord[];
  purchases: PurchaseRecord[];
  financeIncomes: FinanceIncomeRecord[];
  pettyCashTransactions?: PettyCashTransaction[];
}): CashierShiftRecord {
  const { shift } = params;
  if (shift.status !== 'closed' || !shift.ended_at) return shift;

  const snapshot = computeShiftFinancialSnapshot({
    shift,
    orders: params.orders,
    purchases: params.purchases,
    financeIncomes: params.financeIncomes,
    pettyCashTransactions: params.pettyCashTransactions,
    closedAt: shift.ended_at,
  });

  const baseSummary = shift.summary ?? snapshot;
  const reconciliation = evaluateCashReconciliation({
    openingCash: shift.opening_cash,
    shiftCashSales: baseSummary.shiftCashSales,
    shiftCashOrderCount: baseSummary.shiftCashOrderCount,
    countedCashInput: shift.counted_cash_total ?? null,
    shiftCashExpenses: snapshot.shiftCashExpenses,
    shiftCashNonSalesIncome: snapshot.shiftCashNonSalesIncome,
  });

  const hasCountedCash = shift.counted_cash_total !== undefined;

  return {
    ...shift,
    expected_cash_total: reconciliation.expectedCashTotal,
    cash_discrepancy: hasCountedCash ? (reconciliation.discrepancy ?? undefined) : shift.cash_discrepancy,
    cash_reconciliation_status: hasCountedCash
      ? reconciliation.status
      : shift.cash_reconciliation_status,
    summary: {
      ...baseSummary,
      shiftCashExpenses: snapshot.shiftCashExpenses,
      shiftCashNonSalesIncome: snapshot.shiftCashNonSalesIncome,
    },
  };
}

export function formatShiftDuration(startedAt: string, endedAt?: string): string {
  const startMs = new Date(startedAt).getTime();
  const endMs = new Date(endedAt ?? new Date().toISOString()).getTime();
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) {
    return '< 1 menit';
  }
  const totalMinutes = Math.floor((endMs - startMs) / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${Math.max(1, minutes)} menit`;
  if (minutes === 0) return `${hours} jam`;
  return `${hours} jam ${minutes} mnt`;
}

export function getCashReconciliationLabel(
  status?: CashReconciliationStatus,
  discrepancy?: number
): string {
  if (!status || status === 'not_required') {
    return 'Tanpa Penjualan Tunai';
  }
  if (status === 'matched') {
    return 'Sesuai Sistem (Rp 0)';
  }
  const abs = Math.abs(Math.round(discrepancy ?? 0));
  if (status === 'over') {
    return `Lebih +${formatRupiah(abs)}`;
  }
  return `Kurang -${formatRupiah(abs)}`;
}
