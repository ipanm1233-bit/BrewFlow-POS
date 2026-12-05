import type {
  FinanceIncomeRecord,
  OrderRecord,
  PettyCashTransaction,
  PurchaseRecord,
} from '../types';
import { isOrderCancelled, isOrderRevenueEligible } from './financeAnalytics';

export const DEFAULT_PERIODIC_RECAP_HOURS = 5;
export const LAST_PERIODIC_RECAP_STORAGE_KEY = 'brewflow_wa_last_periodic_recap_v1';

export interface PeriodicRecapTopMenu {
  name: string;
  quantity: number;
  revenue: number;
}

export interface PeriodicRecapSnapshot {
  intervalHours: number;
  windowStartIso: string;
  windowEndIso: string;
  windowLabel: string;
  // Window metrics (last N hours, default 5h)
  windowOrderCount: number;
  windowCancelledCount: number;
  windowItemsSold: number;
  windowTotalSales: number;
  windowCashSales: number;
  windowQrisSales: number;
  windowDebitSales: number;
  windowPurchaseCount: number;
  windowPurchaseTotal: number;
  windowUnpaidPurchaseTotal: number;
  windowPettyCashCount: number;
  windowPettyCashTotal: number;
  windowTotalExpenses: number;
  windowNonSalesIncome: number;
  windowNetCashFlow: number;
  topMenus: PeriodicRecapTopMenu[];
  // Cumulative today metrics (local calendar day of windowEnd)
  todayDateKey: string;
  todayOrderCount: number;
  todayTotalSales: number;
  todayTotalExpenses: number;
  todayNetCashFlow: number;
}

function formatLocalDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatTimeHm(date: Date): string {
  const h = String(date.getHours()).padStart(2, '0');
  const m = String(date.getMinutes()).padStart(2, '0');
  return `${h}:${m}`;
}

function parseTimestampMs(raw: string | undefined | null): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Date-only strings (YYYY-MM-DD) are parsed in local midday so timezone offsets never shift days
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const [y, m, d] = trimmed.split('-').map(Number);
    const localDate = new Date(y, m - 1, d, 12, 0, 0, 0);
    return Number.isNaN(localDate.getTime()) ? null : localDate.getTime();
  }
  const ms = Date.parse(trimmed);
  return Number.isNaN(ms) ? null : ms;
}

/**
 * Checks whether at least `intervalHours` (default 5h) have elapsed since the last periodic recap.
 */
export function isPeriodicRecapDue(params: {
  lastSentAtIso: string | null | undefined;
  nowMs?: number;
  intervalHours?: number;
}): boolean {
  const intervalHours = Math.max(1, Number(params.intervalHours) || DEFAULT_PERIODIC_RECAP_HOURS);
  const nowMs = params.nowMs ?? Date.now();
  if (!params.lastSentAtIso) return true;
  const lastMs = Date.parse(params.lastSentAtIso);
  if (Number.isNaN(lastMs)) return true;
  const intervalMs = intervalHours * 60 * 60 * 1000;
  return nowMs - lastMs >= intervalMs;
}

/**
 * Computes an accurate 5-hour (or custom N-hour) window summary of orders & expenses
 * plus today's cumulative totals for Owner WhatsApp periodic recaps.
 */
export function computePeriodicRecapSnapshot(params: {
  orders: OrderRecord[];
  purchases: PurchaseRecord[];
  pettyCashTransactions?: PettyCashTransaction[];
  financeIncomes?: FinanceIncomeRecord[];
  now?: Date;
  intervalHours?: number;
}): PeriodicRecapSnapshot {
  const intervalHours = Math.max(1, Math.round(Number(params.intervalHours) || DEFAULT_PERIODIC_RECAP_HOURS));
  const windowEnd = params.now ?? new Date();
  const windowEndMs = windowEnd.getTime();
  const windowStartMs = windowEndMs - intervalHours * 60 * 60 * 1000;
  const windowStart = new Date(windowStartMs);
  const todayDateKey = formatLocalDateKey(windowEnd);

  let windowOrderCount = 0;
  let windowCancelledCount = 0;
  let windowItemsSold = 0;
  let windowTotalSales = 0;
  let windowCashSales = 0;
  let windowQrisSales = 0;
  let windowDebitSales = 0;

  let todayOrderCount = 0;
  let todayTotalSales = 0;

  const menuMap = new Map<string, PeriodicRecapTopMenu>();

  for (const order of params.orders) {
    const ms = parseTimestampMs(order.created_at);
    if (ms === null) continue;
    const isToday = formatLocalDateKey(new Date(ms)) === todayDateKey;
    const inWindow = ms >= windowStartMs && ms <= windowEndMs;

    if (isOrderCancelled(order)) {
      if (inWindow) windowCancelledCount += 1;
      continue;
    }
    if (!isOrderRevenueEligible(order)) continue;

    if (isToday) {
      todayOrderCount += 1;
      todayTotalSales += order.total_amount;
    }

    if (inWindow) {
      windowOrderCount += 1;
      windowTotalSales += order.total_amount;
      if (order.payment_method === 'cash') windowCashSales += order.total_amount;
      else if (order.payment_method === 'qris') windowQrisSales += order.total_amount;
      else if (order.payment_method === 'debit') windowDebitSales += order.total_amount;

      for (const item of order.items ?? []) {
        windowItemsSold += item.quantity;
        const existing = menuMap.get(item.menu_name);
        if (existing) {
          existing.quantity += item.quantity;
          existing.revenue += item.subtotal;
        } else {
          menuMap.set(item.menu_name, {
            name: item.menu_name,
            quantity: item.quantity,
            revenue: item.subtotal,
          });
        }
      }
    }
  }

  let windowPurchaseCount = 0;
  let windowPurchaseTotal = 0;
  let windowUnpaidPurchaseTotal = 0;
  let todayPurchaseTotal = 0;

  for (const po of params.purchases) {
    const ms = parseTimestampMs(po.purchase_date);
    if (ms === null) continue;
    const isToday = formatLocalDateKey(new Date(ms)) === todayDateKey;
    const inWindow = ms >= windowStartMs && ms <= windowEndMs;

    if (isToday) {
      todayPurchaseTotal += po.total_cost;
    }
    if (inWindow) {
      windowPurchaseCount += 1;
      windowPurchaseTotal += po.total_cost;
      if (po.payment_status === 'unpaid') {
        windowUnpaidPurchaseTotal += po.total_cost;
      }
    }
  }

  let windowPettyCashCount = 0;
  let windowPettyCashTotal = 0;
  let todayPettyCashTotal = 0;

  for (const tx of params.pettyCashTransactions ?? []) {
    if (tx.entry_type !== 'expense') continue;
    const ms = parseTimestampMs(tx.transaction_date);
    if (ms === null) continue;
    const isToday = formatLocalDateKey(new Date(ms)) === todayDateKey;
    const inWindow = ms >= windowStartMs && ms <= windowEndMs;

    if (isToday) {
      todayPettyCashTotal += tx.amount;
    }
    if (inWindow) {
      windowPettyCashCount += 1;
      windowPettyCashTotal += tx.amount;
    }
  }

  let windowNonSalesIncome = 0;
  let todayNonSalesIncome = 0;

  for (const inc of params.financeIncomes ?? []) {
    const ms = parseTimestampMs(inc.income_date);
    if (ms === null) continue;
    const isToday = formatLocalDateKey(new Date(ms)) === todayDateKey;
    const inWindow = ms >= windowStartMs && ms <= windowEndMs;
    if (isToday) todayNonSalesIncome += inc.amount;
    if (inWindow) windowNonSalesIncome += inc.amount;
  }

  const windowTotalExpenses = windowPurchaseTotal + windowPettyCashTotal;
  const windowNetCashFlow = windowTotalSales + windowNonSalesIncome - windowTotalExpenses;

  const todayTotalExpenses = todayPurchaseTotal + todayPettyCashTotal;
  const todayNetCashFlow = todayTotalSales + todayNonSalesIncome - todayTotalExpenses;

  const topMenus = Array.from(menuMap.values())
    .sort((a, b) => b.quantity - a.quantity || b.revenue - a.revenue)
    .slice(0, 3);

  const windowLabel = `${formatTimeHm(windowStart)} – ${formatTimeHm(windowEnd)} WIB`;

  return {
    intervalHours,
    windowStartIso: windowStart.toISOString(),
    windowEndIso: windowEnd.toISOString(),
    windowLabel,
    windowOrderCount,
    windowCancelledCount,
    windowItemsSold,
    windowTotalSales,
    windowCashSales,
    windowQrisSales,
    windowDebitSales,
    windowPurchaseCount,
    windowPurchaseTotal,
    windowUnpaidPurchaseTotal,
    windowPettyCashCount,
    windowPettyCashTotal,
    windowTotalExpenses,
    windowNonSalesIncome,
    windowNetCashFlow,
    topMenus,
    todayDateKey,
    todayOrderCount,
    todayTotalSales,
    todayTotalExpenses,
    todayNetCashFlow,
  };
}
