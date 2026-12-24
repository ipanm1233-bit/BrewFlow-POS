import assert from 'node:assert/strict';
import test from 'node:test';
import type { MonthlyOwnerReportMetrics } from '../utils/excelExport';
import { buildOwnerReportEmailPayload } from './ownerReportEmailService';

function buildMetrics(overrides: Partial<MonthlyOwnerReportMetrics> = {}): MonthlyOwnerReportMetrics {
  return {
    yearMonth: '2026-11',
    monthLabel: 'November 2026',
    completedOrderCount: 10,
    cancelledOrderCount: 1,
    grossSales: 1000000,
    memberDiscounts: 0,
    voucherDiscounts: 0,
    taxCollected: 0,
    netSalesRevenue: 1000000,
    posSalesExTax: 1000000,
    nonSalesOperatingIncome: 0,
    capitalInjectionIncome: 0,
    nonSalesIncomeCount: 0,
    totalOperatingRevenue: 1000000,
    totalCashInflow: 1000000,
    soldHppCost: 300000,
    foodCostPercent: 30,
    grossProfit: 700000,
    grossMarginPercent: 70,
    cashRevenue: 1000000,
    qrisRevenue: 0,
    debitRevenue: 0,
    purchaseCount: 0,
    totalPurchaseNet: 0,
    rawMaterialPurchaseNet: 0,
    packagingPurchaseNet: 0,
    assetPurchaseNet: 0,
    stockPurchaseNet: 0,
    operationalExpenseNet: 100000,
    operationalExpenseBreakdown: [],
    stockExpenseBreakdown: [],
    fundingSourceBreakdown: [],
    unpaidExpenseTotal: 0,
    unpaidExpenseCount: 0,
    totalMarketplaceDiscounts: 0,
    totalShippingAndFees: 0,
    pettyCashOpeningBalance: 0,
    pettyCashTopUp: 0,
    pettyCashShiftOpening: 0,
    pettyCashExpenseTotal: 50000,
    pettyCashExpenseCount: 2,
    pettyCashRemainingBalance: 0,
    pettyCashUsagePercent: 0,
    pettyCashWeeklyBreakdown: [],
    pettyCashCategoryBreakdown: [],
    employeeAllowanceCount: 0,
    employeeAllowanceHppCost: 0,
    totalOperatingExpensesAll: 150000,
    operatingNetProfit: 550000,
    netProfitMarginPercent: 55,
    totalCashOutflow: 150000,
    estimatedNetCashFlow: 850000,
    totalInventoryItems: 10,
    lowStockCount: 1,
    totalStockValuation: 500000,
    opnameSessionCount: 1,
    opnameDiscrepancyCount: 0,
    opnameVarianceValue: 0,
    ...overrides,
  };
}

test('buildOwnerReportEmailPayload maps metrics and caps breakdown lists', () => {
  const metrics = buildMetrics({
    operationalExpenseBreakdown: Array.from({ length: 15 }, (_, i) => ({
      categoryId: 'biaya_lain_lain',
      label: `Operasional ${i + 1}`,
      group: 'operational',
      total: 1000 * (i + 1),
      count: 1,
      sharePercent: 10,
    })),
    pettyCashCategoryBreakdown: Array.from({ length: 15 }, (_, i) => ({
      categoryId: 'lainnya',
      label: `Petty ${i + 1}`,
      shortLabel: `P${i + 1}`,
      total: 1000,
      count: 1,
      sharePercent: 5,
    })),
  });

  const payload = buildOwnerReportEmailPayload({
    metrics,
    shopName: '  BrewFlow Test  ',
    senderName: '  Owner Satu  ',
  });

  assert.equal(payload.yearMonth, '2026-11');
  assert.equal(payload.monthLabel, 'November 2026');
  assert.equal(payload.shopName, 'BrewFlow Test');
  assert.equal(payload.senderName, 'Owner Satu');
  assert.equal(payload.metrics.totalOperatingRevenue, 1000000);
  assert.equal(payload.metrics.operatingNetProfit, 550000);
  assert.equal(payload.metrics.operationalExpenseBreakdown.length, 12);
  assert.equal(payload.metrics.pettyCashCategoryBreakdown.length, 12);
  assert.deepEqual(payload.metrics.operationalExpenseBreakdown[0], {
    label: 'Operasional 1',
    total: 1000,
    count: 1,
  });
  assert.deepEqual(payload.metrics.pettyCashCategoryBreakdown[0], {
    shortLabel: 'P1',
    total: 1000,
    sharePercent: 5,
  });
});
