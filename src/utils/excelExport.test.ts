import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeSpreadsheetText } from './ooxmlWriter';
import {
  buildInventoryExcelData,
  buildMenuHppExcelData,
  buildMonthlyOwnerReportData,
  buildOrdersExcelData,
  buildPurchasingExcelData,
  buildStockOpnameExcelData,
  createCsvContent,
  createExcelWorkbook,
  getCsvFileName,
  isIsoDateInRange,
  resolvePeriodDateRange,
} from './excelExport';
import { calculateFinanceDashboardMetrics } from './financeAnalytics';
import {
  TEST_CATEGORIES as INITIAL_CATEGORIES,
  TEST_INVENTORY as INITIAL_INVENTORY,
  TEST_MENUS as INITIAL_MENUS,
  TEST_OPNAME_LOGS as INITIAL_OPNAME_LOGS,
  TEST_ORDERS as INITIAL_ORDERS,
  TEST_PURCHASES as INITIAL_PURCHASES,
} from '../testFixtures/sampleData';

test('resolvePeriodDateRange computes accurate today, 7-day, month, and last-month bounds', () => {
  const ref = new Date(2026, 10, 26, 15, 30, 0); // 2026-11-26 local

  const today = resolvePeriodDateRange('today', ref);
  assert.equal(today.startDate, '2026-11-26');
  assert.equal(today.endDate, '2026-11-26');

  const last7 = resolvePeriodDateRange('last_7_days', ref);
  assert.equal(last7.startDate, '2026-11-20');
  assert.equal(last7.endDate, '2026-11-26');

  const thisMonth = resolvePeriodDateRange('this_month', ref);
  assert.equal(thisMonth.startDate, '2026-11-01');
  assert.equal(thisMonth.endDate, '2026-11-26');

  const lastMonth = resolvePeriodDateRange('last_month', ref);
  assert.equal(lastMonth.startDate, '2026-10-01');
  assert.equal(lastMonth.endDate, '2026-10-31');

  const all = resolvePeriodDateRange('all', ref);
  assert.equal(all.startDate, '');
  assert.equal(all.endDate, '');
});

test('isIsoDateInRange enforces inclusive start/end boundaries', () => {
  assert.equal(isIsoDateInRange('2026-11-15', '2026-11-01', '2026-11-30'), true);
  assert.equal(isIsoDateInRange('2026-11-01', '2026-11-01', '2026-11-30'), true);
  assert.equal(isIsoDateInRange('2026-11-30', '2026-11-01', '2026-11-30'), true);
  assert.equal(isIsoDateInRange('2026-10-31', '2026-11-01', '2026-11-30'), false);
  assert.equal(isIsoDateInRange('2026-12-01', '2026-11-01', '2026-11-30'), false);
  assert.equal(isIsoDateInRange('2026-12-01', '', ''), true);
});

test('buildOrdersExcelData filters orders by date period and generates valid .xlsx and .csv', () => {
  const allData = buildOrdersExcelData({
    orders: INITIAL_ORDERS,
    startDate: '',
    endDate: '',
    shopName: 'BrewFlow Coffee',
  });
  assert.equal(allData.recordCount, INITIAL_ORDERS.length);
  assert.equal(allData.sheets.length, 3);
  assert.match(allData.fileName, /^BrewFlow_Coffee_Pesanan_Semua_Periode\.xlsx$/);
  assert.equal(getCsvFileName(allData.fileName), 'BrewFlow_Coffee_Pesanan_Semua_Periode.csv');

  // Filter out all records using a distant past range
  const emptyPeriod = buildOrdersExcelData({
    orders: INITIAL_ORDERS,
    startDate: '2020-01-01',
    endDate: '2020-01-31',
    shopName: 'BrewFlow Coffee',
  });
  assert.equal(emptyPeriod.recordCount, 0);

  // Verify real XLSX binary output starts with PK zip signature & contains EOCD
  const bytes = createExcelWorkbook(allData);
  assert.ok(bytes.byteLength > 500);
  assert.equal(bytes[0], 0x50); // 'P'
  assert.equal(bytes[1], 0x4b); // 'K'
  const textView = new TextDecoder().decode(bytes);
  assert.ok(textView.includes('xl/workbook.xml'));
  assert.ok(textView.includes('xl/worksheets/sheet1.xml'));
  assert.equal(sanitizeSpreadsheetText('=CMD|calc'), "'=CMD|calc");
  assert.equal(sanitizeSpreadsheetText('Normal Kopi'), 'Normal Kopi');

  // Verify UTF-8 BOM CSV output and formula neutralization
  const csv = createCsvContent({
    fileName: 'Test.xlsx',
    recordCount: 1,
    summaryText: '1',
    sheets: [
      {
        name: 'Sheet1',
        rows: [{ Item: '=HYPERLINK("evil")', Harga: 25000, Catatan: 'Kopi, Susu' }],
      },
    ],
  });
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes("'=HYPERLINK(\"\"evil\"\")"));
  assert.ok(csv.includes('"Kopi, Susu"'));
});

test('buildMenuHppExcelData enforces Owner RBAC by stripping HPP & BOM sheets when includeHpp is false', () => {
  const ownerExport = buildMenuHppExcelData({
    menus: INITIAL_MENUS,
    categories: INITIAL_CATEGORIES,
    inventory: INITIAL_INVENTORY,
    orders: INITIAL_ORDERS,
    startDate: '',
    endDate: '',
    includeHpp: true,
    shopName: 'BrewFlow',
  });
  assert.equal(ownerExport.sheets.length, 3);
  assert.equal(ownerExport.sheets[2].name, 'Resep BOM');
  assert.ok('HPP / Porsi (Rp)' in ownerExport.sheets[1].rows[0]);

  const managerExport = buildMenuHppExcelData({
    menus: INITIAL_MENUS,
    categories: INITIAL_CATEGORIES,
    inventory: INITIAL_INVENTORY,
    orders: INITIAL_ORDERS,
    startDate: '',
    endDate: '',
    includeHpp: false,
    shopName: 'BrewFlow',
  });
  assert.equal(managerExport.sheets.length, 2);
  assert.equal('HPP / Porsi (Rp)' in managerExport.sheets[1].rows[0], false);
});

test('buildInventoryExcelData, buildPurchasingExcelData, and buildStockOpnameExcelData return structured multi-sheet reports', () => {
  const invData = buildInventoryExcelData({
    inventory: INITIAL_INVENTORY,
    purchases: INITIAL_PURCHASES,
    opnameLogs: INITIAL_OPNAME_LOGS,
    startDate: '',
    endDate: '',
  });
  assert.equal(invData.sheets.length, 3);
  assert.equal(invData.recordCount, INITIAL_INVENTORY.length);

  const poData = buildPurchasingExcelData({
    purchases: INITIAL_PURCHASES,
    startDate: '',
    endDate: '',
  });
  assert.equal(poData.sheets.length, 3);
  assert.equal(poData.recordCount, INITIAL_PURCHASES.length);

  const opnameData = buildStockOpnameExcelData({
    opnameLogs: INITIAL_OPNAME_LOGS,
    startDate: '',
    endDate: '',
  });
  assert.equal(opnameData.sheets.length, 3);
  assert.equal(opnameData.recordCount, INITIAL_OPNAME_LOGS.length);
});

test('buildMonthlyOwnerReportData produces 7-sheet monthly financial + petty cash + P&L + stock report', () => {
  const now = new Date();
  const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const report = buildMonthlyOwnerReportData({
    yearMonth: ym,
    orders: INITIAL_ORDERS,
    menus: INITIAL_MENUS,
    inventory: INITIAL_INVENTORY,
    purchases: INITIAL_PURCHASES,
    financeIncomes: [
      {
        id: 'inc-test-1',
        category: 'catering_event',
        source_name: 'Coffee Cart Kantor',
        reference_number: 'INC-TEST-01',
        amount: 250_000,
        payment_method: 'transfer',
        recorded_by_name: 'Owner BrewFlow',
        income_date: now.toISOString(),
      },
    ],
    pettyCashTransactions: [
      {
        id: 'pc-test-1',
        reference_number: 'PC-TEST-001',
        entry_type: 'expense',
        category: 'es_batu_air',
        title: 'Es Batu Kristal',
        amount: 60_000,
        transaction_date: now.toISOString(),
        recorded_by_id: 'cashier-1',
        recorded_by_name: 'Kasir Shift Pagi',
        recorded_by_role: 'cashier',
      },
    ],
    pettyCashWeeklyBudgets: [],
    opnameLogs: INITIAL_OPNAME_LOGS,
    employeeAllowances: [
      {
        id: 'al-test',
        employee_id: 'emp-1',
        employee_name: 'Dimas Pratama',
        menu_id: INITIAL_MENUS[0].id,
        menu_name: INITIAL_MENUS[0].name,
        category_kind: 'drink',
        quantity: 1,
        unit_hpp: 7500,
        total_hpp: 7500,
        selling_price_value: 28000,
        recorded_by_name: 'Owner BrewFlow',
        consumed_at: now.toISOString(),
      },
    ],
    shopName: 'BrewFlow Coffee',
  });

  assert.equal(report.payload.sheets.length, 7);
  assert.equal(report.payload.sheets[0].name, 'Ringkasan & Laba Rugi');
  assert.equal(report.payload.sheets[1].name, 'Pengeluaran Operasional');
  assert.equal(report.payload.sheets[2].name, 'Petty Cash Bulanan');
  assert.equal(report.metrics.employeeAllowanceCount, 1);
  assert.equal(report.metrics.employeeAllowanceHppCost, 7500);
  assert.equal(report.metrics.nonSalesOperatingIncome, 250_000);
  assert.equal(report.metrics.pettyCashExpenseTotal, 60_000);
  assert.equal(report.metrics.pettyCashExpenseCount, 1);
  assert.equal(
    report.metrics.totalOperatingExpensesAll,
    report.metrics.operationalExpenseNet + 60_000 + 7500
  );
  assert.equal(
    report.metrics.operatingNetProfit,
    Math.round(
      report.metrics.totalOperatingRevenue -
        report.metrics.soldHppCost -
        report.metrics.totalOperatingExpensesAll
    )
  );
  assert.equal(report.metrics.totalInventoryItems, INITIAL_INVENTORY.length);
  assert.ok(report.metrics.totalStockValuation > 0);
  assert.match(report.payload.fileName, /Laporan_Bulanan_/);
});

test('laporan bulanan tidak menghitung petty cash dua kali dan tidak memasukkan tempo belum lunas ke kas keluar', () => {
  const now = new Date();
  const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const iso = now.toISOString();

  const report = buildMonthlyOwnerReportData({
    yearMonth: ym,
    orders: [],
    menus: INITIAL_MENUS,
    inventory: INITIAL_INVENTORY,
    purchases: [
      {
        // Purchase otomatis dari konfirmasi petty cash: nomor nota = reference_number petty cash.
        id: 'po-from-petty',
        expense_category: 'gas_kebersihan',
        supplier_name: 'Petty Cash Operasional',
        invoice_number: 'PC-TEST-002',
        total_cost: 40_000,
        payment_method: 'cash',
        payment_term: 'cash_immediate',
        payment_status: 'paid',
        purchased_by_name: 'Kasir',
        purchase_date: iso,
        items: [],
      },
      {
        // Tempo yang belum dibayar: masuk beban, tetapi bukan kas keluar.
        id: 'po-tempo-unpaid',
        expense_category: 'pembelian_bahan_baku',
        supplier_name: 'Supplier Tempo',
        invoice_number: 'INV-TEMPO-02',
        total_cost: 100_000,
        payment_method: 'transfer',
        payment_term: 'tempo',
        payment_status: 'unpaid',
        due_date: iso.slice(0, 10),
        purchased_by_name: 'Owner',
        purchase_date: iso,
        items: [],
      },
      {
        // Nota bulan lalu yang baru dibayar bulan ini: kas keluar bulan ini.
        id: 'po-tempo-settled',
        expense_category: 'pembelian_bahan_baku',
        supplier_name: 'Supplier Tempo',
        invoice_number: 'INV-TEMPO-03',
        total_cost: 60_000,
        payment_method: 'transfer',
        payment_term: 'tempo',
        payment_status: 'paid',
        paid_at: iso,
        purchased_by_name: 'Owner',
        purchase_date: new Date(now.getFullYear(), now.getMonth() - 1, 15, 10, 0, 0).toISOString(),
        items: [],
      },
    ],
    pettyCashTransactions: [
      {
        id: 'pc-test-2',
        reference_number: 'PC-TEST-002',
        entry_type: 'expense',
        category: 'kebersihan_operasional',
        title: 'Sapu & Pel',
        amount: 40_000,
        transaction_date: iso,
        recorded_by_id: 'cashier-1',
        recorded_by_name: 'Kasir Shift Pagi',
        recorded_by_role: 'cashier',
      },
    ],
    pettyCashWeeklyBudgets: [],
    opnameLogs: [],
    employeeAllowances: [],
    shopName: 'BrewFlow Coffee',
  });

  // Pembelian petty cash dikeluarkan dari rekap purchase (dihitung lewat ringkasan petty cash).
  assert.equal(report.metrics.totalPurchaseNet, 100_000);
  assert.equal(report.metrics.pettyCashExpenseTotal, 40_000);
  // Tidak dobel: hanya 40.000 petty cash (purchase 40.000 tidak ikut dijumlah lagi).
  assert.equal(report.metrics.totalOperatingExpensesAll, 40_000);
  assert.equal(report.metrics.unpaidExpenseTotal, 100_000);
  // Kas keluar = purchase lunas yang dibayar bulan ini (60.000) + petty cash (40.000).
  // Tempo belum lunas (100.000) tidak dihitung.
  assert.equal(report.metrics.totalCashOutflow, 100_000);
});

test('laporan bulanan dan Dashboard Keuangan menghasilkan HPP, laba, dan kas yang sama (termasuk jatah POS & petty cash)', () => {
  const iso = new Date(2026, 10, 15, 10, 0, 0).toISOString();
  const orderNumber = 'BF-261115-001';
  const order = {
    ...INITIAL_ORDERS[0],
    id: 'ord-consistency-1',
    order_number: orderNumber,
    customer_name: 'Walk-in Guest',
    cashier_name: 'Dimas',
    subtotal: 56000,
    discount_amount: 28000, // 1 porsi ditanggung jatah karyawan
    voucher_code: null,
    voucher_discount_amount: 0,
    tax_amount: 2800,
    total_amount: 30800,
    payment_method: 'cash' as const,
    status: 'completed' as const,
    notes: '[Jatah Karyawan · Dimas]',
    items: [
      {
        id: 'oi-consistency-1',
        menu_id: INITIAL_MENUS[0].id,
        menu_name: INITIAL_MENUS[0].name,
        quantity: 2,
        unit_price: 28000,
        unit_hpp: 5000,
        subtotal: 56000,
      },
    ],
    created_at: iso,
  };
  const purchases = [
    {
      id: 'po-consistency-paid',
      expense_category: 'pembelian_bahan_baku' as const,
      supplier_name: 'Roastery',
      invoice_number: 'INV-CONS-01',
      total_cost: 480000,
      payment_method: 'transfer' as const,
      payment_term: 'cash_immediate' as const,
      payment_status: 'paid' as const,
      paid_at: iso,
      purchased_by_name: 'Owner',
      purchase_date: iso,
      items: [],
    },
    {
      id: 'po-consistency-unpaid',
      expense_category: 'pembelian_bahan_baku' as const,
      supplier_name: 'Roastery Tempo',
      invoice_number: 'INV-CONS-02',
      total_cost: 100000,
      payment_method: 'transfer' as const,
      payment_term: 'tempo' as const,
      payment_status: 'unpaid' as const,
      due_date: '2026-11-20',
      purchased_by_name: 'Owner',
      purchase_date: iso,
      items: [],
    },
    {
      // Pembelian otomatis hasil konfirmasi petty cash (tidak boleh dihitung dua kali).
      id: 'po-consistency-petty',
      expense_category: 'gas_kebersihan' as const,
      supplier_name: 'Petty Cash Operasional',
      invoice_number: 'PC-261115-001',
      total_cost: 40000,
      payment_method: 'cash' as const,
      payment_term: 'cash_immediate' as const,
      payment_status: 'paid' as const,
      paid_at: iso,
      purchased_by_name: 'Kasir',
      purchase_date: iso,
      items: [],
    },
  ];
  const financeIncomes = [
    {
      id: 'inc-consistency-1',
      category: 'catering_event' as const,
      source_name: 'Kantor',
      reference_number: 'INC-CONS-01',
      amount: 300000,
      payment_method: 'transfer' as const,
      recorded_by_name: 'Owner',
      income_date: iso,
    },
  ];
  const pettyCashTransactions = [
    {
      id: 'pc-consistency-1',
      reference_number: 'PC-261115-001',
      entry_type: 'expense' as const,
      category: 'kebersihan_operasional' as const,
      title: 'Sapu',
      amount: 40000,
      transaction_date: iso,
      recorded_by_id: 'cashier-1',
      recorded_by_name: 'Kasir',
      recorded_by_role: 'cashier' as const,
    },
  ];
  const employeeAllowances = [
    {
      id: 'alw-consistency-1',
      employee_id: 'emp-1',
      employee_name: 'Dimas',
      menu_id: INITIAL_MENUS[0].id,
      menu_name: INITIAL_MENUS[0].name,
      category_kind: 'drink' as const,
      quantity: 1,
      unit_hpp: 5000,
      total_hpp: 5000,
      selling_price_value: 28000,
      notes: `Klaim via POS · Order ${orderNumber}`,
      recorded_by_name: 'Owner',
      consumed_at: iso,
    },
  ];

  const report = buildMonthlyOwnerReportData({
    yearMonth: '2026-11',
    orders: [order],
    menus: INITIAL_MENUS,
    inventory: INITIAL_INVENTORY,
    purchases,
    financeIncomes,
    pettyCashTransactions,
    pettyCashWeeklyBudgets: [],
    opnameLogs: [],
    employeeAllowances,
  });
  const finance = calculateFinanceDashboardMetrics({
    orders: [order],
    purchases,
    financeIncomes,
    inventory: INITIAL_INVENTORY,
    menus: INITIAL_MENUS,
    employeeAllowances,
    pettyCashTransactions,
    periodFilter: { preset: 'custom_month', customMonth: '2026-11' },
  });

  assert.equal(report.metrics.soldHppCost, finance.salesHppCost);
  assert.equal(report.metrics.grossProfit, finance.grossSalesProfit);
  assert.equal(
    report.metrics.totalOperatingExpensesAll,
    finance.operatingExpenses + finance.employeeAllowanceHpp
  );
  assert.equal(report.metrics.operatingNetProfit, finance.operatingNetProfit);
  assert.equal(report.metrics.totalCashInflow, finance.totalCashInflow);
  assert.equal(report.metrics.totalCashOutflow, finance.totalCashOutflow);

  // Angka spesifik: penjualan ex-pajak 28.000, HPP penjualan 5.000, jatah 5.000, petty 40.000, income 300.000.
  assert.equal(report.metrics.soldHppCost, 5000);
  assert.equal(report.metrics.grossProfit, 23000);
  assert.equal(report.metrics.totalOperatingExpensesAll, 45000);
  assert.equal(report.metrics.operatingNetProfit, 28000 + 300000 - 5000 - 45000);
  // Kas keluar = pembelian lunas 480.000 + petty 40.000; tempo belum lunas tidak dihitung.
  assert.equal(report.metrics.totalCashOutflow, 520000);
});
