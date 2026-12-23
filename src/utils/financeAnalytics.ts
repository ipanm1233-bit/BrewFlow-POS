import type {
  EmployeeAllowanceLog,
  ExpenseCategoryId,
  FinanceIncomeCategoryId,
  FinanceIncomeRecord,
  InventoryItem,
  MenuItem,
  OrderRecord,
  PettyCashTransaction,
  PurchaseItemRecord,
  PurchaseRecord,
} from '../types';
import { getExpenseCategory, getExpenseCategoryLabel } from './expenseCategories';
import { resolvePurchasePaymentStatus } from './expenseTempo';
import { resolvePettyCashApprovalStatus } from './pettyCash';
import { resolveOrderItemUnitHpp } from './posCalculations';
import {
  getEffectiveStockQuantity,
  getPurchaseLineNetTotal,
  isMismatchedUnconvertedUnitForInventory,
} from './purchaseUnitConversion';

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

const CANCELLED_STATUS_TOKENS = new Set([
  'cancelled',
  'canceled',
  'void',
  'voided',
  'batal',
  'dibatalkan',
  'refunded',
  'refund',
]);

const CANCELLED_NOTE_PATTERN = /\[DIBATALKAN\b|\bdibatalkan\s+oleh\b/i;

/**
 * Normalizes raw order status (including legacy DB rows where cancellation was only stamped
 * into `notes` as `[DIBATALKAN oleh ...]`, or imported casing/Indonesian labels) into
 * strict `'completed' | 'draft' | 'cancelled'`.
 */
export function normalizeOrderStatus(
  rawStatus?: string | null,
  notes?: string | null
): 'draft' | 'completed' | 'cancelled' {
  const token = String(rawStatus ?? '').trim().toLowerCase();
  if (CANCELLED_STATUS_TOKENS.has(token)) {
    return 'cancelled';
  }
  if (notes && CANCELLED_NOTE_PATTERN.test(notes)) {
    return 'cancelled';
  }
  if (token === 'draft' || token === 'pending') {
    return 'draft';
  }
  return 'completed';
}

export function isOrderCancelled(
  order: Pick<OrderRecord, 'status' | 'notes'>
): boolean {
  return normalizeOrderStatus(order.status, order.notes) === 'cancelled';
}

export function isOrderRevenueEligible(
  order: Pick<OrderRecord, 'status' | 'notes'>
): boolean {
  return normalizeOrderStatus(order.status, order.notes) === 'completed';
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
  operatingExpenses: number; // gaji, sewa, listrik, promo, perawatan, dll. + pengeluaran petty cash
  /** Total pengeluaran petty cash non-ditolak pada periode (semua status konfirmasi). */
  pettyCashExpenseTotal: number;
  pettyCashExpenseCount: number;
  totalPurchaseDiscountSaved: number;
  /** Total pembelian (stok + aset + opex) apa pun status bayarnya — dasar Laba Rugi akrual. */
  totalPurchaseAccrual: number;
  /** Pembelian tempo yang belum dibayar (tidak mengurangi kas). */
  unpaidPurchaseTotal: number;
  /** Kas keluar riil: hanya pembelian yang sudah dibayar. */
  totalCashOutflow: number;
  employeeAllowanceCount: number;
  employeeAllowanceHpp: number;

  // Laba Rugi & Arus Kas
  /** Operating P&L: (Penjualan ex-pajak + Pemasukan Non-Penjualan Operasional) - HPP Terjual - Biaya Operasional - Beban HPP Jatah Karyawan */
  operatingNetProfit: number;
  /** Net Cash Flow: Total Pemasukan (Kasir + Non-Penjualan + Modal/Investor) - Total Pengeluaran */
  netCashFlow: number;

  // Valuasi Aset & Stok (Anchored to Data Keuangan purchases when available, fallback to Inventori)
  valuationSource: 'finance_purchases' | 'inventory_fallback';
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

export interface FinanceGroundedValuationSummary {
  valuationSource: 'finance_purchases' | 'inventory_fallback';
  totalAssetValue: number;
  assetSkuCount: number;
  totalRawMaterialValue: number;
  rawMaterialSkuCount: number;
  totalPackagingValue: number;
  packagingSkuCount: number;
  totalOperationalStockValue: number;
  operationalSkuCount: number;
  totalInventoryValuation: number;
  lowStockSkuCount: number;
}

/**
 * Pure helper: computes a safe Rupiah valuation for a single inventory row without
 * inflating by 1,000x-19,000x when `current_stock` is in ml/gr while `last_purchase_price`
 * still holds a per-container/per-invoice price.
 */
export function computeSafeInventoryItemValuation(
  item: InventoryItem,
  purchases: PurchaseRecord[] = []
): number {
  const lowerName = item.name.trim().toLowerCase();
  const matchedLines: PurchaseItemRecord[] = [];

  for (const purchase of purchases) {
    for (const line of purchase.items) {
      const sameId = Boolean(line.inventory_item_id && line.inventory_item_id === item.id);
      const sameName = Boolean(
        !line.inventory_item_id && line.item_name.trim().toLowerCase() === lowerName
      );
      if (sameId || sameName) {
        matchedLines.push(line);
      }
    }
  }

  if (matchedLines.length > 0) {
    let totalFinanceCost = 0;
    let totalFinanceStockQty = 0;
    let hasMismatchedUnit = false;

    for (const line of matchedLines) {
      totalFinanceCost += getPurchaseLineNetTotal(line);
      totalFinanceStockQty += getEffectiveStockQuantity(line);
      if (isMismatchedUnconvertedUnitForInventory(item.unit, line)) {
        hasMismatchedUnit = true;
      }
    }

    if (item.category_type === 'asset' || hasMismatchedUnit) {
      return Math.round(Math.max(0, totalFinanceCost));
    }

    if (totalFinanceStockQty > 0 && totalFinanceCost > 0) {
      const weightedUnitCost = totalFinanceCost / totalFinanceStockQty;
      const safeStock = Math.max(0, Number(item.current_stock) || 0);
      return Math.round(safeStock * weightedUnitCost);
    }

    return Math.round(Math.max(0, totalFinanceCost));
  }

  return Math.round(
    Math.max(0, Number(item.current_stock) || 0) *
      Math.max(0, Number(item.last_purchase_price) || 0)
  );
}

/**
 * Pure helper: computes Total Aset & Stok grounded directly in actual Data Keuangan
 * (`purchases` cumulative all-time `total_cost` per stock/asset category) whenever
 * Finance contains at least one Aset / Bahan Baku / Kemasan purchase.
 *
 * This guarantees Total Aset & Stok always matches recorded financial spending rather
 * than multiplying `current_stock (ml/gr) × last_purchase_price (Rp/kemasan)`.
 * Falls back cleanly to inventory snapshot valuation only when no Finance stock/asset
 * purchases exist yet.
 */
export function calculateFinanceGroundedValuation(
  purchases: PurchaseRecord[],
  inventory: InventoryItem[]
): FinanceGroundedValuationSummary {
  let lowStockSkuCount = 0;
  for (const item of inventory) {
    if (item.category_type !== 'asset' && item.current_stock <= item.min_stock_threshold) {
      lowStockSkuCount += 1;
    }
  }

  let finAssetVal = 0;
  let finAssetTxCount = 0;
  let finRawVal = 0;
  let finRawTxCount = 0;
  let finPackVal = 0;
  let finPackTxCount = 0;

  for (const p of purchases) {
    const cost = Math.max(0, Number(p.total_cost) || 0);
    const catDef = getExpenseCategory(p.expense_category);
    if (catDef.id === 'pembelian_asset') {
      finAssetVal += cost;
      finAssetTxCount += 1;
    } else if (catDef.id === 'pembelian_bahan_baku') {
      finRawVal += cost;
      finRawTxCount += 1;
    } else if (catDef.id === 'kemasan_perlengkapan') {
      finPackVal += cost;
      finPackTxCount += 1;
    } else if (catDef.group === 'stock_asset') {
      finRawVal += cost;
      finRawTxCount += 1;
    }
  }

  const hasFinanceStockOrAssetPurchases =
    finAssetTxCount + finRawTxCount + finPackTxCount > 0;

  if (hasFinanceStockOrAssetPurchases) {
    const totalAssetValue = Math.round(finAssetVal);
    const totalRawMaterialValue = Math.round(finRawVal);
    const totalPackagingValue = Math.round(finPackVal);
    const totalOperationalStockValue = 0;
    return {
      valuationSource: 'finance_purchases',
      totalAssetValue,
      assetSkuCount: finAssetTxCount,
      totalRawMaterialValue,
      rawMaterialSkuCount: finRawTxCount,
      totalPackagingValue,
      packagingSkuCount: finPackTxCount,
      totalOperationalStockValue,
      operationalSkuCount: 0,
      totalInventoryValuation:
        totalAssetValue + totalRawMaterialValue + totalPackagingValue + totalOperationalStockValue,
      lowStockSkuCount,
    };
  }

  let totalAssetValue = 0;
  let assetSkuCount = 0;
  let totalRawMaterialValue = 0;
  let rawMaterialSkuCount = 0;
  let totalPackagingValue = 0;
  let packagingSkuCount = 0;
  let totalOperationalStockValue = 0;
  let operationalSkuCount = 0;

  for (const item of inventory) {
    const val = computeSafeInventoryItemValuation(item, purchases);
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

  return {
    valuationSource: 'inventory_fallback',
    totalAssetValue: Math.round(totalAssetValue),
    assetSkuCount,
    totalRawMaterialValue: Math.round(totalRawMaterialValue),
    rawMaterialSkuCount,
    totalPackagingValue: Math.round(totalPackagingValue),
    packagingSkuCount,
    totalOperationalStockValue: Math.round(totalOperationalStockValue),
    operationalSkuCount,
    totalInventoryValuation: Math.round(
      totalAssetValue + totalRawMaterialValue + totalPackagingValue + totalOperationalStockValue
    ),
    lowStockSkuCount,
  };
}

/**
 * Referensi petty cash (nomor referensi transaksi) yang dipakai untuk mendeteksi
 * `purchases` hasil konfirmasi petty cash. Pembelian itu TIDAK boleh dihitung dua
 * kali: laporan memakai ringkasan petty cash (sama seperti Laporan Bulanan).
 */
export function buildPettyCashReferenceSet(
  pettyCashTransactions: PettyCashTransaction[]
): Set<string> {
  return new Set(
    pettyCashTransactions
      .map((tx) => (tx.reference_number ?? '').trim().toUpperCase())
      .filter(Boolean)
  );
}

export function isPettyCashLinkedPurchaseRecord(
  purchase: Pick<PurchaseRecord, 'invoice_number'>,
  pettyCashRefSet: Set<string>
): boolean {
  const ref = (purchase.invoice_number ?? '').trim().toUpperCase();
  return Boolean(ref) && pettyCashRefSet.has(ref);
}

export function summarizePettyCashExpensesForPeriod(
  pettyCashTransactions: PettyCashTransaction[],
  filter: FinancePeriodFilter
): { total: number; count: number } {
  let total = 0;
  let count = 0;
  for (const tx of pettyCashTransactions) {
    if (tx.entry_type !== 'expense') continue;
    if (resolvePettyCashApprovalStatus(tx) === 'rejected') continue;
    if (!isTimestampInFinancePeriod(tx.transaction_date, filter)) continue;
    total += Math.max(0, Math.round(Number(tx.amount) || 0));
    count += 1;
  }
  return { total, count };
}

const POS_ALLOWANCE_ORDER_REF_PATTERN = /Order\s+([A-Z0-9-]+)/i;

/**
 * Klaim jatah karyawan yang dibuat lewat POS menyimpan nomor order di `notes`
 * (format `Klaim via POS · Order BF-...`). HPP item yang ditanggung jatah sudah
 * ikut masuk ke HPP order POS, jadi harus dipisahkan agar tidak dihitung dua kali:
 * - HPP order penjualan = HPP item yang benar-benar dibayar pelanggan
 * - Beban jatah karyawan = seluruh HPP klaim jatah
 */
export function summarizePosLinkedAllowanceHpp(
  allowances: EmployeeAllowanceLog[],
  completedOrderNumbers: Iterable<string>
): { totalHpp: number; hppByOrderNumber: Map<string, number> } {
  const orderNumberSet = new Set(
    Array.from(completedOrderNumbers, (num) => String(num).trim().toUpperCase()).filter(Boolean)
  );
  let totalHpp = 0;
  const hppByOrderNumber = new Map<string, number>();

  for (const alw of allowances) {
    const match = (alw.notes || '').match(POS_ALLOWANCE_ORDER_REF_PATTERN);
    if (!match) continue;
    const orderNumber = match[1].trim().toUpperCase();
    if (!orderNumberSet.has(orderNumber)) continue;
    const hpp = Math.max(0, Number(alw.total_hpp) || 0);
    totalHpp += hpp;
    hppByOrderNumber.set(orderNumber, (hppByOrderNumber.get(orderNumber) ?? 0) + hpp);
  }

  return { totalHpp, hppByOrderNumber };
}

export function calculateFinanceDashboardMetrics(params: {
  orders: OrderRecord[];
  purchases: PurchaseRecord[];
  financeIncomes: FinanceIncomeRecord[];
  inventory: InventoryItem[];
  menus: MenuItem[];
  employeeAllowances?: EmployeeAllowanceLog[];
  pettyCashTransactions?: PettyCashTransaction[];
  periodFilter?: FinancePeriodFilter;
}): FinanceDashboardMetrics {
  const filter: FinancePeriodFilter = params.periodFilter ?? { preset: 'month' };
  const allowances = params.employeeAllowances ?? [];
  const pettyCashTransactions = params.pettyCashTransactions ?? [];
  const pettyCashRefSet = buildPettyCashReferenceSet(pettyCashTransactions);
  const pettyCashExpense = summarizePettyCashExpensesForPeriod(pettyCashTransactions, filter);

  const cancelledOrderNumbers = new Set(
    params.orders
      .filter((o) => isOrderCancelled(o))
      .map((o) => o.order_number.trim().toUpperCase())
      .filter(Boolean)
  );

  const completedOrders = params.orders.filter(
    (o) => isOrderRevenueEligible(o) && isTimestampInFinancePeriod(o.created_at, filter)
  );
  // Pembelian hasil konfirmasi petty cash dikecualikan dari rekap purchase dan
  // dihitung lewat ringkasan petty cash (mencegah dobel hitung seperti Laporan Bulanan).
  const periodPurchases = params.purchases.filter(
    (p) =>
      isTimestampInFinancePeriod(p.purchase_date, filter) &&
      !isPettyCashLinkedPurchaseRecord(p, pettyCashRefSet)
  );
  const periodIncomes = params.financeIncomes.filter((inc) => {
    if (!isTimestampInFinancePeriod(inc.income_date, filter)) return false;
    const refKey = (inc.reference_number ?? '').trim().toUpperCase();
    if (refKey && cancelledOrderNumbers.has(refKey)) return false;
    return true;
  });
  const periodAllowances = allowances.filter((a) =>
    isTimestampInFinancePeriod(a.consumed_at, filter)
  );

  // Menu lookup untuk fallback HPP item yang tidak punya snapshot `unit_hpp` valid.
  const menuById = new Map(params.menus.map((menu) => [menu.id, menu]));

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
      const unitHpp = resolveOrderItemUnitHpp(
        item,
        menuById.get(item.menu_id),
        params.inventory
      );
      salesHppCost += unitHpp * (Number(item.quantity) || 0);
    }
  }

  // Prevent double-counting HPP when a POS employee allowance claim is also recorded as an Order
  const posLinkedAllowance = summarizePosLinkedAllowanceHpp(
    periodAllowances,
    completedOrderNumbers
  );
  salesHppCost = Math.max(0, salesHppCost - posLinkedAllowance.totalHpp);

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
  let totalCashOutflowFromPaidPurchases = 0;
  let unpaidPurchaseTotal = 0;
  const breakdownMap = new Map<ExpenseCategoryId, ExpenseCategoryBreakdownRow>();

  for (const p of periodPurchases) {
    const cost = Math.max(0, Number(p.total_cost) || 0);
    if (resolvePurchasePaymentStatus(p) !== 'paid') {
      unpaidPurchaseTotal += cost;
    }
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
  // Pengeluaran petty cash kasir (semua status kecuali ditolak) adalah beban operasional
  // dan kas keluar, sama seperti perlakuan di Laporan Bulanan.
  operatingExpenses += pettyCashExpense.total;
  // Arus kas memakai tanggal pembayaran (`paid_at`), bukan tanggal nota. Dengan begitu:
  // - pembelian tempo yang dibayar bulan berikutnya masuk kas pada bulan pembayaran;
  // - pembelian tempo yang belum dibayar tidak mengurangi kas sama sekali.
  // Data lama tanpa `paid_at` memakai `purchase_date` sebagai fallback.
  for (const p of params.purchases) {
    if (isPettyCashLinkedPurchaseRecord(p, pettyCashRefSet)) continue;
    if (resolvePurchasePaymentStatus(p) !== 'paid') continue;
    if (!isTimestampInFinancePeriod(p.paid_at || p.purchase_date, filter)) continue;
    totalCashOutflowFromPaidPurchases += Math.max(0, Number(p.total_cost) || 0);
  }
  const totalCashOutflow = totalCashOutflowFromPaidPurchases + pettyCashExpense.total;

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

  // Finance-grounded Aset & Stok Valuation (all-time cumulative Data Keuangan)
  const valuation = calculateFinanceGroundedValuation(params.purchases, params.inventory);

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
    pettyCashExpenseTotal: Math.round(pettyCashExpense.total),
    pettyCashExpenseCount: pettyCashExpense.count,
    totalPurchaseDiscountSaved: Math.round(totalPurchaseDiscountSaved),
    totalPurchaseAccrual: Math.round(stockAndAssetPurchases + operatingExpenses),
    unpaidPurchaseTotal: Math.round(unpaidPurchaseTotal),
    totalCashOutflow: Math.round(totalCashOutflow),
    employeeAllowanceCount: periodAllowances.length,
    employeeAllowanceHpp,
    operatingNetProfit,
    netCashFlow,
    valuationSource: valuation.valuationSource,
    totalAssetValue: valuation.totalAssetValue,
    assetSkuCount: valuation.assetSkuCount,
    totalRawMaterialValue: valuation.totalRawMaterialValue,
    rawMaterialSkuCount: valuation.rawMaterialSkuCount,
    totalPackagingValue: valuation.totalPackagingValue,
    packagingSkuCount: valuation.packagingSkuCount,
    totalOperationalStockValue: valuation.totalOperationalStockValue,
    operationalSkuCount: valuation.operationalSkuCount,
    totalInventoryValuation: valuation.totalInventoryValuation,
    lowStockSkuCount: valuation.lowStockSkuCount,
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

  const cancelledOrderNumbers = new Set(
    params.orders
      .filter((o) => isOrderCancelled(o))
      .map((o) => o.order_number.trim().toUpperCase())
      .filter(Boolean)
  );

  for (const order of params.orders) {
    if (!isOrderRevenueEligible(order)) continue;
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
    const refKey = (inc.reference_number ?? '').trim().toUpperCase();
    if (refKey && cancelledOrderNumbers.has(refKey)) continue;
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
