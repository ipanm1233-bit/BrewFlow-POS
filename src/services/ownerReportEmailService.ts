import { getAppSessionToken, supabase } from '../lib/supabase';
import type { MonthlyOwnerReportMetrics } from '../utils/excelExport';

export interface OwnerReportEmailBreakdownItem {
  label: string;
  total: number;
  count: number;
}

export interface OwnerReportEmailPettyCategoryItem {
  shortLabel: string;
  total: number;
  sharePercent: number;
}

export interface OwnerReportEmailPayload {
  yearMonth: string;
  monthLabel: string;
  shopName: string;
  senderName?: string;
  metrics: {
    completedOrderCount: number;
    cancelledOrderCount: number;
    grossSales: number;
    memberDiscounts: number;
    voucherDiscounts: number;
    taxCollected: number;
    netSalesRevenue: number;
    posSalesExTax: number;
    nonSalesOperatingIncome: number;
    capitalInjectionIncome: number;
    totalOperatingRevenue: number;
    soldHppCost: number;
    foodCostPercent: number;
    grossProfit: number;
    grossMarginPercent: number;
    operationalExpenseNet: number;
    pettyCashExpenseTotal: number;
    pettyCashExpenseCount: number;
    pettyCashOpeningBalance: number;
    pettyCashTopUp: number;
    pettyCashShiftOpening: number;
    pettyCashRemainingBalance: number;
    pettyCashUsagePercent: number;
    employeeAllowanceHppCost: number;
    employeeAllowanceCount: number;
    totalOperatingExpensesAll: number;
    operatingNetProfit: number;
    netProfitMarginPercent: number;
    totalCashInflow: number;
    totalCashOutflow: number;
    estimatedNetCashFlow: number;
    cashRevenue: number;
    qrisRevenue: number;
    debitRevenue: number;
    totalPurchaseNet: number;
    unpaidExpenseTotal: number;
    unpaidExpenseCount: number;
    totalStockValuation: number;
    lowStockCount: number;
    totalInventoryItems: number;
    opnameSessionCount: number;
    opnameDiscrepancyCount: number;
    operationalExpenseBreakdown: OwnerReportEmailBreakdownItem[];
    pettyCashCategoryBreakdown: OwnerReportEmailPettyCategoryItem[];
  };
}

export interface SendOwnerReportEmailResult {
  sent: boolean;
  configured: boolean;
  provider?: string;
  to?: string;
  id?: string | null;
  error?: string;
}

const MAX_BREAKDOWN_ITEMS = 12;

/**
 * Susun payload ringkas analisa laporan bulanan dari metrik laporan yang sama
 * dengan modal Laporan Bulanan Store. Penerima email TIDAK ditentukan di sini;
 * server selalu me-resolve email Owner aktif dari database.
 */
export function buildOwnerReportEmailPayload(params: {
  metrics: MonthlyOwnerReportMetrics;
  shopName: string;
  senderName?: string;
}): OwnerReportEmailPayload {
  const { metrics } = params;
  return {
    yearMonth: metrics.yearMonth,
    monthLabel: metrics.monthLabel,
    shopName: (params.shopName || 'BrewFlow POS').trim().slice(0, 120),
    senderName: (params.senderName || '').trim().slice(0, 120) || undefined,
    metrics: {
      completedOrderCount: metrics.completedOrderCount,
      cancelledOrderCount: metrics.cancelledOrderCount,
      grossSales: metrics.grossSales,
      memberDiscounts: metrics.memberDiscounts,
      voucherDiscounts: metrics.voucherDiscounts,
      taxCollected: metrics.taxCollected,
      netSalesRevenue: metrics.netSalesRevenue,
      posSalesExTax: metrics.posSalesExTax,
      nonSalesOperatingIncome: metrics.nonSalesOperatingIncome,
      capitalInjectionIncome: metrics.capitalInjectionIncome,
      totalOperatingRevenue: metrics.totalOperatingRevenue,
      soldHppCost: metrics.soldHppCost,
      foodCostPercent: metrics.foodCostPercent,
      grossProfit: metrics.grossProfit,
      grossMarginPercent: metrics.grossMarginPercent,
      operationalExpenseNet: metrics.operationalExpenseNet,
      pettyCashExpenseTotal: metrics.pettyCashExpenseTotal,
      pettyCashExpenseCount: metrics.pettyCashExpenseCount,
      pettyCashOpeningBalance: metrics.pettyCashOpeningBalance,
      pettyCashTopUp: metrics.pettyCashTopUp,
      pettyCashShiftOpening: metrics.pettyCashShiftOpening,
      pettyCashRemainingBalance: metrics.pettyCashRemainingBalance,
      pettyCashUsagePercent: metrics.pettyCashUsagePercent,
      employeeAllowanceHppCost: metrics.employeeAllowanceHppCost,
      employeeAllowanceCount: metrics.employeeAllowanceCount,
      totalOperatingExpensesAll: metrics.totalOperatingExpensesAll,
      operatingNetProfit: metrics.operatingNetProfit,
      netProfitMarginPercent: metrics.netProfitMarginPercent,
      totalCashInflow: metrics.totalCashInflow,
      totalCashOutflow: metrics.totalCashOutflow,
      estimatedNetCashFlow: metrics.estimatedNetCashFlow,
      cashRevenue: metrics.cashRevenue,
      qrisRevenue: metrics.qrisRevenue,
      debitRevenue: metrics.debitRevenue,
      totalPurchaseNet: metrics.totalPurchaseNet,
      unpaidExpenseTotal: metrics.unpaidExpenseTotal,
      unpaidExpenseCount: metrics.unpaidExpenseCount,
      totalStockValuation: metrics.totalStockValuation,
      lowStockCount: metrics.lowStockCount,
      totalInventoryItems: metrics.totalInventoryItems,
      opnameSessionCount: metrics.opnameSessionCount,
      opnameDiscrepancyCount: metrics.opnameDiscrepancyCount,
      operationalExpenseBreakdown: metrics.operationalExpenseBreakdown
        .slice(0, MAX_BREAKDOWN_ITEMS)
        .map((item) => ({
          label: item.label,
          total: item.total,
          count: item.count,
        })),
      pettyCashCategoryBreakdown: metrics.pettyCashCategoryBreakdown
        .slice(0, MAX_BREAKDOWN_ITEMS)
        .map((item) => ({
          shortLabel: item.shortLabel,
          total: item.total,
          sharePercent: item.sharePercent,
        })),
    },
  };
}

export async function sendOwnerReportEmail(
  payload: OwnerReportEmailPayload
): Promise<SendOwnerReportEmailResult> {
  if (typeof window === 'undefined') {
    return { sent: false, configured: false, error: 'Pengiriman email hanya dari browser.' };
  }

  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
    };
    const sessionToken = getAppSessionToken();
    if (sessionToken) {
      headers.Authorization = `Bearer ${sessionToken}`;
    } else if (supabase) {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (session?.access_token) {
        headers.Authorization = `Bearer ${session.access_token}`;
      }
    }

    const response = await fetch('/api/send-report-email', {
      method: 'POST',
      credentials: 'same-origin',
      headers,
      body: JSON.stringify(payload),
    });

    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const result = (await response.json()) as Partial<SendOwnerReportEmailResult>;
      return {
        sent: Boolean(result.sent),
        configured: Boolean(result.configured),
        provider: result.provider,
        to: result.to,
        id: result.id ?? null,
        error:
          result.error ||
          (!response.ok
            ? `Server menolak permintaan (HTTP ${response.status}).`
            : undefined),
      };
    }

    return {
      sent: false,
      configured: false,
      error: `Respons server tidak valid (HTTP ${response.status}).`,
    };
  } catch (err) {
    return {
      sent: false,
      configured: false,
      error: err instanceof Error ? err.message : 'Gagal menghubungi server email.',
    };
  }
}
