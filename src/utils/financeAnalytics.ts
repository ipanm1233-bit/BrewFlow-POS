import type {
  EmployeeAllowanceLog,
  ExpenseCategoryId,
  FinanceIncomeCategoryId,
  FinanceIncomeRecord,
  InventoryItem,
  MenuItem,
  OrderRecord,
  PurchaseRecord,
} from '../types';
import { getExpenseCategory, getExpenseCategoryLabel } from './expenseCategories';
import { calculateMenuHpp } from './posCalculations';

export interface FinanceIncomeCategoryDef {
  id: FinanceIncomeCategoryId;
  label: string;
  description: string;
  /** True when capital/equity injection (counted in Cash Inflow, separated from Operating Revenue) */
  isCapitalInjection: boolean;
}

export const FINANCE_INCOME_CATEGORIES: FinanceIncomeCategoryDef[] = [
  {
    id: 'investor',
    label: 'Dana Investor',
    description: 'Suntikan dana investasi, bagi hasil, atau pendanaan ekspansi kedai.',
    isCapitalInjection: true,
  },
  {
    id: 'tambahan_modal',
    label: 'Tambahan Modal Owner',
    description: 'Setoran modal pribadi owner untuk kas operasional atau pembelian aset.',
    isCapitalInjection: true,
  },
  {
    id: 'catering_event',
    label: 'Catering / Event / Pop-up',
    description: 'Pemasukan dari pesanan coffee cart, acara kantor, atau booth event.',
    isCapitalInjection: false,
  },
  {
    id: 'penjualan_biji_merch',
    label: 'Penjualan Biji / Merch B2B',
    description: 'Penjualan roasted beans grosir, botol literan B2B, atau merchandise di luar kasir.',
    isCapitalInjection: false,
  },
  {
    id: 'sewa_tempat_kolaborasi',
    label: 'Sewa Ruang / Kolaborasi',
    description: 'Pemasukan dari sewa ruang meeting, workshop, atau kolaborasi brand.',
    isCapitalInjection: false,
  },
  {
    id: 'pendapatan_lainnya',
    label: 'Pemasukan Lainnya',
    description: 'Cashback marketplace, refund supplier, penjualan barang bekas, dan lainnya.',
    isCapitalInjection: false,
  },
];

const INCOME_CATEGORY_MAP = new Map(FINANCE_INCOME_CATEGORIES.map((c) => [c.id, c]));

export function getFinanceIncomeCategory(id: FinanceIncomeCategoryId): FinanceIncomeCategoryDef {
  return INCOME_CATEGORY_MAP.get(id) ?? FINANCE_INCOME_CATEGORIES[FINANCE_INCOME_CATEGORIES.length - 1];
}

export function getFinanceIncomeCategoryLabel(id: FinanceIncomeCategoryId): string {
  return getFinanceIncomeCategory(id).label;
}

export type FinancePeriodPreset = 'today' | '7d' | 'month' | 'all' | 'custom_month';

export interface FinancePeriodFilter {
  preset: FinancePeriodPreset;
  /** YYYY-MM when preset === 'custom_month' */
  customMonth?: string;
  now?: Date;
}

export function isTimestampInFinancePeriod(iso: string, filter: FinancePeriodFilter): boolean {
  if (filter.preset === 'all') return true;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return false;
  const now = filter.now ?? new Date();

  if (filter.preset === 'today') {
    return (
      date.getFullYear() === now.getFullYear() &&
      date.getMonth() === now.getMonth() &&
      date.getDate() === now.getDate()
    );
  }

  if (filter.preset === '7d') {
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const sevenDaysAgo = new Date(startOfToday.getTime() - 6 * 24 * 60 * 60 * 1000);
    return date.getTime() >= sevenDaysAgo.getTime() && date.getTime() <= now.getTime() + 86_400_000;
  }

  if (filter.preset === 'custom_month' && filter.customMonth) {
    const [yStr, mStr] = filter.customMonth.split('-');
    const y = Number(yStr);
    const m = Number(mStr);
    if (!Number.isFinite(y) || !Number.isFinite(m)) return true;
    return date.getFullYear() === y && date.getMonth() + 1 === m;
  }

  // Default: current calendar month ('month')
  return date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth();
}

export interface UnifiedIncomeRow {
  id: string;
  sourceType: 'pos_auto' | 'manual';
  date: string;
  reference: string;
  categoryLabel: string;
  categoryId: string;
  sourceName: string;
  paymentMethod: string;
  amount: number;
  recordedBy: string;
  notes?: string;
  /** Original manual record id (present when sourceType === 'manual') */
  manualRecordId?: string;
}

export interface ExpenseCategoryBreakdownRow {
  categoryId: ExpenseCategoryId;
  label: string;
  group: 'stock_asset' | 'operational';
  total: number;
  count: number;
}

export interface FinanceDashboardMetrics {
  // Pemasukan (Income)
  posSalesCount: number;
  posSalesGross: number;
  posSalesDiscount: number;
  posSalesTax: number;
  posSalesNetIncome: number; // Cash received from completed POS orders (total_amount)
  manualOperatingIncome: number; // Catering, B2B beans/merch, sewa ruang, lainnya
  manualCapitalIncome: number; // Investor + Tambahan Modal Owner
  manualTotalIncome: number;
  manualIncomeCount: number;
  totalCashInflow: number; // posSalesNetIncome + manualTotalIncome

  // HPP & Laba Kotor Penjualan
  salesHppCost: number;
  grossSalesProfit: number; // (posSalesNetIncome - posSalesTax) - salesHppCost
  grossMarginPercent: number;

  // Pengeluaran (Expenses & Purchases)
  purchaseCount: number;
  rawMaterialPurchases: number;
  packagingPurchases: number;
  assetPurchases: number;
  stockAndAssetPurchases: number; // raw + packaging + asset
  operatingExpenses: number; // gaji, sewa, listrik, promo, perawatan, dll.
  totalPurchaseDiscountSaved: number;
  totalCashOutflow: number; // stockAndAssetPurchases + operatingExpenses
  employeeAllowanceCount: number;
  employeeAllowanceHpp: number;

  // Laba Rugi & Arus Kas
  /** Operating P&L: (Penjualan ex-pajak + Pemasukan Non-Penjualan Operasional) - HPP Terjual - Biaya Operasional - Beban HPP Jatah Karyawan */
  operatingNetProfit: number;
  /** Net Cash Flow: Total Pemasukan (Kasir + Non-Penjualan + Modal/Investor) - Total Pengeluaran */
  netCashFlow: number;

  // Valuasi Aset & Stok Real-Time (Integrated from Inventori)
  totalAssetValue: number;
  assetSkuCount: number;
  totalRawMaterialValue: number;
  rawMaterialSkuCount: number;
  totalPackagingValue: number;
  packagingSkuCount: number;
  totalOperationalStockValue: number;
  operationalSkuCount: number;
  totalInventoryValuation: number; // Aset + Bahan Baku + Kemasan + Operasional
  lowStockSkuCount: number;

  // Breakdowns
  expenseBreakdown: ExpenseCategoryBreakdownRow[];
  incomeByPaymentMethod: Record<string, number>;
}

export function calculateFinanceDashboardMetrics(params: {
  orders: OrderRecord[];
  purchases: PurchaseRecord[];
  financeIncomes: FinanceIncomeRecord[];
  inventory: InventoryItem[];
  menus: MenuItem[];
  employeeAllowances?: EmployeeAllowanceLog[];
  periodFilter?: FinancePeriodFilter;
}): FinanceDashboardMetrics {
  const filter: FinancePeriodFilter = params.periodFilter ?? { preset: 'month' };
  const allowances = params.employeeAllowances ?? [];

  const completedOrders = params.orders.filter(
    (o) => o.status === 'completed' && isTimestampInFinancePeriod(o.created_at, filter)
  );
  const periodPurchases = params.purchases.filter((p) =>
    isTimestampInFinancePeriod(p.purchase_date, filter)
  );
  const periodIncomes = params.financeIncomes.filter((inc) =>
    isTimestampInFinancePeriod(inc.income_date, filter)
  );
  const periodAllowances = allowances.filter((a) =>
    isTimestampInFinancePeriod(a.consumed_at, filter)
  );

  // Build menu HPP lookup map (fallback when order item lacks unit_hpp snapshot)
  const menuHppMap = new Map<string, number>();
  for (const menu of params.menus) {
    menuHppMap.set(
      menu.id,
      calculateMenuHpp(menu.selling_price, menu.recipes, params.inventory).totalHpp
    );
  }

  const completedOrderNumbers = new Set(completedOrders.map((o) => o.order_number));

  let posSalesGross = 0;
  let posSalesDiscount = 0;
  let posSalesTax = 0;
  let posSalesNetIncome = 0;
  let salesHppCost = 0;
  const incomeByPaymentMethod: Record<string, number> = {
    Tunai: 0,
    QRIS: 0,
    'Kartu Debit': 0,
    'Transfer Bank': 0,
  };

  for (const order of completedOrders) {
    posSalesGross += Math.max(0, Number(order.subtotal) || 0);
    posSalesDiscount += Math.max(0, Number(order.discount_amount) || 0);
    posSalesTax += Math.max(0, Number(order.tax_amount) || 0);
    const totalAmt = Math.max(0, Number(order.total_amount) || 0);
    posSalesNetIncome += totalAmt;

    const methodLabel =
      order.payment_method === 'cash'
        ? 'Tunai'
        : order.payment_method === 'qris'
          ? 'QRIS'
          : 'Kartu Debit';
    incomeByPaymentMethod[methodLabel] = (incomeByPaymentMethod[methodLabel] ?? 0) + totalAmt;

    for (const item of order.items) {
      const unitHpp =
        typeof item.unit_hpp === 'number' && Number.isFinite(item.unit_hpp)
          ? item.unit_hpp
          : menuHppMap.get(item.menu_id) ?? 0;
      salesHppCost += unitHpp * (Number(item.quantity) || 0);
    }
  }

  // Prevent double-counting HPP when a POS employee allowance claim is also recorded as an Order
  let posLinkedAllowanceHpp = 0;
  for (const alw of periodAllowances) {
    const notesStr = alw.notes || '';
    const match = notesStr.match(/Order\s+([A-Z0-9-]+)/i);
    if (match && completedOrderNumbers.has(match[1])) {
      posLinkedAllowanceHpp += Math.max(0, Number(alw.total_hpp) || 0);
    }
  }
  salesHppCost = Math.max(0, salesHppCost - posLinkedAllowanceHpp);

  let manualOperatingIncome = 0;
  let manualCapitalIncome = 0;
  for (const inc of periodIncomes) {
    const amt = Math.max(0, Number(inc.amount) || 0);
    const cat = getFinanceIncomeCategory(inc.category);
    if (cat.isCapitalInjection) {
      manualCapitalIncome += amt;
    } else {
      manualOperatingIncome += amt;
    }

    const methodLabel =
      inc.payment_method === 'cash'
        ? 'Tunai'
        : inc.payment_method === 'qris'
          ? 'QRIS'
          : inc.payment_method === 'debit'
            ? 'Kartu Debit'
            : 'Transfer Bank';
    incomeByPaymentMethod[methodLabel] = (incomeByPaymentMethod[methodLabel] ?? 0) + amt;
  }

  const manualTotalIncome = manualOperatingIncome + manualCapitalIncome;
  const totalCashInflow = posSalesNetIncome + manualTotalIncome;

  const salesRevenueExTax = Math.max(0, posSalesNetIncome - posSalesTax);
  const grossSalesProfit = Math.round(salesRevenueExTax - salesHppCost);
  const grossMarginPercent =
    salesRevenueExTax > 0 ? Math.round((grossSalesProfit / salesRevenueExTax) * 1000) / 10 : 0;

  let rawMaterialPurchases = 0;
  let packagingPurchases = 0;
  let assetPurchases = 0;
  let operatingExpenses = 0;
  let totalPurchaseDiscountSaved = 0;
  const breakdownMap = new Map<ExpenseCategoryId, ExpenseCategoryBreakdownRow>();

  for (const p of periodPurchases) {
    const cost = Math.max(0, Number(p.total_cost) || 0);
    const catDef = getExpenseCategory(p.expense_category);
    if (catDef.id === 'pembelian_bahan_baku') {
      rawMaterialPurchases += cost;
    } else if (catDef.id === 'kemasan_perlengkapan') {
      packagingPurchases += cost;
    } else if (catDef.id === 'pembelian_asset') {
      assetPurchases += cost;
    } else if (catDef.group === 'stock_asset') {
      rawMaterialPurchases += cost;
    } else {
      operatingExpenses += cost;
    }

    const itemDisc = Math.max(0, Number(p.total_item_discount) || 0);
    const voucherDisc = Math.max(0, Number(p.marketplace_voucher_discount) || 0);
    totalPurchaseDiscountSaved += itemDisc + voucherDisc;

    const existing = breakdownMap.get(catDef.id);
    if (existing) {
      existing.total += cost;
      existing.count += 1;
    } else {
      breakdownMap.set(catDef.id, {
        categoryId: catDef.id,
        label: getExpenseCategoryLabel(catDef.id),
        group: catDef.group,
        total: cost,
        count: 1,
      });
    }
  }

  const stockAndAssetPurchases = rawMaterialPurchases + packagingPurchases + assetPurchases;
  const totalCashOutflow = stockAndAssetPurchases + operatingExpenses;

  const employeeAllowanceHpp = Math.round(
    periodAllowances.reduce((acc, a) => acc + Math.max(0, Number(a.total_hpp) || 0), 0)
  );

  // Operating Net Profit (Laba/Rugi Operasional):
  // Penjualan ex-pajak + Pemasukan Non-Penjualan Operasional - HPP Terjual - Biaya Operasional - Beban Jatah Karyawan
  const operatingNetProfit = Math.round(
    salesRevenueExTax +
      manualOperatingIncome -
      salesHppCost -
      operatingExpenses -
      employeeAllowanceHpp
  );

  // Net Cash Flow (Arus Kas Bersih): Total Kas Masuk - Total Kas Keluar
  const netCashFlow = Math.round(totalCashInflow - totalCashOutflow);

  // Real-time Inventory & Asset Valuations (always current snapshot from Inventori)
  let totalAssetValue = 0;
  let assetSkuCount = 0;
  let totalRawMaterialValue = 0;
  let rawMaterialSkuCount = 0;
  let totalPackagingValue = 0;
  let packagingSkuCount = 0;
  let totalOperationalStockValue = 0;
  let operationalSkuCount = 0;
  let lowStockSkuCount = 0;

  for (const item of params.inventory) {
    const val =
      Math.max(0, Number(item.current_stock) || 0) *
      Math.max(0, Number(item.last_purchase_price) || 0);
    if (item.category_type !== 'asset' && item.current_stock <= item.min_stock_threshold) {
      lowStockSkuCount += 1;
    }
    switch (item.category_type) {
      case 'asset':
        totalAssetValue += val;
        assetSkuCount += 1;
        break;
      case 'raw_material':
        totalRawMaterialValue += val;
        rawMaterialSkuCount += 1;
        break;
      case 'packaging':
        totalPackagingValue += val;
        packagingSkuCount += 1;
        break;
      case 'operational':
        totalOperationalStockValue += val;
        operationalSkuCount += 1;
        break;
    }
  }

  const totalInventoryValuation = Math.round(
    totalAssetValue + totalRawMaterialValue + totalPackagingValue + totalOperationalStockValue
  );

  const expenseBreakdown = Array.from(breakdownMap.values()).sort((a, b) => b.total - a.total);

  return {
    posSalesCount: completedOrders.length,
    posSalesGross: Math.round(posSalesGross),
    posSalesDiscount: Math.round(posSalesDiscount),
    posSalesTax: Math.round(posSalesTax),
    posSalesNetIncome: Math.round(posSalesNetIncome),
    manualOperatingIncome: Math.round(manualOperatingIncome),
    manualCapitalIncome: Math.round(manualCapitalIncome),
    manualTotalIncome: Math.round(manualTotalIncome),
    manualIncomeCount: periodIncomes.length,
    totalCashInflow: Math.round(totalCashInflow),
    salesHppCost: Math.round(salesHppCost),
    grossSalesProfit,
    grossMarginPercent,
    purchaseCount: periodPurchases.length,
    rawMaterialPurchases: Math.round(rawMaterialPurchases),
    packagingPurchases: Math.round(packagingPurchases),
    assetPurchases: Math.round(assetPurchases),
    stockAndAssetPurchases: Math.round(stockAndAssetPurchases),
    operatingExpenses: Math.round(operatingExpenses),
    totalPurchaseDiscountSaved: Math.round(totalPurchaseDiscountSaved),
    totalCashOutflow: Math.round(totalCashOutflow),
    employeeAllowanceCount: periodAllowances.length,
    employeeAllowanceHpp,
    operatingNetProfit,
    netCashFlow,
    totalAssetValue: Math.round(totalAssetValue),
    assetSkuCount,
    totalRawMaterialValue: Math.round(totalRawMaterialValue),
    rawMaterialSkuCount,
    totalPackagingValue: Math.round(totalPackagingValue),
    packagingSkuCount,
    totalOperationalStockValue: Math.round(totalOperationalStockValue),
    operationalSkuCount,
    totalInventoryValuation,
    lowStockSkuCount,
    expenseBreakdown,
    incomeByPaymentMethod,
  };
}

export function buildUnifiedIncomeLedger(params: {
  orders: OrderRecord[];
  financeIncomes: FinanceIncomeRecord[];
  periodFilter?: FinancePeriodFilter;
}): UnifiedIncomeRow[] {
  const filter = params.periodFilter ?? { preset: 'all' };
  const rows: UnifiedIncomeRow[] = [];

  for (const order of params.orders) {
    if (order.status !== 'completed') continue;
    if (!isTimestampInFinancePeriod(order.created_at, filter)) continue;
    const orderTotal = Math.max(0, Number(order.total_amount) || 0);
    if (orderTotal <= 0) continue;
    const methodLabel =
      order.payment_method === 'cash'
        ? 'Tunai'
        : order.payment_method === 'qris'
          ? 'QRIS'
          : 'Kartu Debit';
    rows.push({
      id: `pos-${order.id}`,
      sourceType: 'pos_auto',
      date: order.created_at,
      reference: order.order_number,
      categoryLabel: 'Penjualan Coffee Shop (Otomatis)',
      categoryId: 'pos_sales',
      sourceName: order.customer_name
        ? `Kasir POS · ${order.customer_name}`
        : `Kasir POS · ${order.table_number || order.order_type}`,
      paymentMethod: methodLabel,
      amount: orderTotal,
      recordedBy: order.cashier_name,
      notes: `${order.items.length} menu terjual${order.voucher_code ? ` · Voucher ${order.voucher_code}` : ''}`,
    });
  }

  for (const inc of params.financeIncomes) {
    if (!isTimestampInFinancePeriod(inc.income_date, filter)) continue;
    const methodLabel =
      inc.payment_method === 'cash'
        ? 'Tunai'
        : inc.payment_method === 'qris'
          ? 'QRIS'
          : inc.payment_method === 'debit'
            ? 'Kartu Debit'
            : 'Transfer Bank';
    rows.push({
      id: `inc-${inc.id}`,
      sourceType: 'manual',
      date: inc.income_date,
      reference: inc.reference_number,
      categoryLabel: getFinanceIncomeCategoryLabel(inc.category),
      categoryId: inc.category,
      sourceName: inc.source_name,
      paymentMethod: methodLabel,
      amount: Math.max(0, Number(inc.amount) || 0),
      recordedBy: inc.recorded_by_name,
      notes: inc.notes,
      manualRecordId: inc.id,
    });
  }

  return rows.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
}
