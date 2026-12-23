import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Banknote,
  BellRing,
  Building2,
  CalendarClock,
  CheckCircle2,
  Clock,
  FileSpreadsheet,
  Filter,
  History,
  LayoutDashboard,
  MessageCircle,
  Pencil,
  Plus,
  ReceiptText,
  RefreshCw,
  Scale,
  Search,
  ShoppingBag,
  ShoppingCart,
  Store,
  Tag,
  Trash2,
  User,
  Wallet,
  X,
} from 'lucide-react';
import { ConfirmDialog } from '../components/common/ConfirmDialog';
import { DataTablePagination } from '../components/common/DataTablePagination';
import { ExcelImportModal } from '../components/common/ExcelImportModal';
import { ModalPortal } from '../components/common/ModalPortal';
import { ModuleRefreshButton } from '../components/common/ModuleRefreshButton';
import { PeriodicExcelExport } from '../components/common/PeriodicExcelExport';
import { OwnerMonthlyReportModal } from '../components/dashboard/OwnerMonthlyReportModal';
import { FinanceActivityLogSection } from '../components/finance/FinanceActivityLogSection';
import { FinanceDashboardSection } from '../components/finance/FinanceDashboardSection';
import { EditPurchaseModal } from '../components/finance/FinanceEditModals';
import { FinanceIncomeSection } from '../components/finance/FinanceIncomeSection';
import { FinancePettyCashConfirmationSection } from '../components/finance/FinancePettyCashConfirmationSection';
import { PurchaseUnitConversionModal } from '../components/finance/PurchaseUnitConversionModal';
import { TempoSettlementModal } from '../components/finance/TempoSettlementModal';
import { useAuth } from '../context/AuthContext';
import { useStore } from '../context/StoreContext';
import type {
  ExpenseCategoryId,
  ExpenseFundingSource,
  ExpensePayeeType,
  ExpensePaymentMethod,
  ExpensePaymentStatus,
  ExpensePaymentTerm,
  FinanceAuditActor,
  InventoryItem,
  ItemCategoryType,
  PurchaseChannel,
  PurchaseItemRecord,
  PurchaseRecord,
} from '../types';
import { buildFinanceExcelData } from '../utils/excelExport';
import {
  EXPENSE_CATEGORIES,
  getDefaultExpenseCategoryForInventory,
  getExpenseCategory,
  getExpenseCategoryLabel,
  getInventoryTypeForExpenseCategory,
  isInventoryLinkedExpenseCategory,
} from '../utils/expenseCategories';
import {
  EXPENSE_FUNDING_SOURCES,
  buildDueDateOffset,
  calculateFundingSourceSummary,
  calculateTempoPayablesSummary,
  evaluateTempoDueStatus,
  formatDueDateShort,
  getFundingSourceLabel,
  getPayeeTypeLabel,
  getPaymentStatusLabel,
  getPaymentTermLabel,
  matchesExpenseStatusFilter,
  resolvePurchasePayeeType,
  resolvePurchasePaymentSource,
  resolvePurchasePaymentStatus,
  resolvePurchasePaymentTerm,
  type ExpenseStatusFilterOption,
} from '../utils/expenseTempo';
import {
  calculateFinanceDashboardMetrics,
  type FinancePeriodPreset,
} from '../utils/financeAnalytics';
import { formatDateTime, formatRupiah } from '../utils/format';
import {
  findExactInventoryDuplicate,
  findSimilarInventoryItems,
} from '../utils/inventoryDuplicates';
import {
  buildVendorOrderMessage,
  buildVendorWhatsAppUrl,
} from '../utils/operationalNotifications';
import { canEditFinanceRecords, canViewFinancialProfit } from '../utils/rbac';
import { DEFAULT_PAGE_SIZE, paginateItems } from '../utils/pagination';
import {
  buildPurchaseDateIso,
  calculateInvoiceBreakdown,
  getDefaultPackageLabelForUnit,
  getDefaultPackageSizeForUnit,
  getLocalDateInputValue,
  MARKETPLACE_PLATFORMS,
  toPurchaseItemRecords,
} from '../utils/purchaseCalculations';
import {
  getSmartDefaultPackageSizeForItem,
  hasPurchaseItemConversion,
  scanPurchasesForUnitConversion,
} from '../utils/purchaseUnitConversion';
import { SearchableSelect } from '../components/common/SearchableSelect';
import { summarizePettyCashApprovals } from '../utils/pettyCash';

const OTHER_INVENTORY_VALUE = '__other__';

const INVENTORY_CATEGORY_OPTIONS: Array<{ id: ItemCategoryType; label: string; defaultUnit: string }> = [
  { id: 'raw_material', label: 'Bahan Baku', defaultUnit: 'gr' },
  { id: 'packaging', label: 'Kemasan', defaultUnit: 'pcs' },
  { id: 'asset', label: 'Aset Coffee Shop', defaultUnit: 'unit' },
  { id: 'operational', label: 'Operasional & Lainnya', defaultUnit: 'pcs' },
];

function getDefaultUnitForInventoryCategory(cat: ItemCategoryType): string {
  return INVENTORY_CATEGORY_OPTIONS.find((opt) => opt.id === cat)?.defaultUnit ?? 'pcs';
}

function getInventoryCategoryLabel(cat: ItemCategoryType): string {
  return INVENTORY_CATEGORY_OPTIONS.find((opt) => opt.id === cat)?.label ?? 'Bahan Baku';
}

interface DraftPurchaseLine {
  rowId: string;
  mode: 'inventory' | 'custom';
  inventory_item_id: string;
  new_item_name: string;
  new_item_unit: string;
  new_item_sku: string;
  new_item_min_stock: string;
  new_item_category: ItemCategoryType;
  custom_name: string;
  custom_unit: string;
  /** Used for custom (non-inventory) expense lines */
  quantity: string;
  unit_price: string;
  /** Invoice-based fields for inventory purchases (auto-split into base gramasi/ml & HPP) */
  package_count: string;
  package_size: string;
  package_label: string;
  invoice_line_price: string;
  item_discount: string;
}

const PAYMENT_METHOD_LABELS: Record<ExpensePaymentMethod, string> = {
  transfer: 'Transfer Bank',
  cash: 'Tunai / Kas Kedai',
  qris: 'QRIS',
  debit: 'Kartu Debit',
};

const FUNDING_SOURCE_BADGE_STYLES: Record<ExpenseFundingSource, string> = {
  kas_cafe: 'border-[#E5E7EB] bg-[#F4F6F5] text-[#374151]',
  dana_talang: 'border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]',
  owner_lain: 'border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]',
  keuntungan_cafe: 'border-[#A7F3D0] bg-[#E6F5EE] text-[#0E7A45]',
};

export function PurchasingPage() {
  const { user, authMode } = useAuth();
  const {
    orders,
    menus,
    inventory,
    purchases,
    employees,
    financeIncomes,
    financeActivityLogs,
    pettyCashTransactions,
    confirmPettyCashTransaction,
    employeeAllowances,
    vendors,
    restockRequests,
    prefilledPurchaseVendorId,
    setPrefilledPurchaseVendorId,
    updateRestockRequestStatus,
    deleteRestockRequest,
    deleteAllRestockRequests,
    settings,
    addInventoryItem,
    createPurchase,
    updatePurchase,
    updatePurchasePaymentStatus,
    applyPurchaseUnitConversions,
    deletePurchase,
    addFinanceIncome,
    updateFinanceIncome,
    deleteFinanceIncome,
    unlinkedFinanceInventorySummary,
    syncPurchasesToInventory,
  } = useStore();
  const liveSupabaseEnabled = authMode === 'supabase';
  const [syncingFinanceToInventory, setSyncingFinanceToInventory] = useState(false);
  const [unitConversionModalOpen, setUnitConversionModalOpen] = useState(false);
  const [pendingDeleteRestock, setPendingDeleteRestock] = useState<
    | { mode: 'single'; id: string; itemName: string }
    | { mode: 'all'; ids: string[]; count: number }
    | null
  >(null);
  const [deletingRestockId, setDeletingRestockId] = useState<string | null>(null);
  const unitConversionScan = useMemo(
    () => scanPurchasesForUnitConversion(purchases, inventory, menus),
    [purchases, inventory, menus]
  );
  const isOwner = user ? canViewFinancialProfit(user.role) : false;
  const canEditFinance = user ? canEditFinanceRecords(user.role) : false;
  const auditActor: FinanceAuditActor = useMemo(
    () => ({
      id: user?.id ?? 'unknown',
      name: user?.full_name ?? 'Pengguna',
      role: user?.role ?? 'cashier',
    }),
    [user]
  );

  const [activeTab, setActiveTab] = useState<
    'dashboard' | 'income' | 'purchasing' | 'petty_cash' | 'activity'
  >('dashboard');
  const pettyCashApprovalSummary = useMemo(
    () => summarizePettyCashApprovals(pettyCashTransactions),
    [pettyCashTransactions]
  );
  const [financePeriodPreset, setFinancePeriodPreset] = useState<FinancePeriodPreset>('month');
  const [financeCustomMonth, setFinanceCustomMonth] = useState<string>(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  });

  const financeMetrics = useMemo(
    () =>
      calculateFinanceDashboardMetrics({
        orders,
        purchases,
        financeIncomes,
        inventory,
        menus,
        employeeAllowances,
        pettyCashTransactions,
        periodFilter: {
          preset: financePeriodPreset,
          customMonth: financePeriodPreset === 'custom_month' ? financeCustomMonth : undefined,
        },
      }),
    [
      orders,
      purchases,
      financeIncomes,
      inventory,
      menus,
      employeeAllowances,
      pettyCashTransactions,
      financePeriodPreset,
      financeCustomMonth,
    ]
  );

  const inventoryById = useMemo(
    () => new Map(inventory.map((i) => [i.id, i])),
    [inventory]
  );

  const [expenseCategory, setExpenseCategory] =
    useState<ExpenseCategoryId>('pembelian_bahan_baku');
  const [purchaseChannel, setPurchaseChannel] = useState<PurchaseChannel>('offline');
  const [payeeType, setPayeeType] = useState<ExpensePayeeType>('supplier');
  const [paymentTerm, setPaymentTerm] = useState<ExpensePaymentTerm>('cash_immediate');
  const [initialPaymentStatus, setInitialPaymentStatus] = useState<ExpensePaymentStatus>('paid');
  const [paymentSource, setPaymentSource] = useState<ExpenseFundingSource>('kas_cafe');
  const [paidByName, setPaidByName] = useState<string>(() => user?.full_name ?? '');
  const [dueDate, setDueDate] = useState<string>(() => buildDueDateOffset(14));
  const [marketplaceName, setMarketplaceName] = useState<string>(MARKETPLACE_PLATFORMS[0]);
  const [marketplaceVoucher, setMarketplaceVoucher] = useState<string>('');
  const [shippingCost, setShippingCost] = useState<string>('');
  const [serviceFee, setServiceFee] = useState<string>('');
  const [supplierName, setSupplierName] = useState('');
  const [selectedVendorId, setSelectedVendorId] = useState<string>('');
  const [purchaseDate, setPurchaseDate] = useState<string>(() => getLocalDateInputValue());
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<ExpensePaymentMethod>('transfer');
  const [notes, setNotes] = useState('');
  const [historyCategoryFilter, setHistoryCategoryFilter] = useState<ExpenseCategoryId | 'all'>(
    'all'
  );
  const [historySearch, setHistorySearch] = useState('');
  const [historyChannelFilter, setHistoryChannelFilter] = useState<'all' | PurchaseChannel>('all');
  const [historyPaymentFilter, setHistoryPaymentFilter] = useState<'all' | ExpensePaymentMethod>(
    'all'
  );
  const [historyStatusFilter, setHistoryStatusFilter] = useState<ExpenseStatusFilterOption>('all');
  const [historyFundingSourceFilter, setHistoryFundingSourceFilter] = useState<
    'all' | ExpenseFundingSource
  >('all');
  const [historyPayeeFilter, setHistoryPayeeFilter] = useState<'all' | ExpensePayeeType>('all');
  const [historyPage, setHistoryPage] = useState(1);
  const [historyPageSize, setHistoryPageSize] = useState(DEFAULT_PAGE_SIZE);

  useEffect(() => {
    if (user?.full_name && !paidByName) {
      setPaidByName(user.full_name);
    }
  }, [user?.full_name, paidByName]);

  const payerSuggestions = useMemo(() => {
    const names: string[] = [];
    if (user?.full_name) names.push(user.full_name);
    const activeEmps = [...employees]
      .filter((e) => e.is_active)
      .sort((a, b) => {
        const rank = (role: string) => (role === 'owner' ? 0 : role === 'manager' ? 1 : 2);
        return rank(a.role) - rank(b.role);
      });
    for (const emp of activeEmps) {
      if (emp.full_name) names.push(emp.full_name);
    }
    for (const po of purchases) {
      if (po.paid_by_name?.trim()) names.push(po.paid_by_name.trim());
    }
    return Array.from(new Set(names.map((n) => n.trim()).filter(Boolean)));
  }, [employees, purchases, user?.full_name]);

  const activeVendors = useMemo(
    () => vendors.filter((v) => v.is_active),
    [vendors]
  );

  const selectedVendor = useMemo(
    () => vendors.find((v) => v.id === selectedVendorId) ?? null,
    [vendors, selectedVendorId]
  );

  const openRestockRequests = useMemo(
    () => restockRequests.filter((req) => req.status !== 'completed'),
    [restockRequests]
  );

  const suggestedInventoryForCategory = useMemo(() => {
    const cat = getExpenseCategory(expenseCategory);
    const exactMatch = inventory.filter(
      (i) =>
        i.expense_category === expenseCategory ||
        i.category_type === cat.inventoryCategoryType
    );
    return exactMatch.length > 0 ? exactMatch : inventory;
  }, [inventory, expenseCategory]);

  const makeDefaultLine = (
    catId: ExpenseCategoryId,
    rowId: string,
    preferUnusedFrom?: DraftPurchaseLine[]
  ): DraftPurchaseLine => {
    const isInvLinked = isInventoryLinkedExpenseCategory(catId);
    const defaultInvCategory = getInventoryTypeForExpenseCategory(catId);
    const defaultInvUnit = getDefaultUnitForInventoryCategory(defaultInvCategory);

    if (isInvLinked) {
      const cat = getExpenseCategory(catId);
      const pool = inventory.filter(
        (i) => i.expense_category === catId || i.category_type === cat.inventoryCategoryType
      );
      const candidates = pool.length > 0 ? pool : inventory;
      const usedIds = new Set((preferUnusedFrom ?? []).map((l) => l.inventory_item_id));
      const picked = candidates.find((i) => !usedIds.has(i.id)) ?? candidates[0];
      const baseUnit = picked?.unit ?? defaultInvUnit;
      const defaultPkgSize = getDefaultPackageSizeForUnit(baseUnit);
      const defaultInvoicePrice =
        picked && picked.last_purchase_price > 0
          ? String(Math.round(picked.last_purchase_price * defaultPkgSize))
          : '';
      return {
        rowId,
        mode: 'inventory',
        inventory_item_id: picked?.id ?? OTHER_INVENTORY_VALUE,
        new_item_name: '',
        new_item_unit: defaultInvUnit,
        new_item_sku: '',
        new_item_min_stock: defaultInvCategory === 'asset' ? '0' : '10',
        new_item_category: defaultInvCategory,
        custom_name: '',
        custom_unit: baseUnit,
        quantity: '',
        unit_price: picked ? String(picked.last_purchase_price) : '',
        package_count: '1',
        package_size: String(defaultPkgSize),
        package_label: getDefaultPackageLabelForUnit(baseUnit),
        invoice_line_price: defaultInvoicePrice,
        item_discount: '',
      };
    }

    const defaultUnit =
      catId === 'gaji_karyawan'
        ? 'orang'
        : catId === 'sewa_tempat' || catId === 'listrik_air_internet' || catId === 'cicilan_pinjaman'
          ? 'bulan'
          : catId === 'perawatan_mesin' || catId === 'pajak_perizinan'
            ? 'kali'
            : 'paket';

    return {
      rowId,
      mode: 'custom',
      inventory_item_id: '',
      new_item_name: '',
      new_item_unit: defaultInvUnit,
      new_item_sku: '',
      new_item_min_stock: '0',
      new_item_category: defaultInvCategory,
      custom_name: '',
      custom_unit: defaultUnit,
      quantity: '1',
      unit_price: '',
      package_count: '1',
      package_size: '1',
      package_label: defaultUnit,
      invoice_line_price: '',
      item_discount: '',
    };
  };

  const [lines, setLines] = useState<DraftPurchaseLine[]>(() => [
    makeDefaultLine('pembelian_bahan_baku', 'line-1'),
  ]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [selectedPurchase, setSelectedPurchase] = useState<PurchaseRecord | null>(null);
  const [editingPurchase, setEditingPurchase] = useState<PurchaseRecord | null>(null);
  const [settlingPurchase, setSettlingPurchase] = useState<PurchaseRecord | null>(null);
  const [pendingDeletePurchase, setPendingDeletePurchase] = useState<PurchaseRecord | null>(null);
  const [monthlyReportOpen, setMonthlyReportOpen] = useState(false);

  const handleCategoryChange = (nextCat: ExpenseCategoryId) => {
    setExpenseCategory(nextCat);
    setLines([makeDefaultLine(nextCat, `line-${Date.now()}`)]);
    setErrorMsg(null);
  };

  useEffect(() => {
    if (!prefilledPurchaseVendorId) return;
    const vendor = vendors.find((v) => v.id === prefilledPurchaseVendorId);
    if (vendor) {
      setSelectedVendorId(vendor.id);
      setSupplierName(vendor.name);
      const mappedCategory = getDefaultExpenseCategoryForInventory(vendor.category_type);
      setExpenseCategory(mappedCategory);
      setLines([makeDefaultLine(mappedCategory, `line-vendor-${Date.now()}`)]);
      setActiveTab('purchasing');
    }
    setPrefilledPurchaseVendorId(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefilledPurchaseVendorId, vendors]);

  const handleSelectSavedVendor = (vendorId: string) => {
    setSelectedVendorId(vendorId);
    if (!vendorId) return;
    const vendor = vendors.find((v) => v.id === vendorId);
    if (!vendor) return;
    setSupplierName(vendor.name);
  };

  const handleApplyRestockRequestToForm = (requestId: string) => {
    const req = restockRequests.find((r) => r.id === requestId);
    if (!req) return;
    const inv = inventoryById.get(req.inventory_item_id);
    const targetExpenseCategory = inv
      ? inv.expense_category ?? getDefaultExpenseCategoryForInventory(inv.category_type)
      : 'pembelian_bahan_baku';

    const unitLower = req.unit.trim().toLowerCase();
    const isBulkWeightOrVol =
      (unitLower === 'gr' || unitLower === 'g' || unitLower === 'ml') &&
      req.requested_quantity >= 1000 &&
      req.requested_quantity % 500 === 0;
    const pkgSize = isBulkWeightOrVol ? 1000 : req.requested_quantity;
    const pkgCount = isBulkWeightOrVol ? req.requested_quantity / 1000 : 1;
    const estLinePrice =
      inv && inv.last_purchase_price > 0
        ? String(Math.round(inv.last_purchase_price * req.requested_quantity))
        : '';

    setExpenseCategory(targetExpenseCategory);
    setLines([
      {
        rowId: `line-restock-${Date.now()}`,
        mode: 'inventory',
        inventory_item_id: inv?.id ?? OTHER_INVENTORY_VALUE,
        new_item_name: inv ? '' : req.item_name,
        new_item_unit: req.unit,
        new_item_sku: '',
        new_item_min_stock: '10',
        new_item_category: inv?.category_type ?? 'raw_material',
        custom_name: '',
        custom_unit: req.unit,
        quantity: String(req.requested_quantity),
        unit_price: inv ? String(inv.last_purchase_price) : '',
        package_count: String(pkgCount),
        package_size: String(pkgSize),
        package_label: getDefaultPackageLabelForUnit(req.unit),
        invoice_line_price: estLinePrice,
        item_discount: '',
      },
    ]);

    // Auto-suggest matching vendor if one supplies this item or category
    const matchedVendor =
      activeVendors.find((v) =>
        v.supplied_items.some((s) =>
          req.item_name.toLowerCase().includes(s.toLowerCase()) ||
          s.toLowerCase().includes(req.item_name.toLowerCase())
        )
      ) ??
      (inv ? activeVendors.find((v) => v.category_type === inv.category_type) : undefined);

    if (matchedVendor) {
      setSelectedVendorId(matchedVendor.id);
      setSupplierName(matchedVendor.name);
    }

    setNotes(
      `Restock dari permintaan ${req.requested_by_name}${req.notes ? ` · ${req.notes}` : ''}`
    );
    setActiveTab('purchasing');
    setErrorMsg(null);
  };

  const invoiceSummary = useMemo(() => {
    const mappedLines = lines.map((line) => {
      if (line.mode === 'inventory') {
        const isOther = line.inventory_item_id === OTHER_INVENTORY_VALUE;
        const inv = !isOther ? inventoryById.get(line.inventory_item_id) : undefined;
        const unit = isOther ? line.new_item_unit.trim() || 'gr' : inv?.unit ?? 'gr';
        return {
          inventory_item_id: isOther ? null : inv?.id ?? null,
          item_name: isOther ? line.new_item_name.trim() || 'Item Baru' : inv?.name ?? 'Item',
          unit,
          package_count: Number(line.package_count) || 0,
          package_size: Number(line.package_size) || 0,
          package_label: line.package_label || getDefaultPackageLabelForUnit(unit),
          invoice_line_price: Number(line.invoice_line_price) || 0,
          item_discount: Number(line.item_discount) || 0,
        };
      }
      const qty = Number(line.quantity) || 0;
      const unitPrice = Number(line.unit_price) || 0;
      return {
        inventory_item_id: null,
        item_name: line.custom_name.trim() || 'Pengeluaran',
        unit: line.custom_unit.trim() || 'paket',
        package_count: qty,
        package_size: 1,
        package_label: line.custom_unit.trim() || 'paket',
        invoice_line_price: Math.round(qty * unitPrice),
        item_discount: Number(line.item_discount) || 0,
      };
    });

    return calculateInvoiceBreakdown({
      channel: purchaseChannel,
      marketplace_name: purchaseChannel === 'marketplace' ? marketplaceName : undefined,
      lines: mappedLines,
      marketplace_voucher_discount: Number(marketplaceVoucher) || 0,
      shipping_cost: Number(shippingCost) || 0,
      service_fee: Number(serviceFee) || 0,
    });
  }, [
    lines,
    inventoryById,
    purchaseChannel,
    marketplaceName,
    marketplaceVoucher,
    shippingCost,
    serviceFee,
  ]);

  const purchaseStats = useMemo(() => {
    let totalAll = 0;
    let totalStockAsset = 0;
    let totalOperational = 0;
    for (const po of purchases) {
      totalAll += po.total_cost;
      if (isInventoryLinkedExpenseCategory(po.expense_category)) {
        totalStockAsset += po.total_cost;
      } else {
        totalOperational += po.total_cost;
      }
    }
    return { totalAll, totalStockAsset, totalOperational };
  }, [purchases]);

  const tempoSummary = useMemo(
    () => calculateTempoPayablesSummary(purchases),
    [purchases]
  );

  const fundingSourceSummary = useMemo(
    () => calculateFundingSourceSummary(purchases),
    [purchases]
  );

  useEffect(() => {
    setHistoryPage(1);
  }, [
    historyCategoryFilter,
    historyChannelFilter,
    historyPaymentFilter,
    historyStatusFilter,
    historyFundingSourceFilter,
    historyPayeeFilter,
    historySearch,
  ]);

  const filteredPurchases = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return purchases.filter((po) => {
      if (historyCategoryFilter !== 'all' && po.expense_category !== historyCategoryFilter) {
        return false;
      }
      if (historyChannelFilter !== 'all') {
        const channel = po.purchase_channel ?? 'offline';
        if (channel !== historyChannelFilter) return false;
      }
      if (historyPaymentFilter !== 'all' && po.payment_method !== historyPaymentFilter) {
        return false;
      }
      if (!matchesExpenseStatusFilter(po, historyStatusFilter)) {
        return false;
      }
      if (
        historyFundingSourceFilter !== 'all' &&
        resolvePurchasePaymentSource(po) !== historyFundingSourceFilter
      ) {
        return false;
      }
      if (historyPayeeFilter !== 'all' && resolvePurchasePayeeType(po) !== historyPayeeFilter) {
        return false;
      }
      if (!q) return true;
      const itemNames = po.items.map((i) => i.item_name).join(' ');
      const haystack = [
        po.invoice_number,
        po.supplier_name,
        getPayeeTypeLabel(resolvePurchasePayeeType(po)),
        getPaymentTermLabel(resolvePurchasePaymentTerm(po)),
        getPaymentStatusLabel(resolvePurchasePaymentStatus(po)),
        getFundingSourceLabel(resolvePurchasePaymentSource(po)),
        po.paid_by_name ?? '',
        po.notes ?? '',
        po.settlement_notes ?? '',
        po.marketplace_name ?? '',
        po.purchased_by_name,
        getExpenseCategoryLabel(po.expense_category),
        itemNames,
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [
    purchases,
    historyCategoryFilter,
    historyChannelFilter,
    historyPaymentFilter,
    historyStatusFilter,
    historyFundingSourceFilter,
    historyPayeeFilter,
    historySearch,
  ]);

  const paginatedPurchases = useMemo(
    () => paginateItems(filteredPurchases, historyPage, historyPageSize),
    [filteredPurchases, historyPage, historyPageSize]
  );

  const hasActiveHistoryFilters = Boolean(
    historySearch.trim() ||
      historyCategoryFilter !== 'all' ||
      historyChannelFilter !== 'all' ||
      historyPaymentFilter !== 'all' ||
      historyStatusFilter !== 'all' ||
      historyFundingSourceFilter !== 'all' ||
      historyPayeeFilter !== 'all'
  );

  const handleAddLine = () => {
    setLines((prev) => [
      ...prev,
      makeDefaultLine(expenseCategory, `line-${Date.now()}-${prev.length + 1}`, prev),
    ]);
  };

  const handleUpdateLine = (
    rowId: string,
    field:
      | 'mode'
      | 'inventory_item_id'
      | 'new_item_name'
      | 'new_item_unit'
      | 'new_item_sku'
      | 'new_item_min_stock'
      | 'new_item_category'
      | 'custom_name'
      | 'custom_unit'
      | 'quantity'
      | 'unit_price'
      | 'package_count'
      | 'package_size'
      | 'package_label'
      | 'invoice_line_price'
      | 'item_discount',
    value: string
  ) => {
    setLines((prev) =>
      prev.map((line) => {
        if (line.rowId !== rowId) return line;
        if (field === 'mode') {
          const nextMode = value as 'inventory' | 'custom';
          const defaultInvCat = getInventoryTypeForExpenseCategory(expenseCategory);
          if (nextMode === 'inventory') {
            const firstInv = suggestedInventoryForCategory[0] ?? inventory[0];
            const baseUnit = firstInv?.unit ?? getDefaultUnitForInventoryCategory(defaultInvCat);
            const pkgSize = getDefaultPackageSizeForUnit(baseUnit);
            return {
              ...line,
              mode: 'inventory',
              inventory_item_id: firstInv?.id ?? OTHER_INVENTORY_VALUE,
              new_item_category: defaultInvCat,
              new_item_unit: getDefaultUnitForInventoryCategory(defaultInvCat),
              unit_price: firstInv ? String(firstInv.last_purchase_price) : line.unit_price,
              package_count: '1',
              package_size: String(pkgSize),
              package_label: getDefaultPackageLabelForUnit(baseUnit),
              invoice_line_price:
                firstInv && firstInv.last_purchase_price > 0
                  ? String(Math.round(firstInv.last_purchase_price * pkgSize))
                  : '',
            };
          }
          return {
            ...line,
            mode: 'custom',
            inventory_item_id: '',
          };
        }
        if (field === 'inventory_item_id') {
          if (value === OTHER_INVENTORY_VALUE) {
            const defaultInvCat = getInventoryTypeForExpenseCategory(expenseCategory);
            const nextUnit = line.new_item_unit || getDefaultUnitForInventoryCategory(defaultInvCat);
            const pkgSize = getDefaultPackageSizeForUnit(nextUnit);
            return {
              ...line,
              inventory_item_id: OTHER_INVENTORY_VALUE,
              new_item_category: line.new_item_category || defaultInvCat,
              new_item_unit: nextUnit,
              new_item_min_stock: defaultInvCat === 'asset' ? '0' : line.new_item_min_stock || '10',
              unit_price: '',
              package_count: '1',
              package_size: String(pkgSize),
              package_label: getDefaultPackageLabelForUnit(nextUnit),
              invoice_line_price: '',
              item_discount: '',
            };
          }
          const inv = inventoryById.get(value);
          const pkgSize = inv
            ? getSmartDefaultPackageSizeForItem(inv.name, inv.unit)
            : getDefaultPackageSizeForUnit('pcs');
          const pkgCount = Math.max(1, Number(line.package_count) || 1);
          return {
            ...line,
            inventory_item_id: value,
            unit_price: inv ? String(inv.last_purchase_price) : line.unit_price,
            package_size: String(pkgSize),
            package_label: getDefaultPackageLabelForUnit(inv?.unit ?? 'pcs'),
            invoice_line_price:
              inv && inv.last_purchase_price > 0
                ? String(Math.round(inv.last_purchase_price * pkgSize * pkgCount))
                : '',
          };
        }
        if (field === 'new_item_category') {
          const nextCat = value as ItemCategoryType;
          const nextUnit = getDefaultUnitForInventoryCategory(nextCat);
          return {
            ...line,
            new_item_category: nextCat,
            new_item_unit: nextUnit,
            new_item_min_stock: nextCat === 'asset' ? '0' : line.new_item_min_stock || '10',
            package_size: String(getDefaultPackageSizeForUnit(nextUnit)),
            package_label: getDefaultPackageLabelForUnit(nextUnit),
          };
        }
        if (field === 'new_item_unit') {
          return {
            ...line,
            new_item_unit: value,
            package_size: String(getDefaultPackageSizeForUnit(value)),
            package_label: getDefaultPackageLabelForUnit(value),
          };
        }
        return { ...line, [field]: value };
      })
    );
  };

  const handleRemoveLine = (rowId: string) => {
    if (lines.length <= 1) return;
    setLines((prev) => prev.filter((l) => l.rowId !== rowId));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    if (!purchaseDate.trim()) {
      setErrorMsg('Tanggal nota pembelian / pengeluaran wajib diisi.');
      return;
    }
    if (!supplierName.trim()) {
      setErrorMsg('Nama supplier / toko / pihak penerima wajib diisi.');
      return;
    }

    // Nomor nota harus unik: kalau dobel, laporan pengeluaran bisa terhitung dua kali
    // dan aksi hapus berbasis nomor nota berisiko menghapus lebih dari satu pembelian.
    const normalizedInvoice = invoiceNumber.trim().toUpperCase();
    if (normalizedInvoice) {
      const duplicate = purchases.find(
        (po) => po.invoice_number.trim().toUpperCase() === normalizedInvoice
      );
      if (duplicate) {
        setErrorMsg(
          `Nomor nota "${invoiceNumber.trim()}" sudah dipakai (${formatDateTime(duplicate.purchase_date)} · ${formatRupiah(duplicate.total_cost)}). Gunakan nomor nota lain atau edit data yang sudah ada.`
        );
        return;
      }
    }

    // Validate all lines upfront before mutating inventory or creating the purchase
    for (const line of lines) {
      if (line.mode === 'inventory') {
        const pkgCount = Number(line.package_count);
        const pkgSize = Number(line.package_size);
        const invPrice = Number(line.invoice_line_price);

        if (line.inventory_item_id === OTHER_INVENTORY_VALUE) {
          if (
            !line.new_item_name.trim() ||
            !line.new_item_unit.trim() ||
            !pkgCount ||
            pkgCount <= 0 ||
            !pkgSize ||
            pkgSize <= 0 ||
            !invPrice ||
            invPrice <= 0
          ) {
            setErrorMsg(
              'Untuk pilihan "Lainnya", isi nama item baru, satuan, qty kemasan (> 0), isi per kemasan (> 0), dan harga total invoice (> 0).'
            );
            return;
          }

          // Cegah duplikat persis (nama + satuan sama) yang membuat stok terpecah.
          const exactDuplicate = findExactInventoryDuplicate(
            line.new_item_name,
            line.new_item_unit,
            inventory
          );
          if (exactDuplicate) {
            setErrorMsg(
              `Item "${exactDuplicate.name}" (${exactDuplicate.unit}) sudah ada di inventori dengan stok ${exactDuplicate.current_stock} ${exactDuplicate.unit}. Pilih item tersebut pada daftar, atau ubah nama/satuan jika memang item berbeda.`
            );
            return;
          }
        } else {
          const inv = inventoryById.get(line.inventory_item_id);
          if (!inv || !pkgCount || pkgCount <= 0 || !pkgSize || pkgSize <= 0 || !invPrice || invPrice <= 0) {
            setErrorMsg(
              'Pastikan setiap baris inventori memiliki item, qty kemasan (> 0), isi/gramasi kemasan (> 0), dan harga total invoice (> 0).'
            );
            return;
          }
        }
      } else {
        const qtyNum = Number(line.quantity);
        const priceNum = Number(line.unit_price);
        if (!line.custom_name.trim() || !qtyNum || qtyNum <= 0 || !priceNum || priceNum <= 0) {
          setErrorMsg(
            'Pastikan setiap baris pengeluaran memiliki deskripsi biaya, jumlah (> 0), dan nominal (> 0).'
          );
          return;
        }
      }
    }

    if (lines.length === 0) {
      setErrorMsg('Tambahkan minimal 1 rincian pembelian atau pengeluaran.');
      return;
    }

    setSubmitting(true);
    const newlyCreatedInventoryItems: InventoryItem[] = [];
    const createdByKey = new Map<string, InventoryItem>();
    const resolvedInventoryIds: Array<string | null> = [];
    const resolvedItemNames: string[] = [];
    const resolvedUnits: string[] = [];

    for (let idx = 0; idx < lines.length; idx += 1) {
      const line = lines[idx];
      const previewLine = invoiceSummary.lines[idx];

      if (line.mode === 'inventory') {
        if (line.inventory_item_id === OTHER_INVENTORY_VALUE) {
          const cleanName = line.new_item_name.trim();
          const cleanUnit = line.new_item_unit.trim() || 'pcs';
          const targetCategory =
            line.new_item_category || getInventoryTypeForExpenseCategory(expenseCategory);
          const dedupKey = `${targetCategory}:${cleanName.toLowerCase()}`;

          let targetItem = createdByKey.get(dedupKey);
          if (!targetItem) {
            const minStockNum =
              targetCategory === 'asset' ? 0 : Math.max(0, Number(line.new_item_min_stock) || 0);
            const itemExpenseCat =
              getInventoryTypeForExpenseCategory(expenseCategory) === targetCategory
                ? expenseCategory
                : getDefaultExpenseCategoryForInventory(targetCategory);

            // Start with current_stock: 0 because createPurchase immediately adds total_base_quantity
            targetItem = await addInventoryItem({
              name: cleanName,
              sku: line.new_item_sku.trim(),
              category_type: targetCategory,
              expense_category: itemExpenseCat,
              unit: cleanUnit,
              current_stock: 0,
              min_stock_threshold: minStockNum,
              last_purchase_price: previewLine?.effective_unit_price ?? 0,
              asset_condition: targetCategory === 'asset' ? 'Baik' : undefined,
              enableSupabaseSync: liveSupabaseEnabled,
            });
            createdByKey.set(dedupKey, targetItem);
            newlyCreatedInventoryItems.push(targetItem);
          }

          resolvedInventoryIds.push(targetItem.id);
          resolvedItemNames.push(targetItem.name);
          resolvedUnits.push(targetItem.unit);
        } else {
          const inv = inventoryById.get(line.inventory_item_id)!;
          resolvedInventoryIds.push(inv.id);
          resolvedItemNames.push(inv.name);
          resolvedUnits.push(inv.unit);
        }
      } else {
        resolvedInventoryIds.push(null);
        resolvedItemNames.push(line.custom_name.trim());
        resolvedUnits.push(line.custom_unit.trim() || 'paket');
      }
    }

    const finalBreakdown = calculateInvoiceBreakdown({
      channel: purchaseChannel,
      marketplace_name: purchaseChannel === 'marketplace' ? marketplaceName : undefined,
      lines: lines.map((line, idx) =>
        line.mode === 'inventory'
          ? {
              inventory_item_id: resolvedInventoryIds[idx],
              item_name: resolvedItemNames[idx],
              unit: resolvedUnits[idx],
              package_count: Number(line.package_count) || 0,
              package_size: Number(line.package_size) || 0,
              package_label: line.package_label || getDefaultPackageLabelForUnit(resolvedUnits[idx]),
              invoice_line_price: Number(line.invoice_line_price) || 0,
              item_discount: Number(line.item_discount) || 0,
            }
          : {
              inventory_item_id: null,
              item_name: resolvedItemNames[idx],
              unit: resolvedUnits[idx],
              package_count: Number(line.quantity) || 0,
              package_size: 1,
              package_label: resolvedUnits[idx],
              invoice_line_price: Math.round(
                (Number(line.quantity) || 0) * (Number(line.unit_price) || 0)
              ),
              item_discount: Number(line.item_discount) || 0,
              skip_inventory_sync: true,
            }
      ),
      marketplace_voucher_discount: Number(marketplaceVoucher) || 0,
      shipping_cost: Number(shippingCost) || 0,
      service_fee: Number(serviceFee) || 0,
    });

    const parsedItems: PurchaseItemRecord[] = toPurchaseItemRecords(finalBreakdown);

    const { purchase } = await createPurchase({
      expense_category: expenseCategory,
      supplier_name: supplierName,
      invoice_number: invoiceNumber,
      purchase_date: buildPurchaseDateIso(purchaseDate),
      payment_method: paymentMethod,
      payment_source: paymentSource,
      payee_type: payeeType,
      payment_term: paymentTerm,
      payment_status: initialPaymentStatus,
      due_date: paymentTerm === 'tempo' ? dueDate || undefined : undefined,
      paid_by_name: paidByName.trim() || undefined,
      notes,
      purchased_by_id: user.id,
      purchased_by_name: user.full_name,
      items: parsedItems,
      extraInventoryItems: newlyCreatedInventoryItems,
      purchase_channel: finalBreakdown.channel,
      marketplace_name: finalBreakdown.marketplace_name,
      subtotal_before_discount: finalBreakdown.subtotal_before_discount,
      total_item_discount: finalBreakdown.total_item_discount,
      marketplace_voucher_discount: finalBreakdown.marketplace_voucher_discount,
      shipping_cost: finalBreakdown.shipping_cost,
      service_fee: finalBreakdown.service_fee,
      net_total_cost: finalBreakdown.net_invoice_total,
      enableSupabaseSync: liveSupabaseEnabled,
    });
    setSubmitting(false);

    const hasStockUpdates = parsedItems.some((item) => Boolean(item.inventory_item_id));
    const latestPriceById = new Map(
      parsedItems
        .filter((i): i is PurchaseItemRecord & { inventory_item_id: string } =>
          Boolean(i.inventory_item_id)
        )
        .map((item) => [item.inventory_item_id, item.unit_price])
    );

    const nextResetLine = makeDefaultLine(expenseCategory, `line-${Date.now()}`);
    if (
      nextResetLine.mode === 'inventory' &&
      nextResetLine.inventory_item_id &&
      nextResetLine.inventory_item_id !== OTHER_INVENTORY_VALUE
    ) {
      const updatedUnitPrice = latestPriceById.get(nextResetLine.inventory_item_id);
      if (updatedUnitPrice !== undefined) {
        nextResetLine.unit_price = String(updatedUnitPrice);
        const pkgSize = Number(nextResetLine.package_size) || 1;
        nextResetLine.invoice_line_price = String(Math.round(updatedUnitPrice * pkgSize));
      }
    }

    const wasUnpaid = initialPaymentStatus === 'unpaid';
    const savedDueDate = paymentTerm === 'tempo' ? dueDate : undefined;
    const savedSourceLabel = getFundingSourceLabel(paymentSource);
    const savedPayer = paidByName.trim();
    setSupplierName('');
    setSelectedVendorId('');
    setPurchaseDate(getLocalDateInputValue());
    setInvoiceNumber('');
    setNotes('');
    setMarketplaceVoucher('');
    setShippingCost('');
    setServiceFee('');
    setPaymentTerm('cash_immediate');
    setInitialPaymentStatus('paid');
    setPaymentSource('kas_cafe');
    setPaidByName(user.full_name);
    setDueDate(buildDueDateOffset(14));
    setLines([nextResetLine]);
    setErrorMsg(null);

    const discountNote =
      finalBreakdown.total_discount > 0
        ? ` (hemat diskon ${formatRupiah(finalBreakdown.total_discount)})`
        : '';
    const statusNote = wasUnpaid
      ? ` · Belum Dibayar${savedDueDate ? ` (jatuh tempo ${formatDueDateShort(savedDueDate)})` : ''} · Sumber: ${savedSourceLabel}`
      : ` · Sudah Dibayar (${savedSourceLabel}${savedPayer ? ` · oleh ${savedPayer}` : ''})`;

    if (newlyCreatedInventoryItems.length > 0) {
      const addedNames = newlyCreatedInventoryItems.map((i) => i.name).join(', ');
      setSavedMsg(
        `${getExpenseCategoryLabel(expenseCategory)} (${purchase.invoice_number} · ${formatRupiah(purchase.total_cost)}${discountNote}${statusNote}) tersimpan. ${newlyCreatedInventoryItems.length} item inventori baru (${addedNames}) otomatis ditambahkan & dipecah ke satuan stok.`
      );
    } else {
      setSavedMsg(
        hasStockUpdates
          ? `${getExpenseCategoryLabel(expenseCategory)} (${purchase.invoice_number} · ${formatRupiah(purchase.total_cost)}${discountNote}${statusNote}) tersimpan. Gramasi invoice otomatis dipecah ke stok inventori & HPP.`
          : `Pengeluaran "${getExpenseCategoryLabel(expenseCategory)}" (${purchase.invoice_number} · ${formatRupiah(purchase.total_cost)}${discountNote}${statusNote}) berhasil dicatat.`
      );
    }
    window.setTimeout(() => setSavedMsg(null), 7000);
  };

  const isCurrentCategoryStockLinked = isInventoryLinkedExpenseCategory(expenseCategory);

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-4 lg:p-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-semibold text-[#1A2E26]">Keuangan</h1>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2.5">
          <ModuleRefreshButton />
          {(user?.role === 'owner' || user?.role === 'manager') && (
            <button
              type="button"
              data-testid="finance-open-unit-conversion-btn"
              onClick={() => setUnitConversionModalOpen(true)}
              className={`inline-flex h-10 items-center gap-1.5 rounded-xl border px-3.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                unitConversionScan.pendingProposals.length > 0
                  ? 'border-[#F59E0B] bg-[#FFFBEB] text-[#B45309] hover:bg-[#FEF3C7]'
                  : 'border-[#E5E7EB] bg-white text-[#1A2E26] hover:border-[#109A58] hover:text-[#109A58]'
              }`}
            >
              <Scale className="h-4 w-4" />
              <span>Konversi Satuan HPP</span>
              {unitConversionScan.pendingProposals.length > 0 && (
                <span className="ml-0.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-[#F59E0B] px-1.5 text-[10px] font-bold text-white tabular-nums">
                  {unitConversionScan.pendingProposals.length}
                </span>
              )}
            </button>
          )}
          {user && canViewFinancialProfit(user.role) && (
            <button
              type="button"
              data-testid="finance-open-monthly-report-btn"
              onClick={() => setMonthlyReportOpen(true)}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-[#109A58] bg-white px-3.5 text-xs font-semibold text-[#109A58] transition-colors hover:bg-[#E6F5EE] whitespace-nowrap"
            >
              <FileSpreadsheet className="h-4 w-4" />
              <span>Laporan Bulanan</span>
            </button>
          )}
          <ExcelImportModal
            mode="finance"
            testId="import-finance-excel"
            onImported={(msg) => {
              setSavedMsg(msg);
              window.setTimeout(() => setSavedMsg(null), 7000);
            }}
          />

          <PeriodicExcelExport
            moduleTitle="Keuangan"
            description="Tarik laporan keuangan lengkap: ringkasan laba rugi, pemasukan penjualan kasir & non-penjualan, pembelian, serta rincian item per periode."
            testId="export-purchasing-excel"
            buildExport={({ startDate, endDate }) =>
              buildFinanceExcelData({
                orders,
                purchases,
                financeIncomes,
                inventory,
                menus,
                employeeAllowances,
                pettyCashTransactions,
                startDate,
                endDate,
                categoryFilter: historyCategoryFilter,
                shopName: settings.shopName,
              })
            }
          />
        </div>
      </div>

      {monthlyReportOpen && user && canViewFinancialProfit(user.role) && (
        <OwnerMonthlyReportModal onClose={() => setMonthlyReportOpen(false)} />
      )}

      {unlinkedFinanceInventorySummary.unlinkedLinesCount > 0 &&
        (user?.role === 'owner' || user?.role === 'manager') && (
          <div
            data-testid="finance-unlinked-inventory-banner"
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#109A58]/30 bg-[#E6F5EE]/70 px-4 py-3.5"
          >
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-[#1A2E26]">
                {unlinkedFinanceInventorySummary.uniqueItemNamesCount} item ({unlinkedFinanceInventorySummary.unlinkedLinesCount} baris) dari{' '}
                {unlinkedFinanceInventorySummary.unlinkedPurchasesCount} transaksi belum masuk Inventori.
              </p>
            </div>
            <button
              type="button"
              disabled={syncingFinanceToInventory}
              data-testid="finance-sync-inventory-btn"
              onClick={async () => {
                if (syncingFinanceToInventory) return;
                setSyncingFinanceToInventory(true);
                try {
                  const res = await syncPurchasesToInventory({
                    enableSupabaseSync: liveSupabaseEnabled,
                  });
                  if (res.supabaseError) {
                    setSavedMsg(
                      `Item dimuat (${res.createdCount} baru, ${res.updatedCount} diperbarui), tetapi gagal menyimpan ke cloud: ${res.supabaseError}`
                    );
                  } else {
                    setSavedMsg(
                      `Berhasil menyinkronkan ${res.createdCount} item baru & memperbarui ${res.updatedCount} stok dari data Keuangan ke Inventori, HPP Menu & Stock Opname.`
                    );
                  }
                  window.setTimeout(() => setSavedMsg(null), 8000);
                } finally {
                  setSyncingFinanceToInventory(false);
                }
              }}
              className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl bg-[#109A58] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#0D8A4E] disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${syncingFinanceToInventory ? 'animate-spin' : ''}`}
              />
              <span>
                {syncingFinanceToInventory
                  ? 'Menyinkronkan...'
                  : 'Sinkronkan ke Inventori & Opname'}
              </span>
            </button>
          </div>
        )}

      {unitConversionScan.pendingProposals.length > 0 &&
        (user?.role === 'owner' || user?.role === 'manager') && (
          <div
            data-testid="finance-unit-conversion-banner"
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#F59E0B]/40 bg-[#FFFBEB] px-4 py-3.5"
          >
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-[#92400E]">
                {unitConversionScan.pendingProposals.length} item perlu konversi satuan HPP (
                {unitConversionScan.pendingProposals
                  .slice(0, 3)
                  .map((p) => `${p.itemName} [${p.originalQuantity} ${p.originalUnit} → ${p.convertedStockQuantity.toLocaleString('id-ID')} ${p.suggestedStockUnit}]`)
                  .join(', ')}
                ).
              </p>
            </div>
            <button
              type="button"
              data-testid="finance-review-unit-conversion-btn"
              onClick={() => setUnitConversionModalOpen(true)}
              className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl bg-[#D97706] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#B45309] whitespace-nowrap"
            >
              <Scale className="h-3.5 w-3.5" />
              <span>Cek &amp; Sesuaikan Satuan HPP</span>
            </button>
          </div>
        )}

      {isOwner && pettyCashApprovalSummary.pendingCount > 0 && activeTab !== 'petty_cash' && (
        <div
          data-testid="finance-pending-petty-cash-banner"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#F59E0B]/40 bg-[#FFFBEB] px-4 py-3"
        >
          <p className="min-w-0 flex-1 text-xs font-semibold text-[#92400E]">
            {pettyCashApprovalSummary.pendingCount} pencatatan Petty Cash dari Kasir / Barista
            menunggu konfirmasi Owner.
          </p>
          <button
            type="button"
            data-testid="finance-open-pending-petty-cash-btn"
            onClick={() => setActiveTab('petty_cash')}
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl bg-[#D97706] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#B45309] whitespace-nowrap"
          >
            <Banknote className="h-3.5 w-3.5" />
            <span>Konfirmasi Sekarang</span>
          </button>
        </div>
      )}

      {/* Finance Hub Navigation Tabs */}
      <div
        role="tablist"
        aria-label="Navigasi Modul Keuangan"
        className="flex flex-wrap items-center gap-2 rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] p-1.5"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'dashboard'}
          data-testid="finance-tab-dashboard"
          onClick={() => setActiveTab('dashboard')}
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition-colors ${
            activeTab === 'dashboard'
              ? 'bg-[#109A58] text-white shadow-xs'
              : 'text-[#6B7280] hover:bg-[#F4F6F5] hover:text-[#1A2E26]'
          }`}
        >
          <LayoutDashboard className="h-4 w-4" />
          <span>Dashboard Keuangan</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'income'}
          data-testid="finance-tab-income"
          onClick={() => setActiveTab('income')}
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition-colors ${
            activeTab === 'income'
              ? 'bg-[#109A58] text-white shadow-xs'
              : 'text-[#6B7280] hover:bg-[#F4F6F5] hover:text-[#1A2E26]'
          }`}
        >
          <Wallet className="h-4 w-4" />
          <span>Pemasukan</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'purchasing'}
          data-testid="finance-tab-purchasing"
          onClick={() => setActiveTab('purchasing')}
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition-colors ${
            activeTab === 'purchasing'
              ? 'bg-[#109A58] text-white shadow-xs'
              : 'text-[#6B7280] hover:bg-[#F4F6F5] hover:text-[#1A2E26]'
          }`}
        >
          <ShoppingBag className="h-4 w-4" />
          <span>Pembelian &amp; Pengeluaran</span>
          {openRestockRequests.length > 0 && (
            <span
              className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none ${
                activeTab === 'purchasing'
                  ? 'bg-white/20 text-white'
                  : 'bg-[#FFFBEB] text-[#D97706]'
              }`}
            >
              {openRestockRequests.length}
            </span>
          )}
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'petty_cash'}
          data-testid="finance-tab-petty-cash"
          onClick={() => setActiveTab('petty_cash')}
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition-colors ${
            activeTab === 'petty_cash'
              ? 'bg-[#109A58] text-white shadow-xs'
              : 'text-[#6B7280] hover:bg-[#F4F6F5] hover:text-[#1A2E26]'
          }`}
        >
          <Banknote className="h-4 w-4" />
          <span>Konfirmasi Petty Cash</span>
          {pettyCashApprovalSummary.pendingCount > 0 && (
            <span
              data-testid="finance-tab-petty-cash-badge"
              className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none tabular-nums ${
                activeTab === 'petty_cash'
                  ? 'bg-white/20 text-white'
                  : 'bg-[#FEF3C7] text-[#B45309]'
              }`}
            >
              {pettyCashApprovalSummary.pendingCount}
            </span>
          )}
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'activity'}
          data-testid="finance-tab-activity"
          onClick={() => setActiveTab('activity')}
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition-colors ${
            activeTab === 'activity'
              ? 'bg-[#109A58] text-white shadow-xs'
              : 'text-[#6B7280] hover:bg-[#F4F6F5] hover:text-[#1A2E26]'
          }`}
        >
          <History className="h-4 w-4" />
          <span>Log Aktivitas</span>
          {financeActivityLogs.length > 0 && (
            <span
              className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none tabular-nums ${
                activeTab === 'activity'
                  ? 'bg-white/20 text-white'
                  : 'bg-[#F4F6F5] text-[#1A2E26]'
              }`}
            >
              {financeActivityLogs.length}
            </span>
          )}
        </button>
      </div>

      {savedMsg && (
        <div
          role="status"
          data-testid="purchase-saved-banner"
          className="flex items-center justify-between gap-3 rounded-xl border border-[#109A58]/30 bg-[#E6F5EE] px-4 py-3 text-xs font-semibold text-[#109A58]"
        >
          <span className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{savedMsg}</span>
          </span>
          <button
            type="button"
            onClick={() => setSavedMsg(null)}
            aria-label="Tutup pesan sukses keuangan"
            className="text-[#109A58] hover:text-[#0D8A4E]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {activeTab === 'dashboard' && (
        <FinanceDashboardSection
          metrics={financeMetrics}
          periodPreset={financePeriodPreset}
          customMonth={financeCustomMonth}
          onChangePeriodPreset={setFinancePeriodPreset}
          onChangeCustomMonth={setFinanceCustomMonth}
          isOwner={isOwner}
          onJumpToIncome={() => setActiveTab('income')}
          onJumpToPurchasing={() => setActiveTab('purchasing')}
        />
      )}

      {activeTab === 'income' && (
        <FinanceIncomeSection
          orders={orders}
          financeIncomes={financeIncomes}
          recordedByName={user?.full_name ?? 'Owner'}
          canEditFinance={canEditFinance}
          actor={auditActor}
          onAddIncome={addFinanceIncome}
          onUpdateIncome={updateFinanceIncome}
          onDeleteIncome={deleteFinanceIncome}
        />
      )}

      {activeTab === 'petty_cash' && (
        <FinancePettyCashConfirmationSection
          transactions={pettyCashTransactions}
          isOwner={isOwner}
          actor={auditActor}
          liveSupabaseEnabled={liveSupabaseEnabled}
          onConfirmDecision={confirmPettyCashTransaction}
          onFeedback={(msg) => {
            setSavedMsg(msg);
            window.setTimeout(() => setSavedMsg(null), 7000);
          }}
        />
      )}

      {activeTab === 'activity' && <FinanceActivityLogSection logs={financeActivityLogs} />}

      {activeTab === 'purchasing' && (
        <>
          {/* Expense Summary Strip */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] p-4">
          <p className="text-xs font-medium text-[#6B7280]">Total Pengeluaran Tercatat</p>
          <p className="mt-1.5 text-xl font-bold text-[#1A2E26] tabular-nums">
            {formatRupiah(purchaseStats.totalAll)}
          </p>
          <p className="mt-1 text-[11px] text-[#6B7280]">{purchases.length} bukti transaksi</p>
        </div>
        <div className="rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] p-4">
          <p className="text-xs font-medium text-[#6B7280]">Pembelian Stok, Kemasan &amp; Asset</p>
          <p className="mt-1.5 text-xl font-bold text-[#109A58] tabular-nums">
            {formatRupiah(purchaseStats.totalStockAsset)}
          </p>
          <p className="mt-1 text-[11px] text-[#6B7280]">Tersinkron ke stok &amp; HPP</p>
        </div>
        <div className="rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] p-4">
          <p className="text-xs font-medium text-[#6B7280]">Biaya Operasional &amp; Lainnya</p>
          <p className="mt-1.5 text-xl font-bold text-[#1A2E26] tabular-nums">
            {formatRupiah(purchaseStats.totalOperational)}
          </p>
          <p className="mt-1 text-[11px] text-[#6B7280]">Gaji, sewa, utilitas, promo, dll.</p>
        </div>
        <button
          type="button"
          data-testid="tempo-unpaid-kpi-card"
          onClick={() =>
            setHistoryStatusFilter((prev) => (prev === 'tempo_unpaid' ? 'all' : 'tempo_unpaid'))
          }
          className={`rounded-2xl border p-4 text-left transition-all ${
            historyStatusFilter === 'tempo_unpaid'
              ? 'border-[#D97706] bg-[#FFFBEB] ring-1 ring-[#D97706]/30'
              : tempoSummary.overdueCount > 0
                ? 'border-[#FECACA] bg-[#FEF2F2]/60 hover:border-[#F87171]'
                : tempoSummary.unpaidCount > 0
                  ? 'border-[#FDE68A] bg-[#FFFBEB]/60 hover:border-[#F59E0B]'
                  : 'border-[#E5E7EB] bg-[#FFFFFF] hover:border-[#109A58]/50'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-[#6B7280]">Pengeluaran Belum Dibayar</p>
            <Clock
              className={`h-3.5 w-3.5 shrink-0 ${
                tempoSummary.overdueCount > 0
                  ? 'text-[#DC2626]'
                  : tempoSummary.unpaidCount > 0
                    ? 'text-[#D97706]'
                    : 'text-[#109A58]'
              }`}
            />
          </div>
          <p
            data-testid="tempo-unpaid-total"
            className={`mt-1.5 text-xl font-bold tabular-nums ${
              tempoSummary.overdueCount > 0
                ? 'text-[#DC2626]'
                : tempoSummary.unpaidCount > 0
                  ? 'text-[#B45309]'
                  : 'text-[#109A58]'
            }`}
          >
            {formatRupiah(tempoSummary.unpaidTotal)}
          </p>
          <p className="mt-1 text-[11px] text-[#6B7280] tabular-nums">
            {tempoSummary.unpaidCount > 0 ? (
              <>
                <span className="font-semibold text-[#1A2E26]">
                  {tempoSummary.unpaidCount} transaksi
                </span>
                {tempoSummary.overdueCount > 0 && (
                  <span className="font-semibold text-[#DC2626]">
                    {' '}· {tempoSummary.overdueCount} lewat tempo
                  </span>
                )}
                <span>
                  {' '}· Supplier {tempoSummary.supplierUnpaidCount}, Perorangan{' '}
                  {tempoSummary.individualUnpaidCount}
                </span>
              </>
            ) : (
              'Seluruh pengeluaran sudah dibayar'
            )}
          </p>
        </button>
      </div>

      {/* Ringkasan Sumber Pembayaran / Dana (Clickable Filter Strip) */}
      <section
        aria-label="Ringkasan Sumber Pembayaran Pengeluaran"
        data-testid="funding-source-summary-strip"
        className="rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] p-4"
      >
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Wallet className="h-4 w-4 text-[#109A58]" />
            <h2 className="text-xs font-bold uppercase tracking-wide text-[#1A2E26]">
              Ringkasan Sumber Pembayaran
            </h2>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          {fundingSourceSummary.ordered.map((bucket) => {
            const isSelected = historyFundingSourceFilter === bucket.source;
            const accentText =
              bucket.source === 'dana_talang'
                ? 'text-[#B45309]'
                : bucket.source === 'owner_lain'
                  ? 'text-[#1D4ED8]'
                  : bucket.source === 'keuntungan_cafe'
                    ? 'text-[#0E7A45]'
                    : 'text-[#1A2E26]';
            return (
              <button
                key={bucket.source}
                type="button"
                data-testid={`funding-source-card-${bucket.source}`}
                onClick={() =>
                  setHistoryFundingSourceFilter((prev) =>
                    prev === bucket.source ? 'all' : bucket.source
                  )
                }
                className={`rounded-xl border p-3 text-left transition-all ${
                  isSelected
                    ? 'border-[#109A58] bg-[#E6F5EE]/70 ring-1 ring-[#109A58]/30'
                    : 'border-[#E5E7EB] bg-[#F9FAFB]/70 hover:border-[#109A58]/50 hover:bg-white'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`inline-flex rounded-md border px-2 py-0.5 text-[10px] font-bold ${FUNDING_SOURCE_BADGE_STYLES[bucket.source]}`}
                  >
                    {bucket.label}
                  </span>
                  <span className="text-[11px] font-semibold text-[#6B7280] tabular-nums">
                    {bucket.count} trx
                  </span>
                </div>
                <p className={`mt-2 text-base font-bold tabular-nums ${accentText}`}>
                  {formatRupiah(bucket.total)}
                </p>
                <p className="mt-0.5 text-[10px] text-[#6B7280] tabular-nums">
                  {bucket.unpaidCount > 0 ? (
                    <>
                      Dibayar {bucket.paidCount} ·{' '}
                      <span className="font-semibold text-[#B45309]">
                        Belum bayar {bucket.unpaidCount} ({formatRupiah(bucket.unpaidTotal)})
                      </span>
                    </>
                  ) : bucket.count > 0 ? (
                    'Seluruh transaksi sudah dibayar'
                  ) : (
                    'Belum ada transaksi'
                  )}
                </p>
              </button>
            );
          })}
        </div>
      </section>

      {/* Pending Cashier Restock Requests Strip */}
      {openRestockRequests.length > 0 && (
        <section
          aria-label="Permintaan Restock dari Kasir"
          data-testid="purchasing-restock-queue"
          className="rounded-2xl border border-[#F59E0B]/40 bg-[#FFFBEB] p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BellRing className="h-4 w-4 text-[#D97706]" />
              <h2 className="text-xs font-bold uppercase tracking-wide text-[#92400E]">
                Permintaan Restock dari Tim ({openRestockRequests.length})
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                data-testid="delete-all-restock-btn"
                aria-label="Hapus semua permintaan restock"
                disabled={deletingRestockId !== null}
                onClick={() =>
                  setPendingDeleteRestock({
                    mode: 'all',
                    ids: openRestockRequests.map((r) => r.id),
                    count: openRestockRequests.length,
                  })
                }
                className="inline-flex items-center gap-1 rounded-full border border-[#EF4444]/35 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#DC2626] transition-colors hover:bg-[#FEF2F2] disabled:opacity-50 whitespace-nowrap"
              >
                <Trash2 className="h-3 w-3" />
                <span>Hapus Semua</span>
              </button>
            </div>
          </div>
          <div className="mt-3 grid grid-cols-1 gap-2.5 md:grid-cols-2">
            {openRestockRequests.map((req) => (
              <div
                key={req.id}
                data-testid={`restock-card-${req.id}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#F59E0B]/30 bg-white px-3.5 py-2.5"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs font-semibold text-[#1A2E26]">{req.item_name}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        req.urgency === 'urgent'
                          ? 'bg-[#FEF2F2] text-[#EF4444]'
                          : 'bg-[#E6F5EE] text-[#109A58]'
                      }`}
                    >
                      {req.urgency === 'urgent' ? 'Mendesak' : 'Normal'}
                    </span>
                    {req.status === 'ordered' && (
                      <span className="rounded-full bg-[#EFF6FF] px-2 py-0.5 text-[10px] font-semibold text-[#2563EB]">
                        Sedang Dipesan
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-[11px] text-[#6B7280] tabular-nums">
                    Ajuan: <strong className="text-[#1A2E26]">{req.requested_quantity} {req.unit}</strong> ·
                    Sisa stok: {req.current_stock} {req.unit} · Oleh {req.requested_by_name}
                  </p>
                  {req.notes && (
                    <p className="mt-0.5 text-[11px] text-[#6B7280]">Catatan: {req.notes}</p>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleApplyRestockRequestToForm(req.id)}
                    className="rounded-full bg-[#109A58] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#0D8A4E] whitespace-nowrap"
                  >
                    Isi ke Form
                  </button>
                  {req.status === 'pending' && user && (
                    <button
                      type="button"
                      onClick={() => updateRestockRequestStatus(req.id, 'ordered', user.full_name)}
                      className="rounded-full border border-[#E5E7EB] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#6B7280] hover:border-[#2563EB] hover:text-[#2563EB] whitespace-nowrap"
                    >
                      Tandai Dipesan
                    </button>
                  )}
                  <button
                    type="button"
                    data-testid={`delete-restock-${req.id}`}
                    aria-label={`Hapus permintaan restock ${req.item_name}`}
                    title="Hapus permintaan restock"
                    disabled={deletingRestockId === req.id}
                    onClick={() =>
                      setPendingDeleteRestock({
                        mode: 'single',
                        id: req.id,
                        itemName: req.item_name,
                      })
                    }
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[#E5E7EB] bg-white text-[#9CA3AF] transition-colors hover:border-[#EF4444]/40 hover:bg-[#FEF2F2] hover:text-[#DC2626] disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Multi-Item Purchase / Expense Entry Form */}
      <form
        onSubmit={handleSubmit}
        className="rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] p-5 space-y-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E7EB] pb-4">
          <div>
            <h2 className="text-base font-semibold text-[#1A2E26]">
              Catat Pembelian / Pengeluaran
            </h2>
          </div>
          <div className="rounded-xl bg-[#E6F5EE]/70 px-4 py-2 text-right">
            <p className="text-[11px] font-medium text-[#065F46]">Total Netto Invoice</p>
            <p
              data-testid="purchase-draft-total"
              className="text-base font-bold text-[#109A58] tabular-nums"
            >
              {formatRupiah(invoiceSummary.net_invoice_total)}
            </p>
            {invoiceSummary.total_discount > 0 && (
              <p className="text-[10px] font-semibold text-[#109A58] tabular-nums">
                Hemat {formatRupiah(invoiceSummary.total_discount)}
              </p>
            )}
          </div>
        </div>

        {/* Purchase Channel & Payee Type Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] p-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-[#1A2E26]">Saluran:</span>
              <div className="inline-flex rounded-xl border border-[#E5E7EB] bg-white p-0.5">
                <button
                  type="button"
                  data-testid="po-channel-offline"
                  onClick={() => setPurchaseChannel('offline')}
                  className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                    purchaseChannel === 'offline'
                      ? 'bg-[#E6F5EE] text-[#109A58]'
                      : 'text-[#6B7280] hover:text-[#1A2E26]'
                  }`}
                >
                  <Store className="h-3.5 w-3.5 shrink-0" />
                  <span>Offline / Langsung</span>
                </button>
                <button
                  type="button"
                  data-testid="po-channel-marketplace"
                  onClick={() => setPurchaseChannel('marketplace')}
                  className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                    purchaseChannel === 'marketplace'
                      ? 'bg-[#E6F5EE] text-[#109A58]'
                      : 'text-[#6B7280] hover:text-[#1A2E26]'
                  }`}
                >
                  <ShoppingCart className="h-3.5 w-3.5 shrink-0" />
                  <span>Marketplace</span>
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-[#1A2E26]">Pihak Penerima:</span>
              <div className="inline-flex rounded-xl border border-[#E5E7EB] bg-white p-0.5">
                <button
                  type="button"
                  data-testid="po-payee-supplier"
                  onClick={() => setPayeeType('supplier')}
                  className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                    payeeType === 'supplier'
                      ? 'bg-[#E6F5EE] text-[#109A58]'
                      : 'text-[#6B7280] hover:text-[#1A2E26]'
                  }`}
                >
                  <Building2 className="h-3.5 w-3.5 shrink-0" />
                  <span>Supplier / Vendor</span>
                </button>
                <button
                  type="button"
                  data-testid="po-payee-individual"
                  onClick={() => {
                    setPayeeType('individual');
                    setSelectedVendorId('');
                  }}
                  className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                    payeeType === 'individual'
                      ? 'bg-[#E6F5EE] text-[#109A58]'
                      : 'text-[#6B7280] hover:text-[#1A2E26]'
                  }`}
                >
                  <User className="h-3.5 w-3.5 shrink-0" />
                  <span>Perorangan</span>
                </button>
              </div>
            </div>
          </div>

          {purchaseChannel === 'marketplace' && (
            <div className="flex items-center gap-2">
              <label
                htmlFor="po-marketplace-platform"
                className="text-xs font-semibold text-[#1A2E26] whitespace-nowrap"
              >
                Platform:
              </label>
              <SearchableSelect
                id="po-marketplace-platform"
                data-testid="po-marketplace-platform"
                value={marketplaceName}
                onChange={(e) => setMarketplaceName(e.target.value)}
                className="h-9 rounded-xl border border-[#109A58]/40 bg-white px-3 text-xs font-semibold text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
              >
                {MARKETPLACE_PLATFORMS.map((platform) => (
                  <option key={platform} value={platform}>
                    {platform}
                  </option>
                ))}
              </SearchableSelect>
            </div>
          )}
        </div>

        {errorMsg && (
          <div
            role="alert"
            className="rounded-xl border border-[#EF4444]/30 bg-[#FEF2F2] px-3.5 py-2.5 text-xs font-medium text-[#EF4444]"
          >
            {errorMsg}
          </div>
        )}

        {/* Category, Nota Date, Invoice Number, Supplier/Perorangan & Payment Method Header */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-6">
          <div className="lg:col-span-2">
            <label htmlFor="po-category" className="block text-xs font-semibold text-[#1A2E26]">
              Kategori Pengeluaran / Pembelian *
            </label>
            <SearchableSelect
              id="po-category"
              value={expenseCategory}
              onChange={(e) => handleCategoryChange(e.target.value as ExpenseCategoryId)}
              className="mt-1.5 h-10 w-full rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-semibold text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
            >
              {EXPENSE_CATEGORIES.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.label}
                </option>
              ))}
            </SearchableSelect>
          </div>

          <div className="lg:col-span-2">
            <label htmlFor="po-purchase-date" className="block text-xs font-semibold text-[#1A2E26]">
              Tanggal Nota Pembelian *
            </label>
            <input
              id="po-purchase-date"
              data-testid="po-purchase-date"
              type="date"
              required
              value={purchaseDate}
              onChange={(e) => setPurchaseDate(e.target.value)}
              className="mt-1.5 h-10 w-full rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-semibold text-[#1A2E26] tabular-nums focus:border-[#109A58] focus:outline-none"
            />
          </div>

          <div className="lg:col-span-2">
            <label htmlFor="po-invoice" className="block text-xs font-semibold text-[#1A2E26]">
              No. Nota / Bukti Bayar
            </label>
            <input
              id="po-invoice"
              type="text"
              value={invoiceNumber}
              onChange={(e) => setInvoiceNumber(e.target.value)}
              placeholder="Otomatis jika kosong"
              className="mt-1.5 h-10 w-full rounded-xl border border-[#E5E7EB] px-3 font-mono text-xs text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
            />
          </div>

          <div className="sm:col-span-2 lg:col-span-4">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="po-supplier" className="block text-xs font-semibold text-[#1A2E26]">
                {payeeType === 'individual'
                  ? 'Nama Perorangan *'
                  : isCurrentCategoryStockLinked
                    ? 'Nama Supplier / Vendor *'
                    : 'Nama Supplier / Pihak Penerima *'}
              </label>
              {payeeType === 'supplier' && activeVendors.length > 0 && (
                <span className="inline-flex items-center gap-1 text-[10px] font-medium text-[#109A58]">
                  <Building2 className="h-3 w-3" />
                  {activeVendors.length} vendor tersimpan
                </span>
              )}
            </div>
            <div
              className={`mt-1.5 grid grid-cols-1 gap-2.5 ${
                payeeType === 'supplier' && activeVendors.length > 0 ? 'sm:grid-cols-2' : ''
              }`}
            >
              {payeeType === 'supplier' && activeVendors.length > 0 && (
                <SearchableSelect
                  aria-label="Pilih dari vendor tersimpan"
                  data-testid="po-vendor-picker"
                  value={selectedVendorId}
                  onChange={(e) => handleSelectSavedVendor(e.target.value)}
                  className="h-10 w-full rounded-xl border border-[#E5E7EB] bg-[#F4F6F5] px-3 text-xs font-medium text-[#1A2E26] focus:border-[#109A58] focus:bg-white focus:outline-none"
                >
                  <option value="">-- Pilih Vendor Tersimpan (Opsional) --</option>
                  {activeVendors.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name} (PIC: {v.contact_person})
                    </option>
                  ))}
                </SearchableSelect>
              )}
              <input
                id="po-supplier"
                type="text"
                value={supplierName}
                onChange={(e) => {
                  setSupplierName(e.target.value);
                  if (selectedVendorId) setSelectedVendorId('');
                }}
                placeholder={
                  payeeType === 'individual'
                    ? 'Misal: Pak Hendra (Teknisi) / Ibu Sari'
                    : isCurrentCategoryStockLinked
                      ? 'Misal: PT Kopi Nusantara Roastery'
                      : 'Misal: PLN / Pemilik Ruko / Payroll Tim'
                }
                className="h-10 w-full rounded-xl border border-[#E5E7EB] px-3 text-sm text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
              />
            </div>
            {payeeType === 'supplier' && selectedVendor && (
              <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-[#6B7280]">
                <span className="truncate">
                  PIC: {selectedVendor.contact_person} · {selectedVendor.phone}
                </span>
                {(() => {
                  const quickMsg = buildVendorOrderMessage({
                    vendor: selectedVendor,
                    shopName: settings.shopName,
                    items: [],
                  });
                  const waHref = buildVendorWhatsAppUrl(selectedVendor.phone, quickMsg);
                  if (!waHref) return null;
                  return (
                    <a
                      href={waHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex shrink-0 items-center gap-1 font-semibold text-[#109A58] hover:underline"
                    >
                      <MessageCircle className="h-3 w-3" />
                      <span>Chat WA</span>
                    </a>
                  );
                })()}
              </div>
            )}
          </div>

          <div className="lg:col-span-2">
            <label htmlFor="po-payment" className="block text-xs font-semibold text-[#1A2E26]">
              {paymentTerm === 'tempo' && initialPaymentStatus === 'unpaid'
                ? 'Rencana Metode Bayar'
                : 'Metode Pembayaran'}
            </label>
            <SearchableSelect
              id="po-payment"
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value as ExpensePaymentMethod)}
              className="mt-1.5 h-10 w-full rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
            >
              {(Object.keys(PAYMENT_METHOD_LABELS) as ExpensePaymentMethod[]).map((m) => (
                <option key={m} value={m}>
                  {PAYMENT_METHOD_LABELS[m]}
                </option>
              ))}
            </SearchableSelect>
          </div>
        </div>

        {/* Sistem Pembayaran, Status, Sumber Dana & Pembayar */}
        <div
          className={`rounded-xl border p-3.5 transition-colors ${
            paymentTerm === 'tempo' || initialPaymentStatus === 'unpaid'
              ? 'border-[#FDE68A] bg-[#FFFBEB]/65'
              : 'border-[#E5E7EB] bg-[#F9FAFB]'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="text-xs font-semibold text-[#1A2E26]">Sistem Pembayaran:</span>
              <div className="inline-flex rounded-xl border border-[#E5E7EB] bg-white p-0.5">
                <button
                  type="button"
                  data-testid="po-term-cash"
                  onClick={() => {
                    setPaymentTerm('cash_immediate');
                    setInitialPaymentStatus('paid');
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                    paymentTerm === 'cash_immediate'
                      ? 'bg-[#E6F5EE] text-[#109A58]'
                      : 'text-[#6B7280] hover:text-[#1A2E26]'
                  }`}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>Langsung Lunas</span>
                </button>
                <button
                  type="button"
                  data-testid="po-term-tempo"
                  onClick={() => {
                    setPaymentTerm('tempo');
                    setInitialPaymentStatus('unpaid');
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                    paymentTerm === 'tempo'
                      ? 'bg-[#FEF3C7] text-[#B45309]'
                      : 'text-[#6B7280] hover:text-[#1A2E26]'
                  }`}
                >
                  <CalendarClock className="h-3.5 w-3.5" />
                  <span>Pembayaran Tempo</span>
                </button>
              </div>
            </div>
            <p className="text-[11px] text-[#6B7280]">
              {initialPaymentStatus === 'unpaid'
                ? `Ditandai Belum Dibayar — status & pembayar dapat diperbarui kapan saja.`
                : `Tercatat Sudah Dibayar menggunakan ${getFundingSourceLabel(paymentSource)}.`}
            </p>
          </div>

          {/* Status Pembayaran, Sumber Dana & Dibayarkan Oleh (Selalu Tersedia) */}
          <div className="mt-3 grid grid-cols-1 gap-3 border-t border-[#E5E7EB]/80 pt-3 sm:grid-cols-3">
            <div>
              <label
                htmlFor="po-initial-payment-status"
                className="block text-xs font-semibold text-[#1A2E26]"
              >
                Status Pembayaran
              </label>
              <SearchableSelect
                id="po-initial-payment-status"
                data-testid="po-initial-payment-status"
                value={initialPaymentStatus}
                onChange={(e) => setInitialPaymentStatus(e.target.value as ExpensePaymentStatus)}
                className={`mt-1.5 h-9 w-full rounded-xl border bg-white px-3 text-xs font-semibold focus:outline-none ${
                  initialPaymentStatus === 'unpaid'
                    ? 'border-[#F59E0B]/60 text-[#B45309] focus:border-[#D97706]'
                    : 'border-[#109A58]/40 text-[#0E7A45] focus:border-[#109A58]'
                }`}
              >
                <option value="paid">Sudah Dibayar</option>
                <option value="unpaid">Belum Dibayar</option>
              </SearchableSelect>
            </div>

            <div>
              <label
                htmlFor="po-payment-source"
                className="block text-xs font-semibold text-[#1A2E26]"
              >
                Sumber Pembayaran / Dana *
              </label>
              <SearchableSelect
                id="po-payment-source"
                data-testid="po-payment-source"
                value={paymentSource}
                onChange={(e) => setPaymentSource(e.target.value as ExpenseFundingSource)}
                className="mt-1.5 h-9 w-full rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-semibold text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
              >
                {EXPENSE_FUNDING_SOURCES.map((src) => (
                  <option key={src.id} value={src.id}>
                    {src.label}
                  </option>
                ))}
              </SearchableSelect>
            </div>

            <div>
              <label htmlFor="po-paid-by" className="block text-xs font-semibold text-[#1A2E26]">
                Dibayarkan Oleh {initialPaymentStatus === 'paid' ? '*' : '(Opsional)'}
              </label>
              <input
                id="po-paid-by"
                data-testid="po-paid-by"
                type="text"
                list="po-payer-suggestions"
                value={paidByName}
                onChange={(e) => setPaidByName(e.target.value)}
                placeholder={
                  initialPaymentStatus === 'paid'
                    ? 'Misal: Neny / Pak Budi (Owner) / Kasir'
                    : 'Opsional — dapat diisi saat sudah dibayar'
                }
                className="mt-1.5 h-9 w-full rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#1A2E26] placeholder:text-[#9CA3AF] focus:border-[#109A58] focus:outline-none"
              />
              {payerSuggestions.length > 0 && (
                <datalist id="po-payer-suggestions">
                  {payerSuggestions.map((name) => (
                    <option key={name} value={name} />
                  ))}
                </datalist>
              )}
            </div>
          </div>

          {paymentTerm === 'tempo' && (
            <div className="mt-3 grid grid-cols-1 gap-3 border-t border-[#FDE68A] pt-3 sm:grid-cols-2">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="po-due-date" className="block text-xs font-semibold text-[#1A2E26]">
                    Tanggal Jatuh Tempo
                  </label>
                  <div className="inline-flex items-center gap-1">
                    {[7, 14, 30].map((days) => (
                      <button
                        key={days}
                        type="button"
                        onClick={() => setDueDate(buildDueDateOffset(days))}
                        className="rounded-md border border-[#F59E0B]/40 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-[#B45309] hover:bg-[#FEF3C7]"
                      >
                        +{days} hr
                      </button>
                    ))}
                  </div>
                </div>
                <input
                  id="po-due-date"
                  data-testid="po-due-date"
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="mt-1.5 h-9 w-full rounded-xl border border-[#F59E0B]/40 bg-white px-3 text-xs font-medium text-[#1A2E26] focus:border-[#D97706] focus:outline-none"
                />
              </div>

              <div className="flex items-end">
                <p className="rounded-xl bg-white/80 px-3 py-2 text-[11px] leading-relaxed text-[#92400E]">
                  {initialPaymentStatus === 'unpaid'
                    ? 'Akan masuk ke kartu "Tagihan Tempo Belum Lunas" sampai Anda klik Tandai Dibayar.'
                    : 'Dicatat sebagai transaksi tempo yang sudah dibayarkan.'}
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Multi-Item Purchase / Expense Lines */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-[#6B7280]">
              Rincian {getExpenseCategoryLabel(expenseCategory)} ({lines.length} baris)
            </h3>
            <button
              type="button"
              onClick={handleAddLine}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#E6F5EE] px-3.5 py-1.5 text-xs font-semibold text-[#109A58] transition-colors hover:bg-[#D5EFE2]"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Tambah Baris Rincian</span>
            </button>
          </div>

          <div className="space-y-2.5">
            {lines.map((line, index) => {
              const isOtherInventory =
                line.mode === 'inventory' && line.inventory_item_id === OTHER_INVENTORY_VALUE;
              const selectedInv =
                line.mode === 'inventory' && !isOtherInventory
                  ? inventoryById.get(line.inventory_item_id)
                  : undefined;
              const activeUnit =
                line.mode === 'inventory'
                  ? isOtherInventory
                    ? line.new_item_unit.trim() || 'unit'
                    : selectedInv?.unit ?? 'unit'
                  : line.custom_unit || 'unit';
              const computedLine = invoiceSummary.lines[index];
              const totalBaseQty = computedLine?.total_base_quantity ?? 0;
              const effectiveUnitPrice = computedLine?.effective_unit_price ?? 0;
              const allocatedNet = computedLine?.allocated_net_total ?? 0;
              const priceDelta =
                selectedInv && effectiveUnitPrice > 0
                  ? Math.round((effectiveUnitPrice - selectedInv.last_purchase_price) * 100) / 100
                  : 0;

              return (
                <div
                  key={line.rowId}
                  className="grid grid-cols-1 gap-3 rounded-xl border border-[#E5E7EB] bg-[#F4F6F5]/60 p-3.5 lg:grid-cols-12 lg:items-end"
                >
                  {line.mode === 'inventory' ? (
                    <>
                      <div className="lg:col-span-4">
                        <div className="flex items-center justify-between">
                          <label
                            htmlFor={`po-item-${index}`}
                            className="block text-[11px] font-medium text-[#6B7280]"
                          >
                            Item Inventori #{index + 1}
                          </label>
                          <button
                            type="button"
                            onClick={() => handleUpdateLine(line.rowId, 'mode', 'custom')}
                            className="text-[11px] font-semibold text-[#109A58] hover:underline"
                          >
                            Input Bebas
                          </button>
                        </div>
                        <SearchableSelect
                          id={`po-item-${index}`}
                          value={line.inventory_item_id}
                          onChange={(e) =>
                            handleUpdateLine(line.rowId, 'inventory_item_id', e.target.value)
                          }
                          className="mt-1 h-10 w-full rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                        >
                          {suggestedInventoryForCategory.map((item) => (
                            <option key={item.id} value={item.id}>
                              {item.name} ({item.sku} · Stok: {item.current_stock} {item.unit})
                            </option>
                          ))}
                          <option value={OTHER_INVENTORY_VALUE}>
                            Lainnya (Tambah Item Inventori Baru)
                          </option>
                        </SearchableSelect>
                      </div>

                      <div className="lg:col-span-2">
                        <label
                          htmlFor={`po-pkg-count-${index}`}
                          className="block text-[11px] font-medium text-[#6B7280]"
                        >
                          Qty Kemasan
                        </label>
                        <input
                          id={`po-pkg-count-${index}`}
                          data-testid={`po-line-pkg-count-${index}`}
                          type="number"
                          min={0.1}
                          step="any"
                          value={line.package_count}
                          onChange={(e) =>
                            handleUpdateLine(line.rowId, 'package_count', e.target.value)
                          }
                          placeholder="1"
                          className="mt-1 h-10 w-full rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-semibold text-[#1A2E26] tabular-nums focus:border-[#109A58] focus:outline-none"
                        />
                      </div>

                      <div className="lg:col-span-2">
                        <label
                          htmlFor={`po-pkg-size-${index}`}
                          className="block text-[11px] font-medium text-[#6B7280] whitespace-nowrap"
                        >
                          Isi / Kemasan ({activeUnit})
                        </label>
                        <input
                          id={`po-pkg-size-${index}`}
                          data-testid={`po-line-pkg-size-${index}`}
                          type="number"
                          min={0.1}
                          step="any"
                          value={line.package_size}
                          onChange={(e) =>
                            handleUpdateLine(line.rowId, 'package_size', e.target.value)
                          }
                          placeholder={String(getDefaultPackageSizeForUnit(activeUnit))}
                          className="mt-1 h-10 w-full rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-semibold text-[#1A2E26] tabular-nums focus:border-[#109A58] focus:outline-none"
                        />
                      </div>

                      <div className="lg:col-span-2">
                        <label
                          htmlFor={`po-inv-price-${index}`}
                          className="block text-[11px] font-medium text-[#6B7280] whitespace-nowrap"
                        >
                          Harga Invoice (Rp)
                        </label>
                        <input
                          id={`po-inv-price-${index}`}
                          data-testid={`po-line-invoice-price-${index}`}
                          type="number"
                          min={1}
                          step="any"
                          value={line.invoice_line_price}
                          onChange={(e) =>
                            handleUpdateLine(line.rowId, 'invoice_line_price', e.target.value)
                          }
                          placeholder="250000"
                          className="mt-1 h-10 w-full rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-semibold text-[#1A2E26] tabular-nums focus:border-[#109A58] focus:outline-none"
                        />
                      </div>

                      <div className="flex items-end gap-2 lg:col-span-2">
                        <div className="min-w-0 flex-1">
                          <label
                            htmlFor={`po-item-discount-${index}`}
                            className="block text-[11px] font-medium text-[#6B7280] whitespace-nowrap"
                          >
                            Diskon Produk (Rp)
                          </label>
                          <input
                            id={`po-item-discount-${index}`}
                            data-testid={`po-line-discount-${index}`}
                            type="number"
                            min={0}
                            step="any"
                            value={line.item_discount}
                            onChange={(e) =>
                              handleUpdateLine(line.rowId, 'item_discount', e.target.value)
                            }
                            placeholder="0"
                            className="mt-1 h-10 w-full rounded-xl border border-[#E5E7EB] bg-white px-2.5 text-xs font-semibold text-[#109A58] tabular-nums focus:border-[#109A58] focus:outline-none"
                          />
                        </div>
                        <button
                          type="button"
                          disabled={lines.length <= 1}
                          onClick={() => handleRemoveLine(line.rowId)}
                          aria-label={`Hapus baris rincian #${index + 1}`}
                          className="mb-1 rounded-lg p-2 text-[#6B7280] transition-colors hover:bg-[#FEF2F2] hover:text-[#EF4444] disabled:cursor-not-allowed disabled:opacity-30"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>

                      {/* Auto-Split Stock & HPP Preview Strip */}
                      <div
                        data-testid={`po-line-split-preview-${index}`}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#109A58]/25 bg-white px-3 py-2 text-[11px] lg:col-span-12"
                      >
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[#4B5563]">
                          <span>
                            Pecahan Stok:{' '}
                            <strong className="text-[#1A2E26] tabular-nums">
                              +{totalBaseQty.toLocaleString('id-ID')} {activeUnit}
                            </strong>
                          </span>
                          <span>·</span>
                          <span>
                            HPP Efektif:{' '}
                            <strong className="text-[#109A58] tabular-nums">
                              {formatRupiah(effectiveUnitPrice)}/{activeUnit}
                            </strong>
                          </span>
                          {selectedInv && effectiveUnitPrice > 0 && priceDelta !== 0 && (
                            <span
                              className={`inline-flex items-center gap-0.5 font-semibold tabular-nums ${
                                priceDelta > 0 ? 'text-[#EF4444]' : 'text-[#109A58]'
                              }`}
                            >
                              {priceDelta > 0 ? (
                                <ArrowUpRight className="h-3 w-3" />
                              ) : (
                                <ArrowDownRight className="h-3 w-3" />
                              )}
                              {priceDelta > 0 ? '+' : ''}
                              {formatRupiah(priceDelta)}/{activeUnit} vs lalu
                            </span>
                          )}
                        </div>
                        <span className="font-bold text-[#1A2E26] tabular-nums">
                          Netto Baris: {formatRupiah(Math.round(allocatedNet))}
                        </span>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="lg:col-span-4">
                        <div className="flex items-center justify-between">
                          <label
                            htmlFor={`po-custom-name-${index}`}
                            className="block text-[11px] font-medium text-[#6B7280]"
                          >
                            Deskripsi Pengeluaran #{index + 1}
                          </label>
                          <button
                            type="button"
                            onClick={() => handleUpdateLine(line.rowId, 'mode', 'inventory')}
                            className="text-[11px] font-semibold text-[#109A58] hover:underline"
                          >
                            Tautkan Inventori
                          </button>
                        </div>
                        <input
                          id={`po-custom-name-${index}`}
                          type="text"
                          value={line.custom_name}
                          onChange={(e) =>
                            handleUpdateLine(line.rowId, 'custom_name', e.target.value)
                          }
                          placeholder={`Contoh: ${getExpenseCategoryLabel(expenseCategory)}`}
                          className="mt-1 h-10 w-full rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                        />
                      </div>
                      <div className="lg:col-span-1">
                        <label
                          htmlFor={`po-custom-unit-${index}`}
                          className="block text-[11px] font-medium text-[#6B7280]"
                        >
                          Satuan
                        </label>
                        <input
                          id={`po-custom-unit-${index}`}
                          type="text"
                          value={line.custom_unit}
                          onChange={(e) =>
                            handleUpdateLine(line.rowId, 'custom_unit', e.target.value)
                          }
                          placeholder="paket"
                          className="mt-1 h-10 w-full rounded-xl border border-[#E5E7EB] bg-white px-2.5 text-xs text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                        />
                      </div>

                      <div className="lg:col-span-2">
                        <label
                          htmlFor={`po-qty-${index}`}
                          className="block text-[11px] font-medium text-[#6B7280]"
                        >
                          Jumlah ({activeUnit})
                        </label>
                        <input
                          id={`po-qty-${index}`}
                          type="number"
                          min={0.1}
                          step="any"
                          value={line.quantity}
                          onChange={(e) => handleUpdateLine(line.rowId, 'quantity', e.target.value)}
                          placeholder="1"
                          className="mt-1 h-10 w-full rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-semibold text-[#1A2E26] tabular-nums focus:border-[#109A58] focus:outline-none"
                        />
                      </div>

                      <div className="lg:col-span-2">
                        <label
                          htmlFor={`po-price-${index}`}
                          className="block text-[11px] font-medium text-[#6B7280]"
                        >
                          Nominal / {activeUnit} (Rp)
                        </label>
                        <input
                          id={`po-price-${index}`}
                          type="number"
                          min={1}
                          step="any"
                          value={line.unit_price}
                          onChange={(e) => handleUpdateLine(line.rowId, 'unit_price', e.target.value)}
                          placeholder="0"
                          className="mt-1 h-10 w-full rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-semibold text-[#1A2E26] tabular-nums focus:border-[#109A58] focus:outline-none"
                        />
                      </div>

                      <div className="flex items-end justify-between gap-2 lg:col-span-3">
                        <div className="min-w-0 flex-1">
                          <label
                            htmlFor={`po-custom-discount-${index}`}
                            className="block text-[11px] font-medium text-[#6B7280]"
                          >
                            Diskon (Rp)
                          </label>
                          <input
                            id={`po-custom-discount-${index}`}
                            type="number"
                            min={0}
                            step="any"
                            value={line.item_discount}
                            onChange={(e) =>
                              handleUpdateLine(line.rowId, 'item_discount', e.target.value)
                            }
                            placeholder="0"
                            className="mt-1 h-10 w-full rounded-xl border border-[#E5E7EB] bg-white px-2.5 text-xs font-semibold text-[#109A58] tabular-nums focus:border-[#109A58] focus:outline-none"
                          />
                        </div>
                        <button
                          type="button"
                          disabled={lines.length <= 1}
                          onClick={() => handleRemoveLine(line.rowId)}
                          aria-label={`Hapus baris rincian #${index + 1}`}
                          className="mb-1 rounded-lg p-2 text-[#6B7280] transition-colors hover:bg-[#FEF2F2] hover:text-[#EF4444] disabled:cursor-not-allowed disabled:opacity-30"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>

                      <div
                        data-testid={`po-line-custom-note-${index}`}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 text-[11px] text-[#6B7280] lg:col-span-12"
                      >
                        <span>
                          Input Bebas · Hanya dicatat di Keuangan, tidak masuk ke stok inventori.
                        </span>
                        <span className="font-bold text-[#1A2E26] tabular-nums">
                          Netto Baris: {formatRupiah(Math.round(allocatedNet))}
                        </span>
                      </div>
                    </>
                  )}

                  {/* Inline New Inventory Item Fields when "Lainnya" is selected */}
                  {isOtherInventory && (
                    <div
                      data-testid={`po-new-item-panel-${index}`}
                      className="grid grid-cols-1 gap-3 rounded-xl border border-[#109A58]/30 bg-[#E6F5EE]/50 p-3 sm:grid-cols-2 lg:col-span-12 lg:grid-cols-12"
                    >
                      <div className="sm:col-span-2 lg:col-span-12">
                        <p className="text-[11px] font-semibold text-[#109A58]">
                          Item baru ({getInventoryCategoryLabel(line.new_item_category)})
                        </p>
                      </div>

                      <div className="lg:col-span-4">
                        <label
                          htmlFor={`po-new-name-${index}`}
                          className="block text-[11px] font-medium text-[#1A2E26]"
                        >
                          Nama Item Inventori Baru *
                        </label>
                        <input
                          id={`po-new-name-${index}`}
                          type="text"
                          value={line.new_item_name}
                          onChange={(e) =>
                            handleUpdateLine(line.rowId, 'new_item_name', e.target.value)
                          }
                          placeholder="Misal: Sirup Hazelnut / Cup 12oz / Grinder"
                          className="mt-1 h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                        />
                        {(() => {
                          if (line.new_item_name.trim().length < 3) return null;
                          const suggestions = findSimilarInventoryItems({
                            name: line.new_item_name,
                            unit: line.new_item_unit,
                            inventory,
                            limit: 3,
                          });
                          if (suggestions.length === 0) return null;
                          return (
                            <div className="mt-1.5 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-2.5 py-2 text-[10px] leading-relaxed text-[#92400E]">
                              <p className="font-semibold">
                                Item serupa sudah ada — pilih agar stok tidak terpecah:
                              </p>
                              <div className="mt-1 space-y-0.5">
                                {suggestions.map((candidate) => (
                                  <button
                                    key={candidate.item.id}
                                    type="button"
                                    onClick={() =>
                                      handleUpdateLine(
                                        line.rowId,
                                        'inventory_item_id',
                                        candidate.item.id
                                      )
                                    }
                                    className="block w-full truncate text-left hover:underline"
                                  >
                                    {candidate.item.name} · {candidate.item.current_stock}{' '}
                                    {candidate.item.unit}
                                    {candidate.reason === 'exact' ? ' (nama & satuan sama)' : ''}
                                  </button>
                                ))}
                              </div>
                            </div>
                          );
                        })()}
                      </div>

                      <div className="lg:col-span-3">
                        <label
                          htmlFor={`po-new-category-${index}`}
                          className="block text-[11px] font-medium text-[#1A2E26]"
                        >
                          Kategori Inventori *
                        </label>
                        <SearchableSelect
                          id={`po-new-category-${index}`}
                          value={line.new_item_category}
                          onChange={(e) =>
                            handleUpdateLine(line.rowId, 'new_item_category', e.target.value)
                          }
                          className="mt-1 h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs font-medium text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                        >
                          {INVENTORY_CATEGORY_OPTIONS.map((opt) => (
                            <option key={opt.id} value={opt.id}>
                              {opt.label}
                            </option>
                          ))}
                        </SearchableSelect>
                      </div>

                      <div className="lg:col-span-2">
                        <label
                          htmlFor={`po-new-unit-${index}`}
                          className="block text-[11px] font-medium text-[#1A2E26]"
                        >
                          Satuan *
                        </label>
                        <input
                          id={`po-new-unit-${index}`}
                          type="text"
                          value={line.new_item_unit}
                          onChange={(e) =>
                            handleUpdateLine(line.rowId, 'new_item_unit', e.target.value)
                          }
                          placeholder="gr / ml / pcs / unit"
                          className="mt-1 h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                        />
                      </div>

                      {line.new_item_category !== 'asset' && (
                        <div className="lg:col-span-1">
                          <label
                            htmlFor={`po-new-min-${index}`}
                            className="block text-[11px] font-medium text-[#1A2E26] whitespace-nowrap"
                          >
                            Stok Min.
                          </label>
                          <input
                            id={`po-new-min-${index}`}
                            type="number"
                            min={0}
                            value={line.new_item_min_stock}
                            onChange={(e) =>
                              handleUpdateLine(line.rowId, 'new_item_min_stock', e.target.value)
                            }
                            className="mt-1 h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-2 text-xs text-[#1A2E26] tabular-nums focus:border-[#109A58] focus:outline-none"
                          />
                        </div>
                      )}

                      <div
                        className={
                          line.new_item_category === 'asset' ? 'lg:col-span-3' : 'lg:col-span-2'
                        }
                      >
                        <label
                          htmlFor={`po-new-sku-${index}`}
                          className="block text-[11px] font-medium text-[#1A2E26]"
                        >
                          SKU (Opsional)
                        </label>
                        <input
                          id={`po-new-sku-${index}`}
                          type="text"
                          value={line.new_item_sku}
                          onChange={(e) =>
                            handleUpdateLine(line.rowId, 'new_item_sku', e.target.value)
                          }
                          placeholder="Otomatis"
                          className="mt-1 h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 font-mono text-xs text-[#1A2E26] uppercase focus:border-[#109A58] focus:outline-none"
                        />
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Detailed Financial Breakdown: Voucher, Shipping, Service Fee & Net Invoice */}
        <div
          data-testid="po-financial-summary"
          className="grid grid-cols-1 gap-4 rounded-2xl border border-[#E5E7EB] bg-[#F9FAFB] p-4 lg:grid-cols-12"
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 lg:col-span-7">
            <div>
              <label
                htmlFor="po-voucher-discount"
                className="block text-[11px] font-semibold text-[#1A2E26]"
              >
                {purchaseChannel === 'marketplace'
                  ? 'Voucher / Diskon Marketplace (Rp)'
                  : 'Diskon Tambahan Nota (Rp)'}
              </label>
              <input
                id="po-voucher-discount"
                data-testid="po-voucher-input"
                type="number"
                min={0}
                step="any"
                value={marketplaceVoucher}
                onChange={(e) => setMarketplaceVoucher(e.target.value)}
                placeholder="0"
                className="mt-1 h-9 w-full rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-semibold text-[#109A58] tabular-nums focus:border-[#109A58] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="po-shipping-cost"
                className="block text-[11px] font-semibold text-[#1A2E26]"
              >
                Ongkos Kirim (Rp)
              </label>
              <input
                id="po-shipping-cost"
                data-testid="po-shipping-input"
                type="number"
                min={0}
                step="any"
                value={shippingCost}
                onChange={(e) => setShippingCost(e.target.value)}
                placeholder="0"
                className="mt-1 h-9 w-full rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-semibold text-[#1A2E26] tabular-nums focus:border-[#109A58] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="po-service-fee"
                className="block text-[11px] font-semibold text-[#1A2E26]"
              >
                Biaya Layanan / Admin (Rp)
              </label>
              <input
                id="po-service-fee"
                data-testid="po-service-fee-input"
                type="number"
                min={0}
                step="any"
                value={serviceFee}
                onChange={(e) => setServiceFee(e.target.value)}
                placeholder="0"
                className="mt-1 h-9 w-full rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-semibold text-[#1A2E26] tabular-nums focus:border-[#109A58] focus:outline-none"
              />
            </div>
          </div>

          <div className="space-y-1.5 rounded-xl border border-[#E5E7EB] bg-white p-3 text-xs lg:col-span-5">
            <div className="flex items-center justify-between text-[#6B7280]">
              <span>Subtotal Harga Bruto</span>
              <span className="font-semibold text-[#1A2E26] tabular-nums">
                {formatRupiah(invoiceSummary.subtotal_before_discount)}
              </span>
            </div>
            {invoiceSummary.total_item_discount > 0 && (
              <div className="flex items-center justify-between text-[#109A58]">
                <span>Diskon Produk</span>
                <span className="font-semibold tabular-nums">
                  -{formatRupiah(invoiceSummary.total_item_discount)}
                </span>
              </div>
            )}
            {invoiceSummary.marketplace_voucher_discount > 0 && (
              <div className="flex items-center justify-between text-[#109A58]">
                <span>
                  {purchaseChannel === 'marketplace'
                    ? `Voucher ${marketplaceName}`
                    : 'Diskon Tambahan Nota'}
                </span>
                <span className="font-semibold tabular-nums">
                  -{formatRupiah(invoiceSummary.marketplace_voucher_discount)}
                </span>
              </div>
            )}
            {invoiceSummary.shipping_cost > 0 && (
              <div className="flex items-center justify-between text-[#6B7280]">
                <span>Ongkos Kirim</span>
                <span className="font-semibold text-[#1A2E26] tabular-nums">
                  +{formatRupiah(invoiceSummary.shipping_cost)}
                </span>
              </div>
            )}
            {invoiceSummary.service_fee > 0 && (
              <div className="flex items-center justify-between text-[#6B7280]">
                <span>Biaya Layanan / Admin</span>
                <span className="font-semibold text-[#1A2E26] tabular-nums">
                  +{formatRupiah(invoiceSummary.service_fee)}
                </span>
              </div>
            )}
            <div className="flex items-center justify-between border-t border-dashed border-[#E5E7EB] pt-1.5">
              <span className="font-bold text-[#1A2E26]">Total Netto Dibayar</span>
              <span className="text-sm font-bold text-[#109A58] tabular-nums">
                {formatRupiah(invoiceSummary.net_invoice_total)}
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E5E7EB] pt-4">
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Catatan tambahan (opsional, misal: periode pembayaran, nomor rekening, referensi promo)..."
            className="h-10 min-w-[260px] flex-1 rounded-xl border border-[#E5E7EB] bg-[#F4F6F5] px-3.5 text-xs text-[#1A2E26] focus:border-[#109A58] focus:bg-white focus:outline-none"
          />
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[#109A58] px-6 text-xs font-semibold text-white transition-colors hover:bg-[#0D8A4E] disabled:opacity-50 whitespace-nowrap"
          >
            <ShoppingBag className="h-4 w-4" />
            <span>
              {submitting
                ? 'Menyimpan...'
                : lines.some((l) => l.mode === 'inventory')
                  ? 'Simpan Pembelian & Update Stok'
                  : 'Simpan Pengeluaran'}
            </span>
          </button>
        </div>
      </form>

      {/* Purchase & Expense History Table */}
      <div className="overflow-hidden rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF]">
        <div className="space-y-3 border-b border-[#E5E7EB] px-5 py-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-[#1A2E26]">
                Riwayat Pembelian &amp; Pengeluaran
              </h2>
              <p className="text-xs text-[#6B7280] tabular-nums">
                {filteredPurchases.length === purchases.length
                  ? `Total ${purchases.length} transaksi tercatat`
                  : `${filteredPurchases.length} cocok dari ${purchases.length} transaksi`}
              </p>
            </div>
            {hasActiveHistoryFilters && (
              <button
                type="button"
                onClick={() => {
                  setHistorySearch('');
                  setHistoryCategoryFilter('all');
                  setHistoryChannelFilter('all');
                  setHistoryPaymentFilter('all');
                  setHistoryStatusFilter('all');
                  setHistoryFundingSourceFilter('all');
                  setHistoryPayeeFilter('all');
                }}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs font-semibold text-[#6B7280] hover:border-[#109A58] hover:text-[#109A58]"
              >
                <X className="h-3.5 w-3.5" />
                <span>Reset Filter</span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative min-w-[220px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6B7280]" />
              <input
                type="search"
                data-testid="purchases-search-input"
                aria-label="Cari riwayat pembelian dan pengeluaran"
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                placeholder="Cari no. nota, penerima, pembayar, sumber dana, atau item..."
                className="h-9 w-full rounded-xl border border-[#E5E7EB] bg-[#F4F6F5] pl-8 pr-3 text-xs text-[#1A2E26] placeholder:text-[#6B7280] focus:border-[#109A58] focus:bg-white focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Filter className="hidden h-3.5 w-3.5 text-[#6B7280] sm:block" />
              <SearchableSelect
                data-testid="purchases-status-filter"
                aria-label="Filter status pembayaran pengeluaran"
                value={historyStatusFilter}
                onChange={(e) =>
                  setHistoryStatusFilter(e.target.value as ExpenseStatusFilterOption)
                }
                className={`h-9 rounded-xl border px-3 text-xs font-semibold focus:border-[#109A58] focus:outline-none ${
                  historyStatusFilter === 'tempo_unpaid' || historyStatusFilter === 'tempo_overdue'
                    ? 'border-[#F59E0B] bg-[#FFFBEB] text-[#B45309]'
                    : 'border-[#E5E7EB] bg-white text-[#1A2E26]'
                }`}
              >
                <option value="all">Semua Status Bayar</option>
                <option value="tempo_unpaid">
                  Belum Dibayar ({tempoSummary.unpaidCount})
                </option>
                <option value="tempo_overdue">
                  Lewat Jatuh Tempo ({tempoSummary.overdueCount})
                </option>
                <option value="tempo_paid">
                  Sudah Dibayar · Tempo ({tempoSummary.paidTempoCount})
                </option>
                <option value="cash_paid">Sudah Dibayar · Langsung</option>
              </SearchableSelect>

              <SearchableSelect
                data-testid="purchases-funding-source-filter"
                aria-label="Filter sumber pembayaran pengeluaran"
                value={historyFundingSourceFilter}
                onChange={(e) =>
                  setHistoryFundingSourceFilter(e.target.value as 'all' | ExpenseFundingSource)
                }
                className={`h-9 rounded-xl border px-3 text-xs font-semibold focus:border-[#109A58] focus:outline-none ${
                  historyFundingSourceFilter !== 'all'
                    ? 'border-[#109A58] bg-[#E6F5EE] text-[#0E7A45]'
                    : 'border-[#E5E7EB] bg-white text-[#1A2E26]'
                }`}
              >
                <option value="all">Semua Sumber Dana</option>
                {fundingSourceSummary.ordered.map((bucket) => (
                  <option key={bucket.source} value={bucket.source}>
                    {bucket.label} ({bucket.count})
                  </option>
                ))}
              </SearchableSelect>

              <SearchableSelect
                data-testid="purchases-payee-filter"
                aria-label="Filter pihak penerima pengeluaran"
                value={historyPayeeFilter}
                onChange={(e) =>
                  setHistoryPayeeFilter(e.target.value as 'all' | ExpensePayeeType)
                }
                className="h-9 rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
              >
                <option value="all">Semua Penerima</option>
                <option value="supplier">Supplier / Vendor</option>
                <option value="individual">Perorangan</option>
              </SearchableSelect>

              <SearchableSelect
                data-testid="purchases-category-filter"
                aria-label="Filter kategori pengeluaran"
                value={historyCategoryFilter}
                onChange={(e) =>
                  setHistoryCategoryFilter(e.target.value as ExpenseCategoryId | 'all')
                }
                className="h-9 rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
              >
                <option value="all">Semua Kategori ({purchases.length})</option>
                {EXPENSE_CATEGORIES.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.label}
                  </option>
                ))}
              </SearchableSelect>

              <SearchableSelect
                data-testid="purchases-channel-filter"
                aria-label="Filter kanal pembelian"
                value={historyChannelFilter}
                onChange={(e) =>
                  setHistoryChannelFilter(e.target.value as 'all' | PurchaseChannel)
                }
                className="h-9 rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
              >
                <option value="all">Semua Kanal</option>
                <option value="offline">Supplier / Offline</option>
                <option value="marketplace">Marketplace</option>
              </SearchableSelect>

              <SearchableSelect
                data-testid="purchases-payment-filter"
                aria-label="Filter metode pembayaran pengeluaran"
                value={historyPaymentFilter}
                onChange={(e) =>
                  setHistoryPaymentFilter(e.target.value as 'all' | ExpensePaymentMethod)
                }
                className="h-9 rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
              >
                <option value="all">Semua Metode</option>
                {(Object.keys(PAYMENT_METHOD_LABELS) as ExpensePaymentMethod[]).map((method) => (
                  <option key={method} value={method}>
                    {PAYMENT_METHOD_LABELS[method]}
                  </option>
                ))}
              </SearchableSelect>
            </div>
          </div>
        </div>

        {/* Mobile Card List */}
        <div className="divide-y divide-[#E5E7EB] md:hidden" data-testid="purchases-mobile-list">
          {paginatedPurchases.items.length === 0 ? (
            <div className="px-4 py-10 text-center text-xs text-[#6B7280]">
              {hasActiveHistoryFilters
                ? 'Tidak ada transaksi yang cocok.'
                : 'Belum ada catatan transaksi.'}
            </div>
          ) : (
            paginatedPurchases.items.map((po) => {
              const totalSavings =
                (po.total_item_discount ?? 0) + (po.marketplace_voucher_discount ?? 0);
              const poTerm = resolvePurchasePaymentTerm(po);
              const poStatus = resolvePurchasePaymentStatus(po);
              const poSource = resolvePurchasePaymentSource(po);
              const dueEval = evaluateTempoDueStatus(po);
              const payerLabel =
                po.paid_by_name?.trim() || (poStatus === 'paid' ? po.purchased_by_name : '');
              return (
                <div
                  key={po.id}
                  className={`space-y-2 px-4 py-3.5 text-xs ${
                    poStatus === 'unpaid' ? 'bg-[#FFFBEB]/35' : ''
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-[#1A2E26]">{po.supplier_name}</p>
                      <p className="mt-0.5 text-[11px] text-[#6B7280] tabular-nums">
                        <span className="font-mono font-semibold text-[#1A2E26]">
                          {po.invoice_number}
                        </span>{' '}
                        · {formatDateTime(po.purchase_date)}
                      </p>
                    </div>
                    <div className="shrink-0 text-right tabular-nums">
                      <p className="font-bold text-[#1A2E26]">{formatRupiah(po.total_cost)}</p>
                      {totalSavings > 0 && (
                        <p className="text-[10px] font-semibold text-[#109A58]">
                          Hemat {formatRupiah(totalSavings)}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px]">
                    <span
                      className={`font-semibold ${
                        poStatus === 'unpaid'
                          ? dueEval.state === 'overdue'
                            ? 'text-[#DC2626]'
                            : 'text-[#B45309]'
                          : 'text-[#109A58]'
                      }`}
                    >
                      {poStatus === 'unpaid'
                        ? 'Belum Dibayar'
                        : poTerm === 'tempo'
                          ? 'Lunas · Tempo'
                          : 'Lunas'}
                    </span>
                    <span className="text-[#9CA3AF]">·</span>
                    <span className="font-medium text-[#1A2E26]">
                      {getFundingSourceLabel(poSource)}
                    </span>
                    <span className="text-[#9CA3AF]">·</span>
                    <span className="text-[#6B7280]">
                      {getExpenseCategoryLabel(po.expense_category)}
                    </span>
                    {payerLabel && (
                      <>
                        <span className="text-[#9CA3AF]">·</span>
                        <span className="text-[#6B7280]">{payerLabel}</span>
                      </>
                    )}
                  </div>

                  {poStatus === 'unpaid' && po.due_date && (
                    <p
                      className={`text-[11px] tabular-nums ${
                        dueEval.state === 'overdue'
                          ? 'font-semibold text-[#DC2626]'
                          : 'text-[#6B7280]'
                      }`}
                    >
                      Jatuh tempo {formatDueDateShort(po.due_date)} ({dueEval.label})
                    </p>
                  )}

                  {po.items.length > 0 && (
                    <p className="line-clamp-2 text-[11px] text-[#6B7280]">
                      {po.items
                        .map((i) => `${i.item_name} (${i.quantity} ${i.unit})`)
                        .join(', ')}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() => setSettlingPurchase(po)}
                      className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-[11px] font-semibold ${
                        poStatus === 'unpaid'
                          ? 'border-[#109A58]/40 bg-[#E6F5EE] text-[#0E7A45]'
                          : 'border-[#E5E7EB] bg-white text-[#4B5563]'
                      }`}
                    >
                      {poStatus === 'unpaid' ? 'Tandai Dibayar' : 'Status Bayar'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedPurchase(po)}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#E5E7EB] px-2.5 text-[11px] font-semibold text-[#109A58]"
                    >
                      Rincian
                    </button>
                    {canEditFinance && (
                      <>
                        <button
                          type="button"
                          onClick={() => setEditingPurchase(po)}
                          aria-label={`Edit pengeluaran ${po.invoice_number}`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#E5E7EB] text-[#2563EB]"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setPendingDeletePurchase(po)}
                          aria-label={`Hapus pengeluaran ${po.invoice_number}`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#E5E7EB] text-[#EF4444]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="hidden overflow-x-auto md:block">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[#E5E7EB] bg-[#F4F6F5]/60 text-[11px] font-semibold text-[#6B7280]">
                <th className="px-3 py-3">No. Nota &amp; Tanggal</th>
                <th className="px-2.5 py-3">Kategori</th>
                <th className="px-2.5 py-3">Penerima</th>
                <th className="px-2.5 py-3">Status, Sumber &amp; Pembayar</th>
                <th className="px-2.5 py-3">Rincian Item / Biaya</th>
                <th className="px-2.5 py-3 text-right">Total Biaya</th>
                <th className="px-3 py-3 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB]">
              {paginatedPurchases.items.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-5 py-10 text-center text-xs text-[#6B7280]">
                    {hasActiveHistoryFilters
                      ? 'Tidak ada transaksi yang cocok dengan pencarian atau filter yang dipilih.'
                      : 'Belum ada catatan transaksi untuk kategori ini.'}
                  </td>
                </tr>
              ) : (
                paginatedPurchases.items.map((po) => {
                  const stockLinked = isInventoryLinkedExpenseCategory(po.expense_category);
                  const totalSavings =
                    (po.total_item_discount ?? 0) + (po.marketplace_voucher_discount ?? 0);
                  const poPayeeType = resolvePurchasePayeeType(po);
                  const poTerm = resolvePurchasePaymentTerm(po);
                  const poStatus = resolvePurchasePaymentStatus(po);
                  const poSource = resolvePurchasePaymentSource(po);
                  const dueEval = evaluateTempoDueStatus(po);
                  const payerLabel =
                    po.paid_by_name?.trim() ||
                    (poStatus === 'paid' ? po.purchased_by_name : '');
                  return (
                    <tr
                      key={po.id}
                      data-testid={`purchase-row-${po.id}`}
                      className={`hover:bg-[#F4F6F5]/50 ${
                        poStatus === 'unpaid' ? 'bg-[#FFFBEB]/35' : ''
                      }`}
                    >
                      <td className="px-3 py-3 whitespace-nowrap">
                        <div className="font-mono text-xs font-semibold text-[#1A2E26]">
                          {po.invoice_number}
                        </div>
                        <div className="mt-0.5 text-[11px] text-[#6B7280] tabular-nums">
                          {formatDateTime(po.purchase_date)}
                        </div>
                        {po.purchase_channel === 'marketplace' && (
                          <span className="mt-0.5 inline-flex items-center gap-1 font-sans text-[10px] font-semibold text-[#2563EB]">
                            <ShoppingCart className="h-2.5 w-2.5" />
                            {po.marketplace_name || 'Marketplace'}
                          </span>
                        )}
                      </td>
                      <td className="px-2.5 py-3 whitespace-nowrap">
                        <span
                          className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            stockLinked
                              ? 'bg-[#E6F5EE] text-[#109A58]'
                              : 'bg-[#F4F6F5] text-[#1A2E26]'
                          }`}
                        >
                          {getExpenseCategoryLabel(po.expense_category)}
                        </span>
                      </td>
                      <td className="max-w-[155px] px-2.5 py-3">
                        <div className="truncate text-xs font-semibold text-[#1A2E26]" title={po.supplier_name}>
                          {po.supplier_name}
                        </div>
                        <div className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-[#6B7280]">
                          {poPayeeType === 'individual' ? (
                            <User className="h-3 w-3 shrink-0 text-[#4B5563]" />
                          ) : (
                            <Building2 className="h-3 w-3 shrink-0 text-[#6B7280]" />
                          )}
                          <span>{getPayeeTypeLabel(poPayeeType)}</span>
                        </div>
                      </td>
                      <td className="min-w-[165px] max-w-[225px] px-2.5 py-3">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-1">
                            {poStatus === 'unpaid' ? (
                              <span
                                className={`inline-flex items-center gap-1 text-[11px] font-bold ${
                                  dueEval.state === 'overdue'
                                    ? 'text-[#DC2626]'
                                    : 'text-[#B45309]'
                                }`}
                              >
                                <Clock className="h-3 w-3 shrink-0" />
                                <span>Belum Dibayar</span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#109A58]">
                                <CheckCircle2 className="h-3 w-3 shrink-0" />
                                <span>{poTerm === 'tempo' ? 'Sudah Dibayar · Tempo' : 'Sudah Dibayar'}</span>
                              </span>
                            )}
                            <span
                              className={`inline-flex rounded-md border px-1.5 py-0.5 text-[10px] font-bold ${FUNDING_SOURCE_BADGE_STYLES[poSource]}`}
                            >
                              {getFundingSourceLabel(poSource)}
                            </span>
                          </div>
                          {payerLabel && (
                            <div className="text-[11px] text-[#374151]">
                              Oleh: <strong className="font-semibold text-[#1A2E26]">{payerLabel}</strong>
                            </div>
                          )}
                          {poStatus === 'unpaid' && po.due_date ? (
                            <div
                              className={`text-[10px] tabular-nums ${
                                dueEval.state === 'overdue'
                                  ? 'font-semibold text-[#DC2626]'
                                  : 'text-[#6B7280]'
                              }`}
                            >
                              Jatuh tempo {formatDueDateShort(po.due_date)} ({dueEval.label})
                            </div>
                          ) : poStatus === 'paid' && po.payment_method ? (
                            <div className="text-[10px] text-[#6B7280]">
                              {PAYMENT_METHOD_LABELS[po.settlement_payment_method ?? po.payment_method]}
                              {poTerm === 'tempo' && po.paid_at
                                ? ` · ${formatDueDateShort(po.paid_at)}`
                                : ''}
                            </div>
                          ) : null}
                        </div>
                      </td>
                      <td className="min-w-[130px] max-w-[205px] px-2.5 py-3 text-[11px] leading-snug text-[#6B7280]">
                        <div className="line-clamp-2">
                          {po.items
                            .map((i) =>
                              hasPurchaseItemConversion(i)
                                ? `${i.item_name} (${i.quantity} ${i.unit} → ${(i.stock_quantity ?? i.quantity).toLocaleString('id-ID')} ${i.stock_unit ?? i.unit})`
                                : i.package_count && i.package_size && i.package_size > 1
                                  ? `${i.item_name} (${i.package_count}×${i.package_size}${i.unit} = ${i.quantity} ${i.unit})`
                                  : `${i.item_name} (${i.quantity} ${i.unit})`
                            )
                            .join(', ')}
                        </div>
                      </td>
                      <td className="px-2.5 py-3 text-right text-xs font-bold text-[#1A2E26] tabular-nums whitespace-nowrap">
                        <div>{formatRupiah(po.total_cost)}</div>
                        {totalSavings > 0 && (
                          <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-[#109A58]">
                            <Tag className="h-2.5 w-2.5" />
                            Hemat {formatRupiah(totalSavings)}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1">
                          <button
                            type="button"
                            data-testid={`settle-purchase-btn-${po.id}`}
                            onClick={() => setSettlingPurchase(po)}
                            className={
                              poStatus === 'unpaid'
                                ? 'inline-flex items-center gap-1 rounded-lg border border-[#109A58]/40 bg-[#E6F5EE] px-2 py-1 text-[11px] font-semibold text-[#0E7A45] transition-colors hover:bg-[#109A58] hover:text-white'
                                : 'inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-2 py-1 text-[11px] font-medium text-[#4B5563] transition-colors hover:border-[#109A58] hover:text-[#109A58]'
                            }
                          >
                            {poStatus === 'unpaid' ? (
                              <>
                                <CheckCircle2 className="h-3 w-3" />
                                <span>Tandai Dibayar</span>
                              </>
                            ) : (
                              <>
                                <Wallet className="h-3 w-3" />
                                <span>Status Bayar</span>
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => setSelectedPurchase(po)}
                            className="inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-[11px] font-semibold text-[#109A58] hover:bg-[#E6F5EE]"
                          >
                            <ReceiptText className="h-3 w-3" />
                            <span>Rincian</span>
                          </button>
                          {canEditFinance && (
                            <>
                              <button
                                type="button"
                                data-testid={`edit-purchase-btn-${po.id}`}
                                onClick={() => setEditingPurchase(po)}
                                title="Edit pengeluaran"
                                aria-label={`Edit pengeluaran ${po.invoice_number}`}
                                className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-[#2563EB] hover:bg-[#EFF6FF]"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                data-testid={`delete-purchase-btn-${po.id}`}
                                onClick={() => setPendingDeletePurchase(po)}
                                title="Hapus pengeluaran"
                                aria-label={`Hapus pengeluaran ${po.invoice_number}`}
                                className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-[#EF4444] hover:bg-[#FEF2F2]"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <DataTablePagination
          currentPage={paginatedPurchases.currentPage}
          totalPages={paginatedPurchases.totalPages}
          totalItems={paginatedPurchases.totalItems}
          startIndex={paginatedPurchases.startIndex}
          endIndex={paginatedPurchases.endIndex}
          pageSize={historyPageSize}
          onPageChange={setHistoryPage}
          onPageSizeChange={(size) => {
            setHistoryPageSize(size);
            setHistoryPage(1);
          }}
          itemLabel="transaksi"
        />
      </div>
        </>
      )}

      {/* Purchase / Expense Detail Modal */}
      {selectedPurchase && (
        <ModalPortal>
          <div
            data-testid="purchase-detail-modal"
            className="fixed inset-0 z-[60] flex items-center justify-center bg-[#1A2E26]/45 p-4 backdrop-blur-[1px]"
            role="dialog"
            aria-modal="true"
            aria-label={`Rincian Nota ${selectedPurchase.invoice_number}`}
          >
            <div className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] shadow-xl">
              <div className="overflow-y-auto p-6">
            <div className="flex items-center justify-between border-b border-[#E5E7EB] pb-3.5">
              <div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="inline-flex rounded-full bg-[#E6F5EE] px-2.5 py-0.5 text-[11px] font-semibold text-[#109A58]">
                    {getExpenseCategoryLabel(selectedPurchase.expense_category)}
                  </span>
                  {selectedPurchase.purchase_channel === 'marketplace' && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#EFF6FF] px-2.5 py-0.5 text-[11px] font-semibold text-[#2563EB]">
                      <ShoppingCart className="h-3 w-3" />
                      {selectedPurchase.marketplace_name || 'Marketplace'}
                    </span>
                  )}
                </div>
                <h3 className="mt-1.5 text-base font-semibold text-[#1A2E26]">
                  Nota {selectedPurchase.invoice_number}
                </h3>
                <p className="mt-0.5 text-xs text-[#6B7280]">
                  {getPayeeTypeLabel(resolvePurchasePayeeType(selectedPurchase))}:{' '}
                  <strong className="text-[#1A2E26]">{selectedPurchase.supplier_name}</strong> ·{' '}
                  {formatDateTime(selectedPurchase.purchase_date)}
                  {selectedPurchase.payment_method
                    ? ` · ${PAYMENT_METHOD_LABELS[selectedPurchase.payment_method]}`
                    : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedPurchase(null)}
                aria-label="Tutup rincian pembelian"
                className="rounded-lg p-1 text-[#6B7280] hover:bg-[#F4F6F5]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div
              className={`mt-3.5 rounded-xl border p-3 text-xs ${
                resolvePurchasePaymentStatus(selectedPurchase) === 'unpaid'
                  ? 'border-[#FDE68A] bg-[#FFFBEB]'
                  : 'border-[#D1FAE5] bg-[#F4FBF7]'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 font-bold ${
                    resolvePurchasePaymentStatus(selectedPurchase) === 'unpaid'
                      ? 'text-[#B45309]'
                      : 'text-[#0E7A45]'
                  }`}
                >
                  {resolvePurchasePaymentStatus(selectedPurchase) === 'unpaid' ? (
                    <Clock className="h-3.5 w-3.5" />
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {getPaymentStatusLabel(resolvePurchasePaymentStatus(selectedPurchase))}
                    {resolvePurchasePaymentTerm(selectedPurchase) === 'tempo' ? ' · Tempo' : ''}
                  </span>
                </span>
                <span
                  className={`inline-flex rounded-md border px-2 py-0.5 text-[11px] font-bold ${
                    FUNDING_SOURCE_BADGE_STYLES[resolvePurchasePaymentSource(selectedPurchase)]
                  }`}
                >
                  Sumber: {getFundingSourceLabel(resolvePurchasePaymentSource(selectedPurchase))}
                </span>
              </div>
              <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#4B5563]">
                <span>
                  Dibayarkan oleh:{' '}
                  <strong className="text-[#1A2E26]">
                    {selectedPurchase.paid_by_name?.trim() ||
                      (resolvePurchasePaymentStatus(selectedPurchase) === 'paid'
                        ? selectedPurchase.purchased_by_name
                        : 'Belum ada')}
                  </strong>
                </span>
                {selectedPurchase.due_date && (
                  <span>Jatuh tempo: {formatDueDateShort(selectedPurchase.due_date)}</span>
                )}
              </div>
              {resolvePurchasePaymentStatus(selectedPurchase) === 'paid' &&
                selectedPurchase.paid_at && (
                  <p className="mt-1 text-[11px] text-[#4B5563]">
                    Tanggal bayar: {formatDateTime(selectedPurchase.paid_at)}
                    {selectedPurchase.settlement_payment_method
                      ? ` · via ${PAYMENT_METHOD_LABELS[selectedPurchase.settlement_payment_method]}`
                      : ''}
                    {selectedPurchase.settlement_notes
                      ? ` · ${selectedPurchase.settlement_notes}`
                      : ''}
                  </p>
                )}
            </div>

            <div className="mt-4 divide-y divide-[#E5E7EB]">
              {selectedPurchase.items.map((item, idx) => (
                <div
                  key={`${item.inventory_item_id ?? 'custom'}-${idx}`}
                  className="flex items-start justify-between gap-3 py-2.5 text-xs"
                >
                  <div>
                    <p className="font-semibold text-[#1A2E26]">{item.item_name}</p>
                    <p className="text-[#6B7280] tabular-nums">
                      {item.package_count && item.package_size && item.package_size > 1
                        ? `${item.package_count} kemasan × ${item.package_size} ${item.unit} = ${item.quantity} ${item.unit} · HPP ${formatRupiah(item.unit_price)}/${item.unit}`
                        : `${item.quantity} ${item.unit} × ${formatRupiah(item.unit_price)}/${item.unit}`}
                    </p>
                    {hasPurchaseItemConversion(item) && (
                      <p className="mt-0.5 text-[11px] font-semibold text-[#109A58] tabular-nums">
                        Konversi Stok &amp; HPP: {item.quantity.toLocaleString('id-ID')} {item.unit}{' '}
                        × {(item.stock_conversion_factor ?? 1).toLocaleString('id-ID')}{' '}
                        {item.stock_unit} = {(item.stock_quantity ?? item.quantity).toLocaleString('id-ID')}{' '}
                        {item.stock_unit} · HPP{' '}
                        {item.stock_unit_price && item.stock_unit_price < 100
                          ? `Rp ${item.stock_unit_price.toLocaleString('id-ID', { maximumFractionDigits: 2 })}`
                          : formatRupiah(Math.round(item.stock_unit_price ?? 0))}
                        /{item.stock_unit}
                      </p>
                    )}
                    {(item.item_discount ?? 0) > 0 && (
                      <p className="mt-0.5 text-[11px] font-semibold text-[#109A58] tabular-nums">
                        Diskon Produk: -{formatRupiah(item.item_discount ?? 0)}
                      </p>
                    )}
                  </div>
                  <span className="shrink-0 font-bold text-[#1A2E26] tabular-nums">
                    {formatRupiah(
                      item.net_line_total ?? Math.round(item.quantity * item.unit_price)
                    )}
                  </span>
                </div>
              ))}
            </div>

            {((selectedPurchase.total_item_discount ?? 0) > 0 ||
              (selectedPurchase.marketplace_voucher_discount ?? 0) > 0 ||
              (selectedPurchase.shipping_cost ?? 0) > 0 ||
              (selectedPurchase.service_fee ?? 0) > 0) && (
              <div className="mt-3 space-y-1 rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] p-3 text-xs">
                {selectedPurchase.subtotal_before_discount !== undefined && (
                  <div className="flex justify-between text-[#6B7280]">
                    <span>Subtotal Harga Bruto</span>
                    <span className="font-semibold text-[#1A2E26] tabular-nums">
                      {formatRupiah(selectedPurchase.subtotal_before_discount)}
                    </span>
                  </div>
                )}
                {(selectedPurchase.total_item_discount ?? 0) > 0 && (
                  <div className="flex justify-between text-[#109A58]">
                    <span>Diskon Produk</span>
                    <span className="font-semibold tabular-nums">
                      -{formatRupiah(selectedPurchase.total_item_discount ?? 0)}
                    </span>
                  </div>
                )}
                {(selectedPurchase.marketplace_voucher_discount ?? 0) > 0 && (
                  <div className="flex justify-between text-[#109A58]">
                    <span>Voucher / Diskon Marketplace</span>
                    <span className="font-semibold tabular-nums">
                      -{formatRupiah(selectedPurchase.marketplace_voucher_discount ?? 0)}
                    </span>
                  </div>
                )}
                {(selectedPurchase.shipping_cost ?? 0) > 0 && (
                  <div className="flex justify-between text-[#6B7280]">
                    <span>Ongkos Kirim</span>
                    <span className="font-semibold text-[#1A2E26] tabular-nums">
                      +{formatRupiah(selectedPurchase.shipping_cost ?? 0)}
                    </span>
                  </div>
                )}
                {(selectedPurchase.service_fee ?? 0) > 0 && (
                  <div className="flex justify-between text-[#6B7280]">
                    <span>Biaya Layanan / Admin</span>
                    <span className="font-semibold text-[#1A2E26] tabular-nums">
                      +{formatRupiah(selectedPurchase.service_fee ?? 0)}
                    </span>
                  </div>
                )}
              </div>
            )}

            {selectedPurchase.notes && (
              <p className="mt-3 rounded-xl bg-[#F4F6F5] px-3 py-2 text-xs text-[#4B5563]">
                Catatan: {selectedPurchase.notes}
              </p>
            )}

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-dashed border-[#E5E7EB] pt-3.5">
              <span className="text-xs font-medium text-[#6B7280]">
                Dicatat oleh {selectedPurchase.purchased_by_name}
              </span>
              <span className="text-base font-bold text-[#109A58] tabular-nums">
                {formatRupiah(selectedPurchase.total_cost)}
              </span>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-[#E5E7EB] pt-3.5">
              <button
                type="button"
                onClick={() => {
                  const target = selectedPurchase;
                  setSelectedPurchase(null);
                  setSettlingPurchase(target);
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#109A58]/40 bg-[#E6F5EE] px-3.5 text-xs font-semibold text-[#0E7A45] hover:bg-[#109A58] hover:text-white"
              >
                <Wallet className="h-3.5 w-3.5" />
                <span>
                  {resolvePurchasePaymentStatus(selectedPurchase) === 'unpaid'
                    ? 'Tandai Dibayar'
                    : 'Ubah Status / Sumber Dana'}
                </span>
              </button>
              {canEditFinance && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const target = selectedPurchase;
                      setSelectedPurchase(null);
                      setEditingPurchase(target);
                    }}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#2563EB]/30 bg-[#EFF6FF] px-3.5 text-xs font-semibold text-[#2563EB] hover:bg-[#DBEAFE]"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    <span>Edit Pengeluaran</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const target = selectedPurchase;
                      setSelectedPurchase(null);
                      setPendingDeletePurchase(target);
                    }}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#EF4444]/30 bg-[#FEF2F2] px-3.5 text-xs font-semibold text-[#DC2626] hover:bg-[#FEE2E2]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Hapus Data</span>
                  </button>
                </>
              )}
            </div>
              </div>
            </div>
          </div>
        </ModalPortal>
      )}

      {/* Payment Status, Payer & Funding Source Update Modal */}
      {settlingPurchase && (
        <TempoSettlementModal
          purchase={settlingPurchase}
          defaultPayerName={auditActor.name}
          payerSuggestions={payerSuggestions}
          onClose={() => setSettlingPurchase(null)}
          onConfirm={async ({
            nextStatus,
            paymentSource: nextSource,
            paidByName: nextPayer,
            settlementMethod,
            settlementDate,
            settlementNotes,
          }) => {
            const res = await updatePurchasePaymentStatus({
              purchaseId: settlingPurchase.id,
              nextStatus,
              paymentSource: nextSource,
              paidByName: nextPayer,
              settlementMethod,
              settlementDate,
              settlementNotes,
              actor: auditActor,
              enableSupabaseSync: liveSupabaseEnabled,
            });
            if (res.ok && res.purchase) {
              setSavedMsg(
                `Pembayaran "${res.purchase.supplier_name}" (${res.purchase.invoice_number}) ditandai ${getPaymentStatusLabel(nextStatus)} · Sumber: ${getFundingSourceLabel(resolvePurchasePaymentSource(res.purchase))}${
                  res.purchase.paid_by_name ? ` · Oleh: ${res.purchase.paid_by_name}` : ''
                }.`
              );
              window.setTimeout(() => setSavedMsg(null), 7000);
            }
            return res;
          }}
        />
      )}

      {/* Owner-Only Edit Purchase Modal */}
      {editingPurchase && canEditFinance && (
        <EditPurchaseModal
          purchase={editingPurchase}
          actorName={auditActor.name}
          payerSuggestions={payerSuggestions}
          onClose={() => setEditingPurchase(null)}
          onSave={async (patch) => {
            const res = await updatePurchase({
              purchaseId: editingPurchase.id,
              patch,
              actor: auditActor,
              enableSupabaseSync: liveSupabaseEnabled,
            });
            if (res.ok && res.purchase) {
              setSavedMsg(
                `Pengeluaran "${res.purchase.supplier_name}" (${res.purchase.invoice_number}) berhasil diperbarui dan dicatat di Log Aktivitas atas nama ${auditActor.name}.`
              );
              window.setTimeout(() => setSavedMsg(null), 7000);
            }
            return res;
          }}
        />
      )}

      {/* Owner-Only Delete Purchase Confirmation */}
      <ConfirmDialog
        open={Boolean(pendingDeletePurchase)}
        variant="danger"
        title="Hapus Data Pengeluaran?"
        description={
          pendingDeletePurchase ? (
            <span>
              Nota <strong>{pendingDeletePurchase.invoice_number}</strong> (
              <strong>{pendingDeletePurchase.supplier_name}</strong> ·{' '}
              <strong>{formatRupiah(pendingDeletePurchase.total_cost)}</strong>) akan dihapus dari
              laporan keuangan, stok terkait disesuaikan kembali, dan penghapusan dicatat di{' '}
              <strong>Log Aktivitas Sistem</strong> atas nama <strong>{auditActor.name}</strong>.
            </span>
          ) : null
        }
        confirmLabel="Ya, Hapus Pengeluaran"
        onCancel={() => setPendingDeletePurchase(null)}
        onConfirm={async () => {
          if (!pendingDeletePurchase) return;
          const target = pendingDeletePurchase;
          setPendingDeletePurchase(null);
          const res = await deletePurchase({
            purchaseId: target.id,
            actor: auditActor,
            enableSupabaseSync: liveSupabaseEnabled,
          });
          if (res.ok) {
            setSavedMsg(
              `Pengeluaran "${target.supplier_name}" (${target.invoice_number}) berhasil dihapus dan dicatat di Log Aktivitas atas nama ${auditActor.name}.`
            );
            window.setTimeout(() => setSavedMsg(null), 7000);
          } else {
            setErrorMsg(res.error ?? 'Gagal menghapus data pengeluaran.');
          }
        }}
      />

      {/* Delete Restock Request(s) Confirmation */}
      <ConfirmDialog
        open={Boolean(pendingDeleteRestock)}
        variant="danger"
        title={
          pendingDeleteRestock?.mode === 'all'
            ? `Hapus ${pendingDeleteRestock.count} Permintaan Restock?`
            : 'Hapus Permintaan Restock?'
        }
        description={
          pendingDeleteRestock?.mode === 'all' ? (
            <span>
              Seluruh <strong>{pendingDeleteRestock.count} kartu permintaan restock</strong> dari
              tim akan dihapus permanen dari tampilan maupun database.
            </span>
          ) : pendingDeleteRestock ? (
            <span>
              Permintaan restock untuk <strong>{pendingDeleteRestock.itemName}</strong> akan dihapus
              permanen dari tampilan maupun database.
            </span>
          ) : null
        }
        confirmLabel={
          pendingDeleteRestock?.mode === 'all' ? 'Ya, Hapus Semua' : 'Ya, Hapus Permintaan'
        }
        onCancel={() => setPendingDeleteRestock(null)}
        onConfirm={async () => {
          if (!pendingDeleteRestock) return;
          const target = pendingDeleteRestock;
          setPendingDeleteRestock(null);
          if (target.mode === 'single') {
            setDeletingRestockId(target.id);
            const res = await deleteRestockRequest(target.id);
            setDeletingRestockId(null);
            if (res.ok) {
              setSavedMsg(
                `Permintaan restock "${target.itemName}" berhasil dihapus dari tampilan & database.`
              );
              window.setTimeout(() => setSavedMsg(null), 5000);
            } else {
              setErrorMsg(res.error ?? 'Gagal menghapus permintaan restock dari database.');
            }
          } else {
            setDeletingRestockId('__all__');
            const res = await deleteAllRestockRequests(target.ids);
            setDeletingRestockId(null);
            if (res.ok) {
              setSavedMsg(
                `${res.deletedCount} permintaan restock berhasil dihapus dari tampilan & database.`
              );
              window.setTimeout(() => setSavedMsg(null), 5000);
            } else {
              setErrorMsg(res.error ?? 'Gagal menghapus daftar permintaan restock dari database.');
            }
          }
        }}
      />
      {/* Finance-to-HPP Unit Conversion Audit Modal */}
      {unitConversionModalOpen && (
        <PurchaseUnitConversionModal
          proposals={unitConversionScan.proposals}
          inventory={inventory}
          onClose={() => setUnitConversionModalOpen(false)}
          onApply={async (decisions) => {
            const res = await applyPurchaseUnitConversions({
              decisions,
              enableSupabaseSync: liveSupabaseEnabled,
            });
            if (res.supabaseError) {
              setSavedMsg(
                `Konversi satuan diterapkan (${res.appliedLinesCount} item, ${res.touchedInventoryCount} stok Inventori diperbarui), namun sebagian gagal sinkron cloud: ${res.supabaseError}`
              );
            } else if (res.appliedLinesCount > 0) {
              setSavedMsg(
                `Berhasil menyesuaikan konversi satuan HPP untuk ${res.appliedLinesCount} item (${res.touchedInventoryCount} item Inventori diperbarui). Qty asli & Total Biaya Keuangan tetap utuh.`
              );
            }
            window.setTimeout(() => setSavedMsg(null), 9000);
          }}
        />
      )}
    </div>
  );
}
