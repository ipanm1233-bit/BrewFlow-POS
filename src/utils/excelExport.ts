import { buildXlsxBytes, sanitizeSpreadsheetText } from './ooxmlWriter';
import type {
  Category,
  EmployeeAllowanceLog,
  ExpenseCategoryId,
  ExpenseFundingSource,
  FinanceIncomeRecord,
  InventoryItem,
  MenuItem,
  OrderRecord,
  OrderStatus,
  PettyCashTransaction,
  PurchaseRecord,
  StockOpnameLog,
} from '../types';
import {
  getDefaultExpenseCategoryForInventory,
  getExpenseCategory,
  getExpenseCategoryLabel,
  isInventoryLinkedExpenseCategory,
} from './expenseCategories';
import {
  calculateFundingSourceSummary,
  calculateTempoPayablesSummary,
  getFundingSourceLabel,
  getPayeeTypeLabel,
  getPaymentStatusLabel,
  getPaymentTermLabel,
  resolvePurchasePayeeType,
  resolvePurchasePaymentSource,
  resolvePurchasePaymentStatus,
  resolvePurchasePaymentTerm,
} from './expenseTempo';
import { summarizeMonthlyEmployeeAllowances } from './employeeAllowance';
import {
  buildPettyCashReferenceSet,
  calculateFinanceDashboardMetrics,
  calculateFinanceGroundedValuation,
  computeSafeInventoryItemValuation,
  getFinanceIncomeCategory,
  getFinanceIncomeCategoryLabel,
  isOrderCancelled,
  isOrderRevenueEligible,
  isPettyCashLinkedPurchaseRecord,
  normalizeOrderStatus,
  summarizePosLinkedAllowanceHpp,
} from './financeAnalytics';
import {
  calculateMonthlyPettyCashSummary,
  getPettyCashCategoryLabel,
  isShiftOpeningPettyCashTransaction,
  type MonthlyPettyCashWeekSlice,
  type PettyCashCategorySummary,
} from './pettyCash';
import { calculateMenuHpp, resolveOrderItemUnitHpp } from './posCalculations';

export type ExportPeriodPreset =
  | 'today'
  | 'last_7_days'
  | 'last_30_days'
  | 'this_month'
  | 'last_month'
  | 'all'
  | 'custom';

export interface ExportPeriodOption {
  id: Exclude<ExportPeriodPreset, 'custom'>;
  label: string;
}

export const EXPORT_PERIOD_OPTIONS: ExportPeriodOption[] = [
  { id: 'today', label: 'Hari Ini' },
  { id: 'last_7_days', label: '7 Hari Terakhir' },
  { id: 'last_30_days', label: '30 Hari Terakhir' },
  { id: 'this_month', label: 'Bulan Ini' },
  { id: 'last_month', label: 'Bulan Lalu' },
  { id: 'all', label: 'Semua Periode' },
];

export interface ExcelSheetDefinition {
  name: string;
  rows: Array<Record<string, string | number>>;
}

export interface ExcelExportPayload {
  fileName: string;
  sheets: ExcelSheetDefinition[];
  recordCount: number;
  summaryText: string;
}

export function formatLocalYmd(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function resolvePeriodDateRange(
  preset: Exclude<ExportPeriodPreset, 'custom'>,
  now: Date = new Date()
): { startDate: string; endDate: string; label: string } {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const todayKey = formatLocalYmd(today);

  switch (preset) {
    case 'today':
      return { startDate: todayKey, endDate: todayKey, label: 'Hari Ini' };
    case 'last_7_days': {
      const start = new Date(today);
      start.setDate(start.getDate() - 6);
      return { startDate: formatLocalYmd(start), endDate: todayKey, label: '7 Hari Terakhir' };
    }
    case 'last_30_days': {
      const start = new Date(today);
      start.setDate(start.getDate() - 29);
      return { startDate: formatLocalYmd(start), endDate: todayKey, label: '30 Hari Terakhir' };
    }
    case 'this_month': {
      const start = new Date(today.getFullYear(), today.getMonth(), 1);
      return { startDate: formatLocalYmd(start), endDate: todayKey, label: 'Bulan Ini' };
    }
    case 'last_month': {
      const start = new Date(today.getFullYear(), today.getMonth() - 1, 1);
      const end = new Date(today.getFullYear(), today.getMonth(), 0);
      return {
        startDate: formatLocalYmd(start),
        endDate: formatLocalYmd(end),
        label: 'Bulan Lalu',
      };
    }
    case 'all':
      return { startDate: '', endDate: '', label: 'Semua Periode' };
  }
}

export function extractLocalYmd(isoOrYmd: string | null | undefined): string | null {
  if (!isoOrYmd) return null;
  const trimmed = isoOrYmd.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  return formatLocalYmd(parsed);
}

export function isIsoDateInRange(
  isoOrYmd: string | null | undefined,
  startDate: string,
  endDate: string
): boolean {
  if (!startDate && !endDate) return true;
  const ymd = extractLocalYmd(isoOrYmd);
  if (!ymd) return false;
  if (startDate && ymd < startDate) return false;
  if (endDate && ymd > endDate) return false;
  return true;
}

export function formatPeriodLabel(startDate: string, endDate: string): string {
  if (!startDate && !endDate) return 'Semua Periode';
  const fmt = (ymd: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return ymd;
    const [y, m, d] = ymd.split('-').map(Number);
    return new Intl.DateTimeFormat('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    }).format(new Date(y, m - 1, d));
  };
  if (startDate && endDate) {
    return startDate === endDate ? fmt(startDate) : `${fmt(startDate)} – ${fmt(endDate)}`;
  }
  if (startDate) return `Mulai ${fmt(startDate)}`;
  return `Sampai ${fmt(endDate)}`;
}

function formatPeriodFileSlug(startDate: string, endDate: string): string {
  if (!startDate && !endDate) return 'Semua_Periode';
  if (startDate && endDate) {
    return startDate === endDate ? startDate : `${startDate}_sd_${endDate}`;
  }
  return startDate || endDate;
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

function sanitizeFilePrefix(shopName?: string): string {
  const base = (shopName || 'BrewFlow').replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  return base || 'BrewFlow';
}

function sanitizeSheetName(name: string): string {
  const clean = name.replace(/[\\/?*[\]:]/g, ' ').trim();
  return clean.slice(0, 31) || 'Sheet';
}

function formatPaymentMethodLabel(method?: string): string {
  switch (method) {
    case 'qris':
      return 'QRIS';
    case 'debit':
      return 'Kartu Debit';
    case 'transfer':
      return 'Transfer Bank';
    case 'cash':
      return 'Tunai';
    default:
      return method || '-';
  }
}

function formatOrderTypeLabel(type: OrderRecord['order_type']): string {
  switch (type) {
    case 'dine_in':
      return 'Dine-in';
    case 'takeaway':
      return 'Takeaway';
    case 'delivery':
      return 'Delivery';
  }
}

function formatInventoryCategoryLabel(cat: InventoryItem['category_type']): string {
  switch (cat) {
    case 'raw_material':
      return 'Bahan Baku';
    case 'packaging':
      return 'Kemasan';
    case 'asset':
      return 'Aset Coffee Shop';
    case 'operational':
      return 'Operasional & Lainnya';
  }
}

// ============================================================================
// 1. PESANAN (ORDERS)
// ============================================================================
export function buildOrdersExcelData(params: {
  orders: OrderRecord[];
  startDate: string;
  endDate: string;
  statusFilter?: 'all' | OrderStatus;
  shopName?: string;
}): ExcelExportPayload {
  const { orders, startDate, endDate, statusFilter = 'all', shopName } = params;
  const filtered = orders.filter((o) => {
    const normalized = normalizeOrderStatus(o.status, o.notes);
    if (statusFilter !== 'all' && normalized !== statusFilter) return false;
    return isIsoDateInRange(o.created_at, startDate, endDate);
  });

  const completed = filtered.filter((o) => isOrderRevenueEligible(o));
  const drafts = filtered.filter((o) => normalizeOrderStatus(o.status, o.notes) === 'draft');
  const cancelled = filtered.filter((o) => isOrderCancelled(o));
  const totalSubtotal = completed.reduce((s, o) => s + o.subtotal, 0);
  const totalDiscount = completed.reduce((s, o) => s + o.discount_amount, 0);
  const totalVoucherDiscount = completed.reduce((s, o) => s + (o.voucher_discount_amount ?? 0), 0);
  const totalTax = completed.reduce((s, o) => s + o.tax_amount, 0);
  const totalRevenue = completed.reduce((s, o) => s + o.total_amount, 0);

  const byPayment = { qris: 0, cash: 0, debit: 0 };
  for (const o of completed) {
    byPayment[o.payment_method] = (byPayment[o.payment_method] ?? 0) + o.total_amount;
  }

  const periodLabel = formatPeriodLabel(startDate, endDate);
  const formatOrderStatusLabel = (o: OrderRecord) => {
    const st = normalizeOrderStatus(o.status, o.notes);
    return st === 'completed' ? 'Selesai' : st === 'cancelled' ? 'Dibatalkan' : 'Draft';
  };

  const summaryRows: Array<Record<string, string | number>> = [
    { Keterangan: 'Nama Outlet', Nilai: shopName || 'BrewFlow Coffee' },
    { Keterangan: 'Periode Laporan', Nilai: periodLabel },
    {
      Keterangan: 'Filter Status',
      Nilai:
        statusFilter === 'all'
          ? 'Semua'
          : statusFilter === 'completed'
            ? 'Selesai'
            : statusFilter === 'cancelled'
              ? 'Dibatalkan'
              : 'Draft',
    },
    { Keterangan: 'Total Transaksi Tercatat', Nilai: filtered.length },
    { Keterangan: 'Transaksi Selesai', Nilai: completed.length },
    { Keterangan: 'Transaksi Draft', Nilai: drafts.length },
    { Keterangan: 'Transaksi Dibatalkan', Nilai: cancelled.length },
    { Keterangan: 'Total Penjualan Kotor / Subtotal (Rp)', Nilai: totalSubtotal },
    { Keterangan: 'Total Diskon Member & Voucher (Rp)', Nilai: totalDiscount },
    { Keterangan: 'Total Potongan Voucher Rush Hour (Rp)', Nilai: totalVoucherDiscount },
    { Keterangan: 'Total Pajak (Rp)', Nilai: totalTax },
    { Keterangan: 'Total Pendapatan Selesai (Rp)', Nilai: totalRevenue },
    { Keterangan: 'Pembayaran QRIS (Rp)', Nilai: byPayment.qris },
    { Keterangan: 'Pembayaran Tunai (Rp)', Nilai: byPayment.cash },
    { Keterangan: 'Pembayaran Debit (Rp)', Nilai: byPayment.debit },
  ];

  const orderRows: Array<Record<string, string | number>> = filtered.map((o) => ({
    'No. Order': o.order_number,
    'Tanggal & Jam': formatDateTimeId(o.created_at),
    Status: formatOrderStatusLabel(o),
    'Tipe Pesanan': formatOrderTypeLabel(o.order_type),
    Meja: o.table_number || '-',
    Pelanggan: o.customer_name || 'Walk-in Guest',
    Kasir: o.cashier_name,
    'Metode Bayar': formatPaymentMethodLabel(o.payment_method),
    'Kode Voucher': o.voucher_code || '-',
    'Diskon Voucher (Rp)': o.voucher_discount_amount ?? 0,
    'Total Diskon (Rp)': o.discount_amount,
    'Subtotal (Rp)': o.subtotal,
    'Pajak (Rp)': o.tax_amount,
    'Total Akhir (Rp)': o.total_amount,
    'Jumlah Item': o.items.reduce((sum, it) => sum + it.quantity, 0),
    Catatan: o.notes || '-',
  }));

  const detailRows: Array<Record<string, string | number>> = [];
  for (const o of filtered) {
    for (const item of o.items) {
      detailRows.push({
        'No. Order': o.order_number,
        'Tanggal & Jam': formatDateTimeId(o.created_at),
        Status: formatOrderStatusLabel(o),
        'Nama Menu': item.menu_name,
        Qty: item.quantity,
        'Harga Satuan (Rp)': item.unit_price,
        'Subtotal Item (Rp)': item.subtotal,
        'Catatan Varian': item.notes || '-',
      });
    }
  }

  return {
    fileName: `${sanitizeFilePrefix(shopName)}_Pesanan_${formatPeriodFileSlug(startDate, endDate)}.xlsx`,
    sheets: [
      { name: 'Ringkasan', rows: summaryRows },
      { name: 'Daftar Pesanan', rows: orderRows },
      { name: 'Detail Item Pesanan', rows: detailRows },
    ],
    recordCount: filtered.length,
    summaryText: `${filtered.length} pesanan (${completed.length} selesai, ${detailRows.length} baris item)`,
  };
}

// ============================================================================
// 2. MENU & HPP
// ============================================================================
export function buildMenuHppExcelData(params: {
  menus: MenuItem[];
  categories: Category[];
  inventory: InventoryItem[];
  orders: OrderRecord[];
  startDate: string;
  endDate: string;
  includeHpp: boolean;
  shopName?: string;
}): ExcelExportPayload {
  const { menus, categories, inventory, orders, startDate, endDate, includeHpp, shopName } = params;
  const catMap = new Map(categories.map((c) => [c.id, c.name]));
  const invMap = new Map(inventory.map((i) => [i.id, i]));

  // Aggregate sales per menu in the selected period (completed orders only)
  const periodCompletedOrders = orders.filter(
    (o) => isOrderRevenueEligible(o) && isIsoDateInRange(o.created_at, startDate, endDate)
  );
  const salesByMenu = new Map<string, { qty: number; revenue: number }>();
  for (const o of periodCompletedOrders) {
    for (const item of o.items) {
      const prev = salesByMenu.get(item.menu_id) ?? { qty: 0, revenue: 0 };
      prev.qty += item.quantity;
      prev.revenue += item.subtotal;
      salesByMenu.set(item.menu_id, prev);
    }
  }

  let totalUnitsSold = 0;
  let totalPeriodRevenue = 0;
  let totalPeriodHpp = 0;

  const menuRows: Array<Record<string, string | number>> = menus.map((menu) => {
    const sold = salesByMenu.get(menu.id) ?? { qty: 0, revenue: 0 };
    totalUnitsSold += sold.qty;
    totalPeriodRevenue += sold.revenue;

    const baseRow: Record<string, string | number> = {
      'Nama Menu': menu.name,
      Kategori: catMap.get(menu.category_id) ?? '-',
      'Status Tersedia': menu.is_available ? 'Tersedia' : 'Nonaktif',
      'Harga Jual (Rp)': menu.selling_price,
      'Qty Terjual (Periode)': sold.qty,
      'Omzet Periode (Rp)': sold.revenue,
    };

    if (includeHpp) {
      const hpp = calculateMenuHpp(menu.selling_price, menu.recipes, inventory);
      const periodHpp = hpp.totalHpp * sold.qty;
      const periodGrossProfit = sold.revenue - periodHpp;
      totalPeriodHpp += periodHpp;

      return {
        ...baseRow,
        'HPP / Porsi (Rp)': hpp.totalHpp,
        'Laba Kotor / Porsi (Rp)': hpp.grossProfit,
        'Food Cost (%)': Number(hpp.foodCostPercent.toFixed(1)),
        'Margin (%)': Number(hpp.marginPercent.toFixed(1)),
        'Total HPP Periode (Rp)': periodHpp,
        'Estimasi Laba Kotor Periode (Rp)': periodGrossProfit,
      };
    }

    return baseRow;
  });

  const periodLabel = formatPeriodLabel(startDate, endDate);
  const summaryRows: Array<Record<string, string | number>> = [
    { Keterangan: 'Nama Outlet', Nilai: shopName || 'BrewFlow Coffee' },
    { Keterangan: 'Periode Penjualan Menu', Nilai: periodLabel },
    { Keterangan: 'Total Daftar Menu', Nilai: menus.length },
    { Keterangan: 'Menu Tersedia di POS', Nilai: menus.filter((m) => m.is_available).length },
    { Keterangan: 'Total Porsi Terjual (Periode)', Nilai: totalUnitsSold },
    { Keterangan: 'Total Omzet Menu (Periode) (Rp)', Nilai: totalPeriodRevenue },
  ];

  if (includeHpp) {
    const totalGrossProfit = totalPeriodRevenue - totalPeriodHpp;
    const avgFoodCost = totalPeriodRevenue > 0 ? (totalPeriodHpp / totalPeriodRevenue) * 100 : 0;
    summaryRows.push(
      { Keterangan: 'Estimasi Total HPP Terjual (Rp)', Nilai: totalPeriodHpp },
      { Keterangan: 'Estimasi Laba Kotor Periode (Rp)', Nilai: totalGrossProfit },
      { Keterangan: 'Rata-rata Food Cost Periode (%)', Nilai: Number(avgFoodCost.toFixed(1)) }
    );
  }

  const sheets: ExcelSheetDefinition[] = [
    { name: 'Ringkasan', rows: summaryRows },
    { name: includeHpp ? 'Menu & HPP' : 'Daftar Menu', rows: menuRows },
  ];

  if (includeHpp) {
    const recipeRows: Array<Record<string, string | number>> = [];
    for (const menu of menus) {
      for (const rec of menu.recipes) {
        const inv = invMap.get(rec.inventory_item_id);
        const unitPrice = inv?.last_purchase_price ?? 0;
        recipeRows.push({
          'Nama Menu': menu.name,
          Kategori: catMap.get(menu.category_id) ?? '-',
          SKU: inv?.sku ?? '-',
          'Bahan Baku / Kemasan': inv?.name ?? rec.inventory_item_id,
          Takaran: rec.quantity_needed,
          Satuan: inv?.unit ?? '-',
          'Harga Satuan Bahan (Rp)': unitPrice,
          'Biaya Bahan per Porsi (Rp)': Math.round(unitPrice * rec.quantity_needed),
        });
      }
    }
    sheets.push({ name: 'Resep BOM', rows: recipeRows });
  }

  return {
    fileName: `${sanitizeFilePrefix(shopName)}_${includeHpp ? 'Menu_HPP' : 'Daftar_Menu'}_${formatPeriodFileSlug(startDate, endDate)}.xlsx`,
    sheets,
    recordCount: menus.length,
    summaryText: `${menus.length} menu · ${totalUnitsSold} porsi terjual pada periode terpilih`,
  };
}

// ============================================================================
// 3. INVENTORI
// ============================================================================
export function buildInventoryExcelData(params: {
  inventory: InventoryItem[];
  purchases: PurchaseRecord[];
  opnameLogs: StockOpnameLog[];
  startDate: string;
  endDate: string;
  shopName?: string;
}): ExcelExportPayload {
  const { inventory, purchases, opnameLogs, startDate, endDate, shopName } = params;

  const periodPurchases = purchases.filter((p) =>
    isIsoDateInRange(p.purchase_date, startDate, endDate)
  );
  const periodOpnames = opnameLogs.filter((l) =>
    isIsoDateInRange(l.completed_at, startDate, endDate)
  );

  // Per-item inbound purchase quantity & opname variance in period
  const inboundQtyMap = new Map<string, number>();
  const inboundValueMap = new Map<string, number>();
  const opnameVarianceMap = new Map<string, number>();
  const movementRows: Array<Record<string, string | number>> = [];

  for (const po of periodPurchases) {
    for (const item of po.items) {
      if (!item.inventory_item_id) continue;
      inboundQtyMap.set(
        item.inventory_item_id,
        (inboundQtyMap.get(item.inventory_item_id) ?? 0) + item.quantity
      );
      const val = Math.round(item.quantity * item.unit_price);
      inboundValueMap.set(
        item.inventory_item_id,
        (inboundValueMap.get(item.inventory_item_id) ?? 0) + val
      );
      movementRows.push({
        Tanggal: formatDateTimeId(po.purchase_date),
        Jenis: 'Pembelian Masuk',
        Referensi: po.invoice_number,
        'Nama Item': item.item_name,
        'Perubahan Qty': item.quantity,
        Satuan: item.unit,
        'Estimasi Nilai (Rp)': val,
        Keterangan: `Supplier: ${po.supplier_name}`,
      });
    }
  }

  for (const log of periodOpnames) {
    for (const d of log.details ?? []) {
      opnameVarianceMap.set(
        d.inventory_item_id,
        (opnameVarianceMap.get(d.inventory_item_id) ?? 0) + d.variance
      );
      if (d.variance !== 0) {
        movementRows.push({
          Tanggal: formatDateTimeId(log.completed_at),
          Jenis: 'Penyesuaian Opname',
          Referensi: log.schedule_title,
          'Nama Item': d.item_name,
          'Perubahan Qty': d.variance,
          Satuan: d.unit,
          'Estimasi Nilai (Rp)': Math.round(d.variance * d.unit_price),
          Keterangan: d.reason || log.notes || `Pelaksana: ${log.performed_by_name}`,
        });
      }
    }
  }

  const financeValuation = calculateFinanceGroundedValuation(purchases, inventory);
  const totalValuation = financeValuation.totalInventoryValuation;
  const lowStockCount = inventory.filter(
    (item) => item.category_type !== 'asset' && item.current_stock <= item.min_stock_threshold
  ).length;
  const totalInboundValue = Array.from(inboundValueMap.values()).reduce((a, b) => a + b, 0);

  const periodLabel = formatPeriodLabel(startDate, endDate);
  const summaryRows: Array<Record<string, string | number>> = [
    { Keterangan: 'Nama Outlet', Nilai: shopName || 'BrewFlow Coffee' },
    { Keterangan: 'Periode Aktivitas Stok', Nilai: periodLabel },
    { Keterangan: 'Total Item Inventori', Nilai: inventory.length },
    { Keterangan: 'Item Stok Menipis / Habis', Nilai: lowStockCount },
    { Keterangan: 'Total Valuasi Stok Saat Ini (Rp)', Nilai: totalValuation },
    { Keterangan: 'Total Nilai Pembelian Stok Periode (Rp)', Nilai: totalInboundValue },
    { Keterangan: 'Jumlah Sesi Stock Opname Periode', Nilai: periodOpnames.length },
    { Keterangan: 'Total Baris Mutasi Periode', Nilai: movementRows.length },
  ];

  const masterRows: Array<Record<string, string | number>> = inventory.map((item) => {
    const expCat =
      item.expense_category ?? getDefaultExpenseCategoryForInventory(item.category_type);
    const status =
      item.category_type === 'asset'
        ? item.asset_condition || 'Baik'
        : item.current_stock <= 0
          ? 'Habis'
          : item.current_stock <= item.min_stock_threshold
            ? 'Menipis'
            : 'Aman';

    return {
      SKU: item.sku,
      'Nama Item': item.name,
      Kategori: formatInventoryCategoryLabel(item.category_type),
      'Kategori Biaya': getExpenseCategoryLabel(expCat),
      Satuan: item.unit,
      'Stok Saat Ini': item.current_stock,
      'Batas Minimal': item.min_stock_threshold,
      'Status / Kondisi': status,
      'Harga Beli Terakhir (Rp)': item.last_purchase_price,
      'Valuasi Stok (Rp)': computeSafeInventoryItemValuation(item, purchases),
      'Masuk Pembelian (Periode)': inboundQtyMap.get(item.id) ?? 0,
      'Selisih Opname (Periode)': opnameVarianceMap.get(item.id) ?? 0,
      'Terakhir Diperbarui': formatDateTimeId(item.updated_at),
    };
  });

  return {
    fileName: `${sanitizeFilePrefix(shopName)}_Inventori_${formatPeriodFileSlug(startDate, endDate)}.xlsx`,
    sheets: [
      { name: 'Ringkasan', rows: summaryRows },
      { name: 'Master Stok & Valuasi', rows: masterRows },
      { name: 'Mutasi Stok Periode', rows: movementRows },
    ],
    recordCount: inventory.length,
    summaryText: `${inventory.length} item inventori · ${movementRows.length} mutasi stok di periode terpilih`,
  };
}

// ============================================================================
// 4. PEMBELIAN & PENGELUARAN
// ============================================================================
export function buildPurchasingExcelData(params: {
  purchases: PurchaseRecord[];
  startDate: string;
  endDate: string;
  categoryFilter?: ExpenseCategoryId | 'all';
  shopName?: string;
}): ExcelExportPayload {
  const { purchases, startDate, endDate, categoryFilter = 'all', shopName } = params;
  const filtered = purchases.filter((po) => {
    if (categoryFilter !== 'all' && po.expense_category !== categoryFilter) return false;
    return isIsoDateInRange(po.purchase_date, startDate, endDate);
  });

  let totalAll = 0;
  let totalStockAsset = 0;
  let totalOperational = 0;
  let totalItemDiscount = 0;
  let totalMarketplaceVoucher = 0;
  let totalShipping = 0;
  let totalServiceFee = 0;
  const byCategory = new Map<ExpenseCategoryId, { count: number; total: number }>();

  for (const po of filtered) {
    totalAll += po.total_cost;
    totalItemDiscount += po.total_item_discount ?? 0;
    totalMarketplaceVoucher += po.marketplace_voucher_discount ?? 0;
    totalShipping += po.shipping_cost ?? 0;
    totalServiceFee += po.service_fee ?? 0;
    if (isInventoryLinkedExpenseCategory(po.expense_category)) {
      totalStockAsset += po.total_cost;
    } else {
      totalOperational += po.total_cost;
    }
    const prev = byCategory.get(po.expense_category) ?? { count: 0, total: 0 };
    prev.count += 1;
    prev.total += po.total_cost;
    byCategory.set(po.expense_category, prev);
  }

  const tempoSummary = calculateTempoPayablesSummary(filtered);
  const fundingSummary = calculateFundingSourceSummary(filtered);
  const periodLabel = formatPeriodLabel(startDate, endDate);
  const summaryRows: Array<Record<string, string | number>> = [
    { Keterangan: 'Nama Outlet', Nilai: shopName || 'BrewFlow Coffee' },
    { Keterangan: 'Periode Laporan', Nilai: periodLabel },
    {
      Keterangan: 'Filter Kategori',
      Nilai: categoryFilter === 'all' ? 'Semua Kategori' : getExpenseCategoryLabel(categoryFilter),
    },
    { Keterangan: 'Total Bukti Transaksi', Nilai: filtered.length },
    { Keterangan: 'Total Pengeluaran Netto (Rp)', Nilai: totalAll },
    { Keterangan: 'Pembelian Stok, Kemasan & Aset (Rp)', Nilai: totalStockAsset },
    { Keterangan: 'Biaya Operasional & Lainnya (Rp)', Nilai: totalOperational },
    { Keterangan: 'Belum Dibayar (Rp)', Nilai: tempoSummary.unpaidTotal },
    { Keterangan: 'Jumlah Belum Dibayar', Nilai: tempoSummary.unpaidCount },
    ...fundingSummary.ordered.map((bucket) => ({
      Keterangan: `Sumber Dana: ${bucket.label} (${bucket.count}x)`,
      Nilai: bucket.total,
    })),
    { Keterangan: 'Total Diskon Produk (Rp)', Nilai: totalItemDiscount },
    { Keterangan: 'Total Voucher Marketplace (Rp)', Nilai: totalMarketplaceVoucher },
    { Keterangan: 'Total Ongkos Kirim (Rp)', Nilai: totalShipping },
    { Keterangan: 'Total Biaya Layanan Platform (Rp)', Nilai: totalServiceFee },
  ];

  for (const [catId, stat] of byCategory.entries()) {
    summaryRows.push({
      Keterangan: `Kategori: ${getExpenseCategoryLabel(catId)} (${stat.count}x)`,
      Nilai: stat.total,
    });
  }

  const purchaseRows: Array<Record<string, string | number>> = filtered.map((po) => {
    const channelLabel =
      po.purchase_channel === 'marketplace'
        ? `Marketplace (${po.marketplace_name || 'Online'})`
        : 'Offline / Langsung';
    const subtotalBruto = po.subtotal_before_discount ?? po.total_cost;
    const payeeType = resolvePurchasePayeeType(po);
    const paymentTerm = resolvePurchasePaymentTerm(po);
    const paymentStatus = resolvePurchasePaymentStatus(po);
    const paymentSource = resolvePurchasePaymentSource(po);
    return {
      'Tanggal & Jam': formatDateTimeId(po.purchase_date),
      'No. Invoice': po.invoice_number,
      'Channel Pembelian': channelLabel,
      'Kategori Pengeluaran': getExpenseCategoryLabel(po.expense_category),
      'Pihak Penerima': getPayeeTypeLabel(payeeType),
      'Supplier / Penerima': po.supplier_name,
      'Sistem Pembayaran': getPaymentTermLabel(paymentTerm),
      'Status Pembayaran': getPaymentStatusLabel(paymentStatus),
      'Sumber Pembayaran': getFundingSourceLabel(paymentSource),
      'Dibayarkan Oleh': po.paid_by_name?.trim() || (paymentStatus === 'paid' ? po.purchased_by_name : '-'),
      'Jatuh Tempo': po.due_date ? po.due_date.slice(0, 10) : '-',
      'Tanggal Pelunasan': po.paid_at ? formatDateTimeId(po.paid_at) : '-',
      'Metode Bayar': formatPaymentMethodLabel(po.settlement_payment_method ?? po.payment_method),
      'Subtotal Bruto (Rp)': subtotalBruto,
      'Diskon Produk (Rp)': po.total_item_discount ?? 0,
      'Voucher Marketplace (Rp)': po.marketplace_voucher_discount ?? 0,
      'Ongkos Kirim (Rp)': po.shipping_cost ?? 0,
      'Biaya Layanan (Rp)': po.service_fee ?? 0,
      'Total Netto Dibayar (Rp)': po.total_cost,
      'Dicatat Oleh': po.purchased_by_name,
      Catatan: po.notes || '-',
    };
  });

  const detailRows: Array<Record<string, string | number>> = [];
  for (const po of filtered) {
    for (const item of po.items) {
      const kemasanDesc =
        item.package_count && item.package_size
          ? `${item.package_count} x ${item.package_size} ${item.unit}`
          : `${item.quantity} ${item.unit}`;
      detailRows.push({
        'Tanggal & Jam': formatDateTimeId(po.purchase_date),
        'No. Invoice': po.invoice_number,
        Channel:
          po.purchase_channel === 'marketplace'
            ? po.marketplace_name || 'Marketplace'
            : 'Offline',
        Kategori: getExpenseCategoryLabel(po.expense_category),
        Supplier: po.supplier_name,
        'Nama Item / Deskripsi': item.item_name,
        Tipe: item.inventory_item_id ? 'Inventori' : 'Biaya Non-Stok',
        'Kemasan Invoice': kemasanDesc,
        'Total Masuk Stok': item.quantity,
        Satuan: item.unit,
        'Harga Invoice Bruto (Rp)':
          item.invoice_line_price ?? Math.round(item.quantity * item.unit_price),
        'Diskon Produk (Rp)': item.item_discount ?? 0,
        'HPP Efektif / Satuan (Rp)': item.unit_price,
        'Subtotal Netto (Rp)': item.net_line_total ?? Math.round(item.quantity * item.unit_price),
      });
    }
  }

  return {
    fileName: `${sanitizeFilePrefix(shopName)}_Pembelian_${formatPeriodFileSlug(startDate, endDate)}.xlsx`,
    sheets: [
      { name: 'Ringkasan', rows: summaryRows },
      { name: 'Daftar Pembelian', rows: purchaseRows },
      { name: 'Detail Item Pembelian', rows: detailRows },
    ],
    recordCount: filtered.length,
    summaryText: `${filtered.length} transaksi pembelian/pengeluaran (${detailRows.length} rincian item)`,
  };
}

// ============================================================================
// 4B. KEUANGAN TERPADU (Laba Rugi, Pemasukan Otomatis & Non-Penjualan, Pembelian, Aset)
// ============================================================================
export function buildFinanceExcelData(params: {
  orders: OrderRecord[];
  purchases: PurchaseRecord[];
  financeIncomes: FinanceIncomeRecord[];
  inventory: InventoryItem[];
  menus: MenuItem[];
  employeeAllowances?: EmployeeAllowanceLog[];
  pettyCashTransactions?: PettyCashTransaction[];
  startDate: string;
  endDate: string;
  categoryFilter?: ExpenseCategoryId | 'all';
  shopName?: string;
}): ExcelExportPayload {
  const {
    orders,
    purchases,
    financeIncomes,
    inventory,
    menus,
    employeeAllowances = [],
    pettyCashTransactions = [],
    startDate,
    endDate,
    categoryFilter = 'all',
    shopName,
  } = params;

  // Semua order dalam rentang (termasuk batal) dipakai untuk mendeteksi referensi
  // pemasukan manual yang menempel ke order batal, sama seperti Dashboard Keuangan.
  const rangeOrders = orders.filter((o) => isIsoDateInRange(o.created_at, startDate, endDate));
  const filteredOrders = rangeOrders.filter((o) => isOrderRevenueEligible(o));
  const cancelledOrderNumbers = new Set(
    rangeOrders
      .filter((o) => isOrderCancelled(o))
      .map((o) => o.order_number.trim().toUpperCase())
      .filter(Boolean)
  );
  const filteredIncomes = financeIncomes.filter((inc) => {
    if (!isIsoDateInRange(inc.income_date, startDate, endDate)) return false;
    const refKey = (inc.reference_number ?? '').trim().toUpperCase();
    if (refKey && cancelledOrderNumbers.has(refKey)) return false;
    return true;
  });
  const pettyCashRefSet = buildPettyCashReferenceSet(pettyCashTransactions);
  // Pembelian hasil konfirmasi petty cash tidak dimasukkan ke rekap pembelian
  // (dihitung lewat ringkasan petty cash agar tidak dobel).
  const rangePurchases = purchases.filter(
    (p) =>
      isIsoDateInRange(p.purchase_date, startDate, endDate) &&
      !isPettyCashLinkedPurchaseRecord(p, pettyCashRefSet)
  );
  // Metrik keuangan TIDAK boleh terpengaruh filter kategori tampilan riwayat.
  const filteredPurchases = rangePurchases.filter(
    (p) => categoryFilter === 'all' || p.expense_category === categoryFilter
  );
  const filteredAllowances = employeeAllowances.filter((a) =>
    isIsoDateInRange(a.consumed_at, startDate, endDate)
  );

  const metrics = calculateFinanceDashboardMetrics({
    orders: rangeOrders,
    purchases: rangePurchases,
    financeIncomes: filteredIncomes,
    inventory,
    menus,
    employeeAllowances: filteredAllowances,
    pettyCashTransactions,
    periodFilter: { preset: 'all' },
  });

  const purchasingExport = buildPurchasingExcelData({
    purchases: filteredPurchases,
    startDate,
    endDate,
    categoryFilter,
    shopName,
  });

  const summaryRows: Array<Record<string, string | number>> = [
    { Bagian: 'PERIODE', Keterangan: 'Rentang Tanggal', Nilai: formatPeriodLabel(startDate, endDate) },
    { Bagian: 'PEMASUKAN', Keterangan: 'Penjualan Kasir Selesai (Otomatis POS) (Rp)', Nilai: metrics.posSalesNetIncome },
    { Bagian: 'PEMASUKAN', Keterangan: 'Jumlah Transaksi Penjualan Kasir', Nilai: metrics.posSalesCount },
    { Bagian: 'PEMASUKAN', Keterangan: 'Pemasukan Non-Penjualan Operasional (Rp)', Nilai: metrics.manualOperatingIncome },
    { Bagian: 'PEMASUKAN', Keterangan: 'Dana Investor & Tambahan Modal (Rp)', Nilai: metrics.manualCapitalIncome },
    { Bagian: 'PEMASUKAN', Keterangan: 'TOTAL KAS MASUK (Rp)', Nilai: metrics.totalCashInflow },
    { Bagian: 'PENGELUARAN', Keterangan: 'Pembelian Bahan Baku (Rp)', Nilai: metrics.rawMaterialPurchases },
    { Bagian: 'PENGELUARAN', Keterangan: 'Pembelian Kemasan & Perlengkapan (Rp)', Nilai: metrics.packagingPurchases },
    { Bagian: 'PENGELUARAN', Keterangan: 'Pembelian Asset (Rp)', Nilai: metrics.assetPurchases },
    {
      Bagian: 'PENGELUARAN',
      Keterangan: 'Biaya Operasional (Gaji, Sewa, Utilitas, dll.) (Rp)',
      Nilai: Math.max(0, metrics.operatingExpenses - metrics.pettyCashExpenseTotal),
    },
    {
      Bagian: 'PENGELUARAN',
      Keterangan: 'Pengeluaran Petty Cash Kasir (Rp)',
      Nilai: metrics.pettyCashExpenseTotal,
    },
    { Bagian: 'PENGELUARAN', Keterangan: 'Penghematan Diskon & Voucher Pembelian (Rp)', Nilai: metrics.totalPurchaseDiscountSaved },
    { Bagian: 'PENGELUARAN', Keterangan: 'Tagihan Tempo Belum Lunas (Rp)', Nilai: calculateTempoPayablesSummary(filteredPurchases).unpaidTotal },
    { Bagian: 'PENGELUARAN', Keterangan: 'TOTAL KAS KELUAR (Rp)', Nilai: metrics.totalCashOutflow },
    { Bagian: 'LABA RUGI', Keterangan: 'HPP Penjualan Terjual (Rp)', Nilai: metrics.salesHppCost },
    { Bagian: 'LABA RUGI', Keterangan: 'Laba Kotor Penjualan (Rp)', Nilai: metrics.grossSalesProfit },
    { Bagian: 'LABA RUGI', Keterangan: 'Beban HPP Jatah Makan/Minum Karyawan (Rp)', Nilai: metrics.employeeAllowanceHpp },
    { Bagian: 'LABA RUGI', Keterangan: 'LABA / RUGI OPERASIONAL BERSIH (Rp)', Nilai: metrics.operatingNetProfit },
    { Bagian: 'ARUS KAS', Keterangan: 'ARUS KAS BERSIH (KAS MASUK - KAS KELUAR) (Rp)', Nilai: metrics.netCashFlow },
    { Bagian: 'ASET & STOK', Keterangan: 'Total Nilai Asset & Peralatan (Rp)', Nilai: metrics.totalAssetValue },
    { Bagian: 'ASET & STOK', Keterangan: 'Total Nilai Stok Bahan Baku (Rp)', Nilai: metrics.totalRawMaterialValue },
    { Bagian: 'ASET & STOK', Keterangan: 'Total Nilai Kemasan & Perlengkapan (Rp)', Nilai: metrics.totalPackagingValue },
    { Bagian: 'ASET & STOK', Keterangan: 'Total Valuasi Keseluruhan Aset & Stok (Rp)', Nilai: metrics.totalInventoryValuation },
  ];

  const posIncomeRows: Array<Record<string, string | number>> = filteredOrders.map((o) => ({
    'Tanggal & Jam': formatDateTimeId(o.created_at),
    'No. Order': o.order_number,
    Sumber: 'Otomatis Penjualan Kasir',
    Kasir: o.cashier_name,
    Pelanggan: o.customer_name || o.table_number || o.order_type,
    'Metode Bayar': formatPaymentMethodLabel(o.payment_method),
    'Subtotal (Rp)': o.subtotal,
    'Diskon (Rp)': o.discount_amount,
    'Pajak (Rp)': o.tax_amount,
    'Nominal Masuk (Rp)': o.total_amount,
  }));

  const manualIncomeRows: Array<Record<string, string | number>> = filteredIncomes.map((inc) => ({
    'Tanggal & Jam': formatDateTimeId(inc.income_date),
    'No. Referensi': inc.reference_number,
    Kategori: getFinanceIncomeCategoryLabel(inc.category),
    'Sumber / Pemberi Dana': inc.source_name,
    'Metode Terima': formatPaymentMethodLabel(inc.payment_method),
    'Nominal Masuk (Rp)': inc.amount,
    'Dicatat Oleh': inc.recorded_by_name,
    Catatan: inc.notes || '',
  }));

  const purchaseSheet = purchasingExport.sheets.find((s) => s.name === 'Daftar Pembelian');
  const detailSheet = purchasingExport.sheets.find((s) => s.name === 'Detail Item Pembelian');

  return {
    fileName: `${sanitizeFilePrefix(shopName)}_Keuangan_${formatPeriodFileSlug(startDate, endDate)}.xlsx`,
    sheets: [
      { name: 'Ringkasan Keuangan', rows: summaryRows },
      { name: 'Pemasukan Penjualan', rows: posIncomeRows },
      { name: 'Pemasukan Non-Penjualan', rows: manualIncomeRows },
      { name: 'Pembelian & Pengeluaran', rows: purchaseSheet?.rows ?? [] },
      { name: 'Detail Item Pembelian', rows: detailSheet?.rows ?? [] },
    ],
    recordCount: filteredOrders.length + filteredIncomes.length + filteredPurchases.length,
    summaryText: `${filteredOrders.length} penjualan kasir, ${filteredIncomes.length} pemasukan non-penjualan, dan ${filteredPurchases.length} transaksi pembelian/pengeluaran`,
  };
}

// ============================================================================
// 5. STOCK OPNAME
// ============================================================================
export function buildStockOpnameExcelData(params: {
  opnameLogs: StockOpnameLog[];
  startDate: string;
  endDate: string;
  shopName?: string;
}): ExcelExportPayload {
  const { opnameLogs, startDate, endDate, shopName } = params;
  const filtered = opnameLogs.filter((log) =>
    isIsoDateInRange(log.completed_at, startDate, endDate)
  );

  let totalItemsChecked = 0;
  let totalDiscrepancies = 0;
  let totalVarianceValue = 0;

  const sessionRows: Array<Record<string, string | number>> = [];
  const detailRows: Array<Record<string, string | number>> = [];

  for (const log of filtered) {
    totalItemsChecked += log.total_items_checked;
    totalDiscrepancies += log.discrepancy_count;

    const sessionVarValue = (log.details ?? []).reduce(
      (sum, d) => sum + Math.round(d.variance * d.unit_price),
      0
    );
    totalVarianceValue += sessionVarValue;

    sessionRows.push({
      'Tanggal & Jam Selesai': formatDateTimeId(log.completed_at),
      'Jadwal Opname': log.schedule_title,
      Pelaksana: log.performed_by_name,
      'Item Diperiksa': log.total_items_checked,
      'Jumlah Selisih': log.discrepancy_count,
      'Estimasi Nilai Selisih (Rp)': sessionVarValue,
      'Laporan WhatsApp': log.whatsapp_sent ? 'Terkirim' : 'Tidak / Belum',
      Catatan: log.notes || '-',
    });

    for (const d of log.details ?? []) {
      detailRows.push({
        'Tanggal Opname': formatDateTimeId(log.completed_at),
        'Jadwal Opname': log.schedule_title,
        Pelaksana: log.performed_by_name,
        SKU: d.sku,
        'Nama Item': d.item_name,
        Satuan: d.unit,
        'Stok Sistem': d.system_stock,
        'Stok Fisik Aktual': d.actual_stock,
        Selisih: d.variance,
        'Harga Satuan (Rp)': d.unit_price,
        'Nilai Selisih (Rp)': Math.round(d.variance * d.unit_price),
        Keterangan: d.reason || '-',
      });
    }
  }

  const periodLabel = formatPeriodLabel(startDate, endDate);
  const summaryRows: Array<Record<string, string | number>> = [
    { Keterangan: 'Nama Outlet', Nilai: shopName || 'BrewFlow Coffee' },
    { Keterangan: 'Periode Laporan', Nilai: periodLabel },
    { Keterangan: 'Total Sesi Stock Opname', Nilai: filtered.length },
    { Keterangan: 'Total Item Diperiksa', Nilai: totalItemsChecked },
    { Keterangan: 'Total Temuan Selisih', Nilai: totalDiscrepancies },
    { Keterangan: 'Estimasi Nilai Selisih Total (Rp)', Nilai: totalVarianceValue },
  ];

  return {
    fileName: `${sanitizeFilePrefix(shopName)}_Stock_Opname_${formatPeriodFileSlug(startDate, endDate)}.xlsx`,
    sheets: [
      { name: 'Ringkasan', rows: summaryRows },
      { name: 'Sesi Stock Opname', rows: sessionRows },
      { name: 'Detail Selisih Item', rows: detailRows },
    ],
    recordCount: filtered.length,
    summaryText: `${filtered.length} sesi stock opname (${detailRows.length} rincian item)`,
  };
}

// ============================================================================
// 6. OWNER COMPREHENSIVE MONTHLY REPORT (LABA RUGI, PETTY CASH, OPERASIONAL & STOK)
// ============================================================================
export interface MonthlyExpenseCategoryItem {
  categoryId: ExpenseCategoryId;
  label: string;
  group: 'stock_asset' | 'operational';
  total: number;
  count: number;
  sharePercent: number;
}

export interface MonthlyFundingSourceItem {
  source: ExpenseFundingSource;
  label: string;
  total: number;
  count: number;
  unpaidTotal: number;
}

export interface MonthlyOwnerReportMetrics {
  yearMonth: string;
  monthLabel: string;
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
  nonSalesIncomeCount: number;
  totalOperatingRevenue: number; // posSalesExTax + nonSalesOperatingIncome
  totalCashInflow: number; // netSalesRevenue + nonSalesOperatingIncome + capitalInjectionIncome
  soldHppCost: number;
  foodCostPercent: number;
  grossProfit: number; // posSalesExTax - soldHppCost
  grossMarginPercent: number;
  cashRevenue: number;
  qrisRevenue: number;
  debitRevenue: number;
  purchaseCount: number;
  totalPurchaseNet: number;
  rawMaterialPurchaseNet: number;
  packagingPurchaseNet: number;
  assetPurchaseNet: number;
  stockPurchaseNet: number;
  operationalExpenseNet: number;
  operationalExpenseBreakdown: MonthlyExpenseCategoryItem[];
  stockExpenseBreakdown: MonthlyExpenseCategoryItem[];
  fundingSourceBreakdown: MonthlyFundingSourceItem[];
  unpaidExpenseTotal: number;
  unpaidExpenseCount: number;
  totalMarketplaceDiscounts: number;
  totalShippingAndFees: number;
  // Petty Cash (saldo berjalan: top-up + modal awal shift − pengeluaran)
  pettyCashOpeningBalance: number;
  pettyCashTopUp: number;
  pettyCashShiftOpening: number;
  pettyCashExpenseTotal: number;
  pettyCashExpenseCount: number;
  pettyCashRemainingBalance: number;
  pettyCashUsagePercent: number;
  pettyCashWeeklyBreakdown: MonthlyPettyCashWeekSlice[];
  pettyCashCategoryBreakdown: PettyCashCategorySummary[];
  // Jatah Karyawan
  employeeAllowanceCount: number;
  employeeAllowanceHppCost: number;
  // Total Beban Operasional & Profitabilitas Store
  totalOperatingExpensesAll: number; // operationalExpenseNet + pettyCashExpenseTotal + employeeAllowanceHppCost
  operatingNetProfit: number; // totalOperatingRevenue - soldHppCost - totalOperatingExpensesAll
  netProfitMarginPercent: number; // operatingNetProfit / totalOperatingRevenue * 100
  // Arus Kas
  totalCashOutflow: number; // pembelian yang sudah dibayar + pettyCashExpenseTotal
  estimatedNetCashFlow: number; // totalCashInflow - totalCashOutflow
  // Stok & Opname
  totalInventoryItems: number;
  lowStockCount: number;
  totalStockValuation: number;
  opnameSessionCount: number;
  opnameDiscrepancyCount: number;
  opnameVarianceValue: number;
}

export interface MonthlyOwnerReportBundle {
  metrics: MonthlyOwnerReportMetrics;
  payload: ExcelExportPayload;
}

export function getMonthDateBounds(yearMonth: string): {
  startDate: string;
  endDate: string;
  monthLabel: string;
} {
  const match = /^(\d{4})-(\d{2})$/.exec(yearMonth.trim());
  const now = new Date();
  const year = match ? Number(match[1]) : now.getFullYear();
  const monthIdx = match ? Math.max(0, Math.min(11, Number(match[2]) - 1)) : now.getMonth();
  const start = new Date(year, monthIdx, 1);
  const end = new Date(year, monthIdx + 1, 0);
  const monthLabel = new Intl.DateTimeFormat('id-ID', {
    month: 'long',
    year: 'numeric',
  }).format(start);
  return {
    startDate: formatLocalYmd(start),
    endDate: formatLocalYmd(end),
    monthLabel,
  };
}

export function buildMonthlyOwnerReportData(params: {
  yearMonth: string;
  orders: OrderRecord[];
  menus: MenuItem[];
  inventory: InventoryItem[];
  purchases: PurchaseRecord[];
  financeIncomes?: FinanceIncomeRecord[];
  pettyCashTransactions?: PettyCashTransaction[];
  opnameLogs: StockOpnameLog[];
  employeeAllowances: EmployeeAllowanceLog[];
  shopName?: string;
}): MonthlyOwnerReportBundle {
  const {
    yearMonth,
    orders,
    menus,
    inventory,
    purchases,
    financeIncomes = [],
    pettyCashTransactions = [],
    opnameLogs,
    employeeAllowances,
    shopName,
  } = params;
  const { startDate, endDate, monthLabel } = getMonthDateBounds(yearMonth);

  // Pembelian yang berasal dari konfirmasi Petty Cash dibuat otomatis sebagai purchase
  // dengan nomor nota = reference_number petty cash. Catatan itu sudah dihitung lewat
  // ringkasan Petty Cash, jadi harus dikeluarkan dari rekap purchase agar tidak dobel.
  const pettyCashRefSet = buildPettyCashReferenceSet(pettyCashTransactions);
  const isPettyCashLinkedPurchase = (po: PurchaseRecord): boolean =>
    isPettyCashLinkedPurchaseRecord(po, pettyCashRefSet);

  const monthOrders = orders.filter((o) => isIsoDateInRange(o.created_at, startDate, endDate));
  const completedOrders = monthOrders.filter((o) => isOrderRevenueEligible(o));
  const cancelledOrders = monthOrders.filter((o) => isOrderCancelled(o));

  const menuById = new Map(menus.map((m) => [m.id, m]));
  // Employee Meal & Drink Allowances in month (dihitung lebih awal agar HPP item
  // yang ditanggung jatah pada order POS bisa dipisahkan dari HPP penjualan).
  const allowanceSummary = summarizeMonthlyEmployeeAllowances(employeeAllowances, yearMonth);
  const posLinkedAllowance = summarizePosLinkedAllowanceHpp(
    allowanceSummary.filteredLogs,
    completedOrders.map((o) => o.order_number)
  );

  let grossSales = 0;
  let memberDiscounts = 0;
  let voucherDiscounts = 0;
  let taxCollected = 0;
  let netSalesRevenue = 0;
  let soldHppCost = 0;
  let cashRevenue = 0;
  let qrisRevenue = 0;
  let debitRevenue = 0;

  const salesRows: Array<Record<string, string | number>> = [];

  for (const order of completedOrders) {
    grossSales += order.subtotal;
    const vDisc = order.voucher_discount_amount ?? 0;
    const mDisc = Math.max(0, order.discount_amount - vDisc);
    memberDiscounts += mDisc;
    voucherDiscounts += vDisc;
    taxCollected += order.tax_amount;
    netSalesRevenue += order.total_amount;

    if (order.payment_method === 'cash') cashRevenue += order.total_amount;
    else if (order.payment_method === 'qris') qrisRevenue += order.total_amount;
    else debitRevenue += order.total_amount;

    let orderHpp = 0;
    for (const item of order.items) {
      orderHpp +=
        resolveOrderItemUnitHpp(item, menuById.get(item.menu_id), inventory) *
        (Number(item.quantity) || 0);
    }
    orderHpp = Math.round(orderHpp);
    // HPP yang ditanggung jatah karyawan dibebankan lewat employeeAllowanceHppCost,
    // bukan sebagai HPP penjualan (mencegah dobel hitung seperti Dashboard Keuangan).
    const linkedAllowanceHpp =
      posLinkedAllowance.hppByOrderNumber.get(order.order_number.trim().toUpperCase()) ?? 0;
    const salesOrderHpp = Math.max(0, orderHpp - linkedAllowanceHpp);
    soldHppCost += salesOrderHpp;

    salesRows.push({
      'Tanggal & Jam': formatDateTimeId(order.created_at),
      'No. Order': order.order_number,
      Pelanggan: order.customer_name || 'Walk-in Guest',
      Kasir: order.cashier_name,
      Pembayaran: formatPaymentMethodLabel(order.payment_method),
      'Subtotal (Rp)': order.subtotal,
      'Total Diskon (Rp)': order.discount_amount,
      'Pajak (Rp)': order.tax_amount,
      'Total Netto (Rp)': order.total_amount,
      'Estimasi HPP (Rp)': salesOrderHpp,
      'Laba Kotor (Rp)': Math.max(0, order.total_amount - order.tax_amount) - salesOrderHpp,
    });
  }

  // Non-sales incomes in month (referensi yang menempel ke order batal diabaikan)
  const cancelledOrderNumbers = new Set(
    cancelledOrders
      .map((o) => o.order_number.trim().toUpperCase())
      .filter(Boolean)
  );
  const monthIncomes = financeIncomes.filter((inc) => {
    if (!isIsoDateInRange(inc.income_date, startDate, endDate)) return false;
    const refKey = (inc.reference_number ?? '').trim().toUpperCase();
    if (refKey && cancelledOrderNumbers.has(refKey)) return false;
    return true;
  });
  let nonSalesOperatingIncome = 0;
  let capitalInjectionIncome = 0;
  for (const inc of monthIncomes) {
    const amt = Math.max(0, Math.round(Number(inc.amount) || 0));
    if (getFinanceIncomeCategory(inc.category).isCapitalInjection) {
      capitalInjectionIncome += amt;
    } else {
      nonSalesOperatingIncome += amt;
    }
  }

  const posSalesExTax = Math.max(0, netSalesRevenue - taxCollected);
  const totalOperatingRevenue = posSalesExTax + nonSalesOperatingIncome;
  const totalCashInflow = netSalesRevenue + nonSalesOperatingIncome + capitalInjectionIncome;

  const grossProfit = Math.round(posSalesExTax - soldHppCost);
  const grossMarginPercent =
    posSalesExTax > 0 ? Number(((grossProfit / posSalesExTax) * 100).toFixed(1)) : 0;
  const foodCostPercent =
    posSalesExTax > 0 ? Number(((soldHppCost / posSalesExTax) * 100).toFixed(1)) : 0;

  // Purchases & Operational Expenses in month
  const monthPurchases = purchases.filter(
    (p) => isIsoDateInRange(p.purchase_date, startDate, endDate) && !isPettyCashLinkedPurchase(p)
  );
  let totalPurchaseNet = 0;
  let rawMaterialPurchaseNet = 0;
  let packagingPurchaseNet = 0;
  let assetPurchaseNet = 0;
  let stockPurchaseNet = 0;
  let operationalExpenseNet = 0;
  let totalMarketplaceDiscounts = 0;
  let totalShippingAndFees = 0;
  const inboundByItem = new Map<string, number>();
  const expenseCatMap = new Map<
    ExpenseCategoryId,
    { label: string; group: 'stock_asset' | 'operational'; total: number; count: number }
  >();

  const purchaseRows: Array<Record<string, string | number>> = monthPurchases.map((po) => {
    const cost = Math.max(0, Math.round(Number(po.total_cost) || 0));
    totalPurchaseNet += cost;
    const catDef = getExpenseCategory(po.expense_category);
    if (catDef.id === 'pembelian_bahan_baku') {
      rawMaterialPurchaseNet += cost;
      stockPurchaseNet += cost;
    } else if (catDef.id === 'kemasan_perlengkapan') {
      packagingPurchaseNet += cost;
      stockPurchaseNet += cost;
    } else if (catDef.id === 'pembelian_asset') {
      assetPurchaseNet += cost;
      stockPurchaseNet += cost;
    } else if (isInventoryLinkedExpenseCategory(po.expense_category)) {
      stockPurchaseNet += cost;
    } else {
      operationalExpenseNet += cost;
    }

    const prevCat = expenseCatMap.get(catDef.id);
    if (prevCat) {
      prevCat.total += cost;
      prevCat.count += 1;
    } else {
      expenseCatMap.set(catDef.id, {
        label: catDef.label,
        group: catDef.group,
        total: cost,
        count: 1,
      });
    }

    const itemDisc = po.total_item_discount ?? 0;
    const mktVoucher = po.marketplace_voucher_discount ?? 0;
    const ship = po.shipping_cost ?? 0;
    const fee = po.service_fee ?? 0;
    totalMarketplaceDiscounts += itemDisc + mktVoucher;
    totalShippingAndFees += ship + fee;

    for (const item of po.items) {
      if (item.inventory_item_id) {
        inboundByItem.set(
          item.inventory_item_id,
          (inboundByItem.get(item.inventory_item_id) ?? 0) + item.quantity
        );
      }
    }

    const paymentStatus = resolvePurchasePaymentStatus(po);
    const paymentSource = resolvePurchasePaymentSource(po);

    return {
      'Tanggal & Jam': formatDateTimeId(po.purchase_date),
      'No. Invoice': po.invoice_number,
      Channel:
        po.purchase_channel === 'marketplace'
          ? `Marketplace (${po.marketplace_name || 'Online'})`
          : 'Offline',
      Kategori: getExpenseCategoryLabel(po.expense_category),
      Kelompok: catDef.group === 'stock_asset' ? 'Stok & Aset' : 'Operasional',
      'Supplier / Penerima': po.supplier_name,
      'Status Bayar': getPaymentStatusLabel(paymentStatus),
      'Sumber Dana': getFundingSourceLabel(paymentSource),
      'Dibayarkan Oleh':
        po.paid_by_name?.trim() || (paymentStatus === 'paid' ? po.purchased_by_name : '-'),
      'Subtotal Bruto (Rp)': po.subtotal_before_discount ?? cost,
      'Diskon Produk (Rp)': itemDisc,
      'Voucher Marketplace (Rp)': mktVoucher,
      'Ongkir + Biaya Layanan (Rp)': ship + fee,
      'Total Netto (Rp)': cost,
    };
  });

  const operationalExpenseBreakdown: MonthlyExpenseCategoryItem[] = Array.from(
    expenseCatMap.entries()
  )
    .filter(([, stat]) => stat.group === 'operational')
    .map(([categoryId, stat]) => ({
      categoryId,
      label: stat.label,
      group: stat.group,
      total: stat.total,
      count: stat.count,
      sharePercent:
        operationalExpenseNet > 0
          ? Number(((stat.total / operationalExpenseNet) * 100).toFixed(1))
          : 0,
    }))
    .sort((a, b) => b.total - a.total);

  const stockExpenseBreakdown: MonthlyExpenseCategoryItem[] = Array.from(expenseCatMap.entries())
    .filter(([, stat]) => stat.group === 'stock_asset')
    .map(([categoryId, stat]) => ({
      categoryId,
      label: stat.label,
      group: stat.group,
      total: stat.total,
      count: stat.count,
      sharePercent:
        stockPurchaseNet > 0 ? Number(((stat.total / stockPurchaseNet) * 100).toFixed(1)) : 0,
    }))
    .sort((a, b) => b.total - a.total);

  const tempoSummary = calculateTempoPayablesSummary(monthPurchases);
  const fundingSummary = calculateFundingSourceSummary(monthPurchases);
  const fundingSourceBreakdown: MonthlyFundingSourceItem[] = fundingSummary.ordered.map((b) => ({
    source: b.source,
    label: b.label,
    total: b.total,
    count: b.count,
    unpaidTotal: b.unpaidTotal,
  }));

  // Petty Cash in month
  const pettyCashSummary = calculateMonthlyPettyCashSummary({
    yearMonth,
    transactions: pettyCashTransactions,
  });

  // Employee Meal & Drink Allowances in month (allowanceSummary sudah dihitung di atas)
  const allowanceRows: Array<Record<string, string | number>> = allowanceSummary.filteredLogs.map(
    (log) => ({
      'Tanggal & Jam': formatDateTimeId(log.consumed_at),
      'Nama Karyawan': log.employee_name,
      Jenis: log.category_kind === 'food' ? 'Makanan' : 'Minuman',
      Menu: log.menu_name,
      Qty: log.quantity,
      'HPP / Porsi (Rp)': log.unit_hpp,
      'Total Biaya HPP (Rp)': log.total_hpp,
      'Nilai Harga Jual (Rp)': log.selling_price_value,
      'Dicatat Oleh': log.recorded_by_name,
      Catatan: log.notes || '-',
    })
  );

  // Store Net Profit & Store Profit Margin
  const totalOperatingExpensesAll =
    operationalExpenseNet + pettyCashSummary.totalExpense + allowanceSummary.totalHppCost;
  const operatingNetProfit = Math.round(
    totalOperatingRevenue - soldHppCost - totalOperatingExpensesAll
  );
  const netProfitMarginPercent =
    totalOperatingRevenue > 0
      ? Number(((operatingNetProfit / totalOperatingRevenue) * 100).toFixed(1))
      : 0;

  // Cash Flow: hanya pembelian yang sudah dibayar + pengeluaran petty cash riil.
  // Tanggal yang dipakai adalah `paid_at` (bulan uang keluar), fallback `purchase_date`
  // untuk data lama. Pembelian tempo yang belum lunas tidak mengurangi kas sama sekali.
  const totalPaidPurchaseNet = purchases.reduce((sum, po) => {
    if (isPettyCashLinkedPurchase(po)) return sum;
    if (resolvePurchasePaymentStatus(po) !== 'paid') return sum;
    if (!isIsoDateInRange(po.paid_at || po.purchase_date, startDate, endDate)) return sum;
    return sum + Math.max(0, Math.round(Number(po.total_cost) || 0));
  }, 0);
  const totalCashOutflow = totalPaidPurchaseNet + pettyCashSummary.totalExpense;
  const estimatedNetCashFlow = Math.round(totalCashInflow - totalCashOutflow);

  // Stock & Opname in month
  const monthOpname = opnameLogs.filter((log) =>
    isIsoDateInRange(log.completed_at, startDate, endDate)
  );
  const opnameVarByItem = new Map<string, number>();
  let opnameDiscrepancyCount = 0;
  let opnameVarianceValue = 0;

  for (const log of monthOpname) {
    opnameDiscrepancyCount += log.discrepancy_count;
    for (const detail of log.details ?? []) {
      opnameVarByItem.set(
        detail.inventory_item_id,
        (opnameVarByItem.get(detail.inventory_item_id) ?? 0) + detail.variance
      );
      opnameVarianceValue += Math.round(detail.variance * detail.unit_price);
    }
  }

  let lowStockCount = 0;
  const stockRows: Array<Record<string, string | number>> = inventory.map((inv) => {
    const isLow = inv.category_type !== 'asset' && inv.current_stock <= inv.min_stock_threshold;
    if (isLow) lowStockCount += 1;
    const val = computeSafeInventoryItemValuation(inv, purchases);
    return {
      SKU: inv.sku,
      'Nama Item': inv.name,
      Kategori: formatInventoryCategoryLabel(inv.category_type),
      Satuan: inv.unit,
      'Stok Akhir Saat Ini': inv.current_stock,
      'Batas Min': inv.min_stock_threshold,
      Status:
        inv.category_type === 'asset'
          ? inv.asset_condition || 'Baik'
          : inv.current_stock <= 0
            ? 'HABIS'
            : isLow
              ? 'Menipis'
              : 'Aman',
      'Harga Beli / Satuan (Rp)': inv.last_purchase_price,
      'Valuasi Stok (Rp)': val,
      'Restock Bulan Ini': inboundByItem.get(inv.id) ?? 0,
      'Selisih Opname Bulan Ini': opnameVarByItem.get(inv.id) ?? 0,
    };
  });
  const totalStockValuation = calculateFinanceGroundedValuation(
    purchases,
    inventory
  ).totalInventoryValuation;

  const metrics: MonthlyOwnerReportMetrics = {
    yearMonth,
    monthLabel,
    completedOrderCount: completedOrders.length,
    cancelledOrderCount: cancelledOrders.length,
    grossSales,
    memberDiscounts,
    voucherDiscounts,
    taxCollected,
    netSalesRevenue,
    posSalesExTax,
    nonSalesOperatingIncome,
    capitalInjectionIncome,
    nonSalesIncomeCount: monthIncomes.length,
    totalOperatingRevenue,
    totalCashInflow,
    soldHppCost,
    foodCostPercent,
    grossProfit,
    grossMarginPercent,
    cashRevenue,
    qrisRevenue,
    debitRevenue,
    purchaseCount: monthPurchases.length,
    totalPurchaseNet,
    rawMaterialPurchaseNet,
    packagingPurchaseNet,
    assetPurchaseNet,
    stockPurchaseNet,
    operationalExpenseNet,
    operationalExpenseBreakdown,
    stockExpenseBreakdown,
    fundingSourceBreakdown,
    unpaidExpenseTotal: tempoSummary.unpaidTotal,
    unpaidExpenseCount: tempoSummary.unpaidCount,
    totalMarketplaceDiscounts,
    totalShippingAndFees,
    pettyCashOpeningBalance: pettyCashSummary.openingBalance,
    pettyCashTopUp: pettyCashSummary.totalTopUp,
    pettyCashShiftOpening: pettyCashSummary.shiftOpeningTotal,
    pettyCashExpenseTotal: pettyCashSummary.totalExpense,
    pettyCashExpenseCount: pettyCashSummary.expenseCount,
    pettyCashRemainingBalance: pettyCashSummary.remainingBalance,
    pettyCashUsagePercent: pettyCashSummary.usagePercent,
    pettyCashWeeklyBreakdown: pettyCashSummary.weeklyBreakdown,
    pettyCashCategoryBreakdown: pettyCashSummary.categoryBreakdown,
    employeeAllowanceCount: allowanceSummary.totalClaims,
    employeeAllowanceHppCost: allowanceSummary.totalHppCost,
    totalOperatingExpensesAll,
    operatingNetProfit,
    netProfitMarginPercent,
    totalCashOutflow,
    estimatedNetCashFlow,
    totalInventoryItems: inventory.length,
    lowStockCount,
    totalStockValuation,
    opnameSessionCount: monthOpname.length,
    opnameDiscrepancyCount,
    opnameVarianceValue,
  };

  const summaryRows: Array<Record<string, string | number>> = [
    { Bagian: 'IDENTITAS', Keterangan: 'Nama Coffee Shop', Nilai: shopName || 'BrewFlow Coffee' },
    { Bagian: 'IDENTITAS', Keterangan: 'Periode Laporan Bulanan', Nilai: monthLabel },
    { Bagian: 'PENDAPATAN', Keterangan: 'Transaksi Selesai', Nilai: completedOrders.length },
    { Bagian: 'PENDAPATAN', Keterangan: 'Transaksi Dibatalkan', Nilai: cancelledOrders.length },
    { Bagian: 'PENDAPATAN', Keterangan: 'Penjualan Kotor / Subtotal (Rp)', Nilai: grossSales },
    { Bagian: 'PENDAPATAN', Keterangan: 'Diskon Member (Rp)', Nilai: memberDiscounts },
    { Bagian: 'PENDAPATAN', Keterangan: 'Diskon Voucher Promo (Rp)', Nilai: voucherDiscounts },
    { Bagian: 'PENDAPATAN', Keterangan: 'Pajak Terkumpul (Rp)', Nilai: taxCollected },
    { Bagian: 'PENDAPATAN', Keterangan: 'Omzet Penjualan Netto Termasuk Pajak (Rp)', Nilai: netSalesRevenue },
    { Bagian: 'PENDAPATAN', Keterangan: 'Pendapatan Penjualan Bersih Ex-Pajak (Rp)', Nilai: posSalesExTax },
    { Bagian: 'PENDAPATAN', Keterangan: 'Pemasukan Non-Penjualan Operasional (Rp)', Nilai: nonSalesOperatingIncome },
    { Bagian: 'PENDAPATAN', Keterangan: 'TOTAL PENDAPATAN OPERASIONAL STORE (Rp)', Nilai: totalOperatingRevenue },
    { Bagian: 'PENDAPATAN', Keterangan: 'Suntikan Modal / Investor (Non-P&L) (Rp)', Nilai: capitalInjectionIncome },
    { Bagian: 'METODE BAYAR POS', Keterangan: 'Omzet Tunai (Rp)', Nilai: cashRevenue },
    { Bagian: 'METODE BAYAR POS', Keterangan: 'Omzet QRIS (Rp)', Nilai: qrisRevenue },
    { Bagian: 'METODE BAYAR POS', Keterangan: 'Omzet Kartu Debit (Rp)', Nilai: debitRevenue },
    { Bagian: 'LABA KOTOR', Keterangan: 'Total HPP Penjualan Terjual (Rp)', Nilai: soldHppCost },
    { Bagian: 'LABA KOTOR', Keterangan: 'Rasio Food/Beverage Cost (%)', Nilai: `${foodCostPercent}%` },
    { Bagian: 'LABA KOTOR', Keterangan: 'Laba Kotor Penjualan (Rp)', Nilai: grossProfit },
    { Bagian: 'LABA KOTOR', Keterangan: 'Margin Laba Kotor (%)', Nilai: `${grossMarginPercent}%` },
    { Bagian: 'BEBAN OPERASIONAL', Keterangan: 'Pengeluaran Operasional Lainnya (Gaji, Sewa, Utilitas, dll.) (Rp)', Nilai: operationalExpenseNet },
    ...operationalExpenseBreakdown.map((item) => ({
      Bagian: 'BEBAN OPERASIONAL',
      Keterangan: `  • ${item.label} (${item.count}x) (Rp)`,
      Nilai: item.total,
    })),
    { Bagian: 'PETTY CASH', Keterangan: 'Saldo Awal / Saldo Berjalan Sebelum Bulan Ini (Rp)', Nilai: pettyCashSummary.openingBalance },
    { Bagian: 'PETTY CASH', Keterangan: 'Total Penambahan Saldo / Top-Up Termasuk Modal Awal Shift (Rp)', Nilai: pettyCashSummary.totalTopUp },
    { Bagian: 'PETTY CASH', Keterangan: '  Termasuk Modal Awal Buka Shift (Rp)', Nilai: pettyCashSummary.shiftOpeningTotal },
    { Bagian: 'PETTY CASH', Keterangan: 'Total Penggunaan Petty Cash Bulanan (Rp)', Nilai: pettyCashSummary.totalExpense },
    { Bagian: 'PETTY CASH', Keterangan: 'Jumlah Transaksi Pengeluaran Petty Cash', Nilai: pettyCashSummary.expenseCount },
    { Bagian: 'PETTY CASH', Keterangan: 'Sisa Saldo Berjalan Petty Cash (Rp)', Nilai: pettyCashSummary.remainingBalance },
    { Bagian: 'JATAH KARYAWAN', Keterangan: 'Jumlah Klaim Jatah Makan & Minum', Nilai: allowanceSummary.totalClaims },
    { Bagian: 'JATAH KARYAWAN', Keterangan: 'Total Beban HPP Jatah Karyawan (Rp)', Nilai: allowanceSummary.totalHppCost },
    { Bagian: 'LABA BERSIH STORE', Keterangan: 'Total Seluruh Beban Operasional (Ops + Petty Cash + Jatah HPP) (Rp)', Nilai: totalOperatingExpensesAll },
    { Bagian: 'LABA BERSIH STORE', Keterangan: 'LABA BERSIH OPERASIONAL STORE (NET PROFIT) (Rp)', Nilai: operatingNetProfit },
    { Bagian: 'LABA BERSIH STORE', Keterangan: 'MARGIN KEUNTUNGAN BERSIH STORE (NET MARGIN) (%)', Nilai: `${netProfitMarginPercent}%` },
    { Bagian: 'BELANJA STOK & ASET', Keterangan: 'Jumlah Transaksi Pembelian & Pengeluaran', Nilai: monthPurchases.length },
    { Bagian: 'BELANJA STOK & ASET', Keterangan: 'Pembelian Bahan Baku (Rp)', Nilai: rawMaterialPurchaseNet },
    { Bagian: 'BELANJA STOK & ASET', Keterangan: 'Pembelian Kemasan & Perlengkapan (Rp)', Nilai: packagingPurchaseNet },
    { Bagian: 'BELANJA STOK & ASET', Keterangan: 'Pembelian Asset Coffee Shop (Rp)', Nilai: assetPurchaseNet },
    { Bagian: 'BELANJA STOK & ASET', Keterangan: 'Penghematan Diskon & Voucher Marketplace (Rp)', Nilai: totalMarketplaceDiscounts },
    { Bagian: 'BELANJA STOK & ASET', Keterangan: 'Ongkir & Biaya Layanan Marketplace (Rp)', Nilai: totalShippingAndFees },
    { Bagian: 'BELANJA STOK & ASET', Keterangan: 'Pengeluaran Belum Dibayar / Tempo (Rp)', Nilai: tempoSummary.unpaidTotal },
    ...fundingSourceBreakdown.map((f) => ({
      Bagian: 'SUMBER DANA',
      Keterangan: `${f.label} (${f.count} transaksi) (Rp)`,
      Nilai: f.total,
    })),
    { Bagian: 'ARUS KAS', Keterangan: 'Total Kas Masuk Bulanan (Rp)', Nilai: totalCashInflow },
    { Bagian: 'ARUS KAS', Keterangan: 'Total Kas Keluar Bulanan (Pembelian + Operasional + Petty Cash) (Rp)', Nilai: totalCashOutflow },
    { Bagian: 'ARUS KAS', Keterangan: 'ARUS KAS BERSIH BULANAN (NET CASH FLOW) (Rp)', Nilai: estimatedNetCashFlow },
    { Bagian: 'STOK COFFEE SHOP', Keterangan: 'Total SKU / Item Inventori', Nilai: inventory.length },
    { Bagian: 'STOK COFFEE SHOP', Keterangan: 'Item Stok Menipis / Habis', Nilai: lowStockCount },
    { Bagian: 'STOK COFFEE SHOP', Keterangan: 'Total Valuasi Stok & Aset Saat Ini (Rp)', Nilai: totalStockValuation },
    { Bagian: 'STOK COFFEE SHOP', Keterangan: 'Sesi Stock Opname Bulan Ini', Nilai: monthOpname.length },
    { Bagian: 'STOK COFFEE SHOP', Keterangan: 'Nilai Selisih Stock Opname (Rp)', Nilai: opnameVarianceValue },
  ];

  // Operational Expenses & Funding breakdown sheet
  const operationalExpenseRows: Array<Record<string, string | number>> = [
    ...operationalExpenseBreakdown.map((item) => ({
      Kelompok: 'Beban Operasional',
      Kategori: item.label,
      'Jumlah Transaksi': item.count,
      'Total Nominal (Rp)': item.total,
      'Porsi (%)': `${item.sharePercent}%`,
    })),
    {
      Kelompok: 'Petty Cash (Kas Kecil)',
      Kategori: 'Penggunaan Petty Cash Bulanan',
      'Jumlah Transaksi': pettyCashSummary.expenseCount,
      'Total Nominal (Rp)': pettyCashSummary.totalExpense,
      'Porsi (%)':
        totalOperatingExpensesAll > 0
          ? `${Number(((pettyCashSummary.totalExpense / totalOperatingExpensesAll) * 100).toFixed(1))}%`
          : '0%',
    },
    {
      Kelompok: 'Jatah Karyawan',
      Kategori: 'Beban HPP Jatah Makan/Minum Karyawan',
      'Jumlah Transaksi': allowanceSummary.totalClaims,
      'Total Nominal (Rp)': allowanceSummary.totalHppCost,
      'Porsi (%)':
        totalOperatingExpensesAll > 0
          ? `${Number(((allowanceSummary.totalHppCost / totalOperatingExpensesAll) * 100).toFixed(1))}%`
          : '0%',
    },
    ...stockExpenseBreakdown.map((item) => ({
      Kelompok: 'Belanja Stok & Aset',
      Kategori: item.label,
      'Jumlah Transaksi': item.count,
      'Total Nominal (Rp)': item.total,
      'Porsi (%)': `${item.sharePercent}%`,
    })),
  ];

  // Monthly Petty Cash sheet (Weekly summary + transactions)
  const pettyCashRows: Array<Record<string, string | number>> = [
    ...pettyCashSummary.weeklyBreakdown.map((wk) => ({
      Bagian: `Rekap Minggu ${wk.weekNumber}`,
      'Tanggal / Periode': wk.periodLabel,
      'No. Ref': '-',
      Jenis: 'Rekap Mingguan (Saldo Berjalan)',
      Kategori: '-',
      'Deskripsi / Keperluan': `Saldo Awal Rp ${wk.openingBalance.toLocaleString('id-ID')} · Penambahan Rp ${wk.totalTopUp.toLocaleString('id-ID')} (Modal Awal Shift Rp ${wk.shiftOpeningTotal.toLocaleString('id-ID')}) · Sisa Rp ${wk.remainingBalance.toLocaleString('id-ID')}`,
      'Nominal (Rp)': wk.totalExpense,
      'Kasir / Pencatat': '-',
      Catatan: `${wk.expenseCount} pengeluaran (${wk.usagePercent}% dari dana tersedia)`,
    })),
    ...pettyCashSummary.transactions.map((tx) => {
      const isShiftOpening = isShiftOpeningPettyCashTransaction(tx);
      return {
        Bagian: 'Detail Transaksi',
        'Tanggal / Periode': formatDateTimeId(tx.transaction_date),
        'No. Ref': tx.reference_number,
        Jenis:
          tx.entry_type === 'topup'
            ? isShiftOpening
              ? 'Modal Awal Shift'
              : 'Top-Up / Isi Ulang'
            : 'Pengeluaran Petty Cash',
        Kategori:
          tx.entry_type === 'topup'
            ? isShiftOpening
              ? 'Modal Awal Buka Shift'
              : 'Isi Ulang Kas Kecil'
            : getPettyCashCategoryLabel(tx.category),
        'Deskripsi / Keperluan': tx.recipient ? `${tx.title} (${tx.recipient})` : tx.title,
        'Nominal (Rp)': tx.amount,
        'Kasir / Pencatat': tx.recorded_by_name,
        Catatan: tx.notes || tx.receipt_note || '-',
      };
    }),
  ];

  const payload: ExcelExportPayload = {
    fileName: `${sanitizeFilePrefix(shopName)}_Laporan_Bulanan_${yearMonth}.xlsx`,
    sheets: [
      { name: 'Ringkasan & Laba Rugi', rows: summaryRows },
      { name: 'Pengeluaran Operasional', rows: operationalExpenseRows },
      { name: 'Petty Cash Bulanan', rows: pettyCashRows },
      { name: 'Rincian Penjualan', rows: salesRows },
      { name: 'Rincian Pembelian', rows: purchaseRows },
      { name: 'Laporan Stok & Opname', rows: stockRows },
      { name: 'Jatah Karyawan', rows: allowanceRows },
    ],
    recordCount:
      completedOrders.length +
      monthPurchases.length +
      pettyCashSummary.transactions.length +
      inventory.length,
    summaryText: `${completedOrders.length} penjualan · ${monthPurchases.length} pembelian/ops · ${pettyCashSummary.expenseCount} petty cash · margin bersih ${netProfitMarginPercent}%`,
  };

  return { metrics, payload };
}

// ============================================================================
// WORKBOOK (.xlsx) & CSV (.csv) GENERATORS + BROWSER DOWNLOADS
// ============================================================================
export function createExcelWorkbook(payload: ExcelExportPayload): Uint8Array {
  return buildXlsxBytes(
    payload.sheets.map((sheet) => ({
      name: sanitizeSheetName(sheet.name),
      rows:
        sheet.rows.length > 0
          ? sheet.rows
          : [{ Info: 'Tidak ada data pada periode yang dipilih.' }],
    }))
  );
}

function escapeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  const str = typeof value === 'number' ? String(value) : sanitizeSpreadsheetText(String(value));
  if (/[",\r\n]/.test(str)) {
    return `"${str.replaceAll('"', '""')}"`;
  }
  return str;
}

/**
 * Serializes an ExcelExportPayload into an RFC-4180 UTF-8 CSV string (with BOM)
 * with built-in spreadsheet formula-injection neutralization.
 * When `sheetIndex` is provided, exports only that single sheet; otherwise exports
 * all sheets separated by clear section headers so no data is lost.
 */
export function createCsvContent(payload: ExcelExportPayload, sheetIndex?: number): string {
  const targetSheets =
    typeof sheetIndex === 'number' && payload.sheets[sheetIndex]
      ? [payload.sheets[sheetIndex]]
      : payload.sheets;

  const sections: string[] = [];

  for (const sheet of targetSheets) {
    const lines: string[] = [];
    if (targetSheets.length > 1) {
      lines.push(escapeCsvCell(`=== ${sheet.name.toUpperCase()} ===`));
    }
    const rows =
      sheet.rows.length > 0 ? sheet.rows : [{ Info: 'Tidak ada data pada periode yang dipilih.' }];
    const headers = Object.keys(rows[0]);
    lines.push(headers.map((h) => escapeCsvCell(h)).join(','));
    for (const row of rows) {
      lines.push(headers.map((h) => escapeCsvCell(row[h])).join(','));
    }
    sections.push(lines.join('\r\n'));
  }

  return `\uFEFF${sections.join('\r\n\r\n')}\r\n`;
}

export function getCsvFileName(xlsxFileName: string): string {
  return xlsxFileName.replace(/\.xlsx$/i, '.csv');
}

export function downloadExcelWorkbook(payload: ExcelExportPayload): void {
  const bytes = createExcelWorkbook(payload);
  const blob = new Blob([bytes.buffer as ArrayBuffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = payload.fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadCsvFile(payload: ExcelExportPayload, sheetIndex?: number): string {
  const csvContent = createCsvContent(payload, sheetIndex);
  const fileName = getCsvFileName(payload.fileName);
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return fileName;
}
