import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildReportEmailContent,
  formatReportPercent,
  formatReportRupiah,
  parseOwnerReportEmailPayload,
} from './send-report-email';

test('parseOwnerReportEmailPayload rejects invalid period and sanitizes payload', () => {
  assert.equal(parseOwnerReportEmailPayload(null), null);
  assert.equal(parseOwnerReportEmailPayload({}), null);
  assert.equal(parseOwnerReportEmailPayload({ yearMonth: '2026-13' }), null);
  assert.equal(parseOwnerReportEmailPayload({ yearMonth: '2026-1' }), null);

  const parsed = parseOwnerReportEmailPayload({
    yearMonth: '2026-11',
    shopName: '  BrewFlow <Script>  ',
    metrics: {
      totalOperatingRevenue: '12500000',
      operatingNetProfit: 3456789.4,
      netProfitMarginPercent: 27.654,
      grossSales: Infinity,
      completedOrderCount: -5,
      operationalExpenseBreakdown: Array.from({ length: 20 }, (_, i) => ({
        label: `Kategori ${i + 1}`,
        total: 1000 * (i + 1),
        count: 1,
      })),
      pettyCashCategoryBreakdown: [{ shortLabel: 'Bahan', total: 50000, sharePercent: 12.34 }],
    },
  });

  assert.ok(parsed);
  assert.equal(parsed?.yearMonth, '2026-11');
  assert.equal(parsed?.monthLabel, 'November 2026');
  assert.equal(parsed?.shopName, 'BrewFlow <Script>');
  assert.equal(parsed?.totalOperatingRevenue, 12500000);
  assert.equal(parsed?.operatingNetProfit, 3456789);
  assert.equal(parsed?.netProfitMarginPercent, 27.7);
  assert.equal(parsed?.grossSales, 0);
  assert.equal(parsed?.completedOrderCount, 0);
  assert.equal(parsed?.operationalExpenseBreakdown.length, 12);
  assert.deepEqual(parsed?.pettyCashCategoryBreakdown, [
    { label: 'Bahan', total: 50000, sharePercent: 12.3 },
  ]);
});

test('buildReportEmailContent formats analysis, rupiah, and escapes HTML', () => {
  assert.equal(formatReportRupiah(12500000), 'Rp 12.500.000');
  assert.equal(formatReportRupiah(-250000), '-Rp 250.000');
  assert.equal(formatReportPercent(27.65), '27,7%');

  const parsed = parseOwnerReportEmailPayload({
    yearMonth: '2026-11',
    shopName: 'Kopi <Owner> & Co',
    senderName: 'Owner <Admin>',
    metrics: {
      completedOrderCount: 120,
      cancelledOrderCount: 2,
      grossSales: 20000000,
      memberDiscounts: 500000,
      voucherDiscounts: 250000,
      taxCollected: 1000000,
      posSalesExTax: 18250000,
      nonSalesOperatingIncome: 1000000,
      totalOperatingRevenue: 19250000,
      soldHppCost: 6000000,
      foodCostPercent: 32.9,
      grossProfit: 12250000,
      grossMarginPercent: 67.1,
      operationalExpenseNet: 3000000,
      pettyCashExpenseTotal: 750000,
      pettyCashExpenseCount: 5,
      employeeAllowanceHppCost: 200000,
      totalOperatingExpensesAll: 3950000,
      operatingNetProfit: 8300000,
      netProfitMarginPercent: 43.1,
      totalCashInflow: 20250000,
      totalCashOutflow: 6750000,
      estimatedNetCashFlow: 13500000,
      cashRevenue: 5000000,
      qrisRevenue: 12000000,
      debitRevenue: 1250000,
      totalStockValuation: 8000000,
      lowStockCount: 3,
      totalInventoryItems: 40,
      opnameSessionCount: 4,
      opnameDiscrepancyCount: 1,
      operationalExpenseBreakdown: [{ label: 'Listrik & Air', total: 450000, count: 2 }],
    },
  });

  assert.ok(parsed);
  const content = buildReportEmailContent(parsed!, {
    generatedAt: new Date('2026-12-01T02:00:00.000Z'),
  });

  assert.match(content.subject, /Kopi <Owner> & Co/);
  assert.match(content.subject, /November 2026/);
  assert.match(content.subject, /2026-11/);
  assert.match(content.text, /Total Pendapatan Operasional: Rp 19\.250\.000/);
  assert.match(content.text, /Laba Bersih Store: Rp 8\.300\.000 \(margin 43,1%\)/);
  assert.match(content.text, /Listrik & Air Rp 450\.000 \(2x\)/);
  assert.match(content.html, /Rp 8\.300\.000/);
  assert.match(content.html, /Listrik &amp; Air/);
  assert.ok(!content.html.includes('<Owner>'));
  assert.ok(!content.html.includes('<Script>'));
  assert.ok(content.html.includes('&lt;Owner&gt;'));
});
