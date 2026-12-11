import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Boxes,
  CheckCircle2,
  Layers,
  Package,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { ConfirmDialog } from '../components/common/ConfirmDialog';
import { DataTablePagination } from '../components/common/DataTablePagination';
import { ModalPortal } from '../components/common/ModalPortal';
import { ModuleRefreshButton } from '../components/common/ModuleRefreshButton';
import { PeriodicExcelExport } from '../components/common/PeriodicExcelExport';
import { InventoryItemModal } from '../components/inventory/InventoryItemModal';
import { InventoryPrepModal } from '../components/inventory/InventoryPrepModal';
import { useAuth } from '../context/AuthContext';
import { useStore, type InventoryItemInput } from '../context/StoreContext';
import { getInventoryStockStatus } from '../services/operationsService';
import type { AssetCondition, InventoryItem, ItemCategoryType } from '../types';
import { buildInventoryExcelData } from '../utils/excelExport';
import {
  buildInventoryStockViewMap,
  getInventoryStockView,
  isInventoryLowStockWithPrep,
} from '../utils/inventoryPrep';
import {
  getDefaultExpenseCategoryForInventory,
  getExpenseCategoryLabel,
} from '../utils/expenseCategories';
import {
  calculateFinanceGroundedValuation,
  computeSafeInventoryItemValuation,
} from '../utils/financeAnalytics';
import { formatDateTime, formatRupiah } from '../utils/format';
import { DEFAULT_PAGE_SIZE, paginateItems } from '../utils/pagination';
import { SearchableSelect } from '../components/common/SearchableSelect';

interface InventoryPageProps {
  searchQuery: string;
}

const TABS: Array<{ id: ItemCategoryType; label: string }> = [
  { id: 'raw_material', label: 'Bahan Baku' },
  { id: 'packaging', label: 'Kemasan' },
  { id: 'asset', label: 'Aset Coffee Shop' },
  { id: 'operational', label: 'Operasional & Lainnya' },
];

const ASSET_CONDITIONS: AssetCondition[] = ['Baik', 'Perlu Servis', 'Rusak'];

export function InventoryPage({ searchQuery }: InventoryPageProps) {
  const { authMode, canManageInventory } = useAuth();
  const {
    inventory,
    menus,
    purchases,
    opnameLogs,
    settings,
    addInventoryItem,
    updateInventoryItem,
    deleteInventoryItem,
    updateAssetCondition,
    inventoryPrepComponents,
    saveInventoryPrepComponents,
    unlinkedFinanceInventorySummary,
    financeInventorySyncError,
    syncPurchasesToInventory,
  } = useStore();
  const liveSupabaseEnabled = authMode === 'supabase';

  const [activeTab, setActiveTab] = useState<ItemCategoryType>('raw_material');
  const [localSearch, setLocalSearch] = useState('');
  const [stockFilter, setStockFilter] = useState<'all' | 'ok' | 'low' | 'critical'>('all');
  const [conditionFilter, setConditionFilter] = useState<'all' | AssetCondition>('all');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<InventoryItem | null>(null);
  const [deletingItem, setDeletingItem] = useState<InventoryItem | null>(null);
  const [prepModalItem, setPrepModalItem] = useState<InventoryItem | null>(null);
  const [pendingItemEdit, setPendingItemEdit] = useState<{
    id: string;
    data: InventoryItemInput;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [syncingFromFinance, setSyncingFromFinance] = useState(false);
  const [conditionModalAsset, setConditionModalAsset] = useState<InventoryItem | null>(null);
  const [nextCondition, setNextCondition] = useState<AssetCondition>('Baik');
  const [feedbackBanner, setFeedbackBanner] = useState<{
    message: string;
    tone: 'success' | 'error';
  } | null>(null);

  const combinedSearch = (localSearch || searchQuery).trim().toLowerCase();

  useEffect(() => {
    setCurrentPage(1);
  }, [activeTab, combinedSearch, stockFilter, conditionFilter]);

  const showFeedback = (msg: string, tone: 'success' | 'error' = 'success') => {
    setFeedbackBanner({ message: msg, tone });
    window.setTimeout(() => setFeedbackBanner(null), tone === 'error' ? 9000 : 6000);
  };

  const handleSyncFromFinance = async () => {
    if (syncingFromFinance) return;
    setSyncingFromFinance(true);
    try {
      const res = await syncPurchasesToInventory({ enableSupabaseSync: liveSupabaseEnabled });
      if (res.linkedLinesCount === 0) {
        showFeedback(
          'Semua item Bahan Baku, Kemasan & Perlengkapan, dan Aset dari data Keuangan sudah tersinkron ke Inventori & Stock Opname.'
        );
      } else if (res.supabaseError) {
        showFeedback(
          `Berhasil memuat ${res.createdCount} item baru & memperbarui ${res.updatedCount} stok di sesi ini, tetapi gagal simpan ke database cloud: ${res.supabaseError}`,
          'error'
        );
      } else {
        showFeedback(
          `Sinkronisasi selesai: ${res.createdCount} item baru ditambahkan & ${res.updatedCount} stok diperbarui dari ${res.touchedPurchasesCount} transaksi Keuangan. Item kini tersedia di Inventori, Menu & HPP, serta Stock Opname.`
        );
      }
    } finally {
      setSyncingFromFinance(false);
    }
  };

  const tabCounts = useMemo(() => {
    return {
      raw_material: inventory.filter((i) => i.category_type === 'raw_material').length,
      packaging: inventory.filter((i) => i.category_type === 'packaging').length,
      asset: inventory.filter((i) => i.category_type === 'asset').length,
      operational: inventory.filter((i) => i.category_type === 'operational').length,
    };
  }, [inventory]);

  const inventoryStockViews = useMemo(
    () => buildInventoryStockViewMap(inventory, inventoryPrepComponents),
    [inventory, inventoryPrepComponents]
  );

  const filteredItems = useMemo(() => {
    const q = combinedSearch;
    return inventory.filter((item) => {
      if (item.category_type !== activeTab) return false;
      if (activeTab === 'asset') {
        if (conditionFilter !== 'all' && (item.asset_condition ?? 'Baik') !== conditionFilter) {
          return false;
        }
      } else if (stockFilter !== 'all') {
        const status = getInventoryStockStatus({
          ...item,
          current_stock: getInventoryStockView(item, inventoryStockViews).effectiveStock,
        });
        if (status !== stockFilter) return false;
      }
      if (!q) return true;
      const expLabel = getExpenseCategoryLabel(
        item.expense_category ?? getDefaultExpenseCategoryForInventory(item.category_type)
      ).toLowerCase();
      return (
        item.name.toLowerCase().includes(q) ||
        item.sku.toLowerCase().includes(q) ||
        expLabel.includes(q)
      );
    });
  }, [
    inventory,
    activeTab,
    combinedSearch,
    stockFilter,
    conditionFilter,
    inventoryStockViews,
  ]);

  const paginatedItems = useMemo(
    () => paginateItems(filteredItems, currentPage, pageSize),
    [filteredItems, currentPage, pageSize]
  );

  const categorySummary = useMemo(() => {
    const itemsInTab = inventory.filter((i) => i.category_type === activeTab);
    const financeValuation = calculateFinanceGroundedValuation(purchases, inventory);
    const useFinanceBasis =
      financeValuation.valuationSource === 'finance_purchases' && activeTab !== 'operational';

    const totalValuation = useFinanceBasis
      ? activeTab === 'asset'
        ? financeValuation.totalAssetValue
        : activeTab === 'raw_material'
          ? financeValuation.totalRawMaterialValue
          : financeValuation.totalPackagingValue
      : itemsInTab.reduce(
          (sum, item) => sum + computeSafeInventoryItemValuation(item, purchases),
          0
        );

    const alertCount =
      activeTab === 'asset'
        ? itemsInTab.filter((i) => i.asset_condition && i.asset_condition !== 'Baik').length
        : itemsInTab.filter((i) =>
            isInventoryLowStockWithPrep(i, getInventoryStockView(i, inventoryStockViews))
          ).length;
    return {
      totalItems: itemsInTab.length,
      totalValuation,
      alertCount,
      useFinanceBasis,
    };
  }, [inventory, inventoryStockViews, purchases, activeTab]);

  const menusUsingDeletingItem = useMemo(() => {
    if (!deletingItem) return [];
    return menus.filter((m) =>
      m.recipes.some((r) => r.inventory_item_id === deletingItem.id)
    );
  }, [deletingItem, menus]);

  const handleOpenAdd = () => {
    setEditingItem(null);
    setModalOpen(true);
  };

  const handleOpenEdit = (item: InventoryItem) => {
    setEditingItem(item);
    setModalOpen(true);
  };

  const handleSaveItem = async (data: InventoryItemInput, editingId: string | null) => {
    if (editingId) {
      setPendingItemEdit({ id: editingId, data });
      return;
    }
    const created = await addInventoryItem({
      ...data,
      enableSupabaseSync: liveSupabaseEnabled,
    });
    setActiveTab(created.category_type);
    showFeedback(
      `Item "${created.name}" (${created.sku}) ditambahkan dan siap digunakan di resep HPP & pembelian.`
    );
  };

  const handleConfirmDelete = async () => {
    if (!deletingItem || confirmBusy) return;
    const itemName = deletingItem.name;
    setConfirmBusy(true);
    try {
      const { ok, affectedMenuCount, error } = await deleteInventoryItem(
        deletingItem.id,
        liveSupabaseEnabled
      );
      setDeletingItem(null);
      if (!ok) {
        showFeedback(
          `Gagal menghapus "${itemName}": ${error || 'Tidak dapat menghapus dari database.'}`,
          'error'
        );
        return;
      }
      showFeedback(
        affectedMenuCount > 0
          ? `Item "${itemName}" dihapus & dilepas dari ${affectedMenuCount} resep menu.`
          : `Item "${itemName}" berhasil dihapus dari inventori.`
      );
    } finally {
      setConfirmBusy(false);
    }
  };

  const handleOpenConditionModal = (asset: InventoryItem) => {
    setConditionModalAsset(asset);
    setNextCondition(asset.asset_condition ?? 'Baik');
  };

  const handleSaveAssetCondition = async () => {
    if (!conditionModalAsset) return;
    await updateAssetCondition(conditionModalAsset.id, nextCondition, liveSupabaseEnabled);
    showFeedback(`Kondisi aset "${conditionModalAsset.name}" diperbarui menjadi "${nextCondition}".`);
    setConditionModalAsset(null);
  };

  const renderConditionBadge = (condition: AssetCondition = 'Baik') => {
    if (condition === 'Rusak') {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-[#FEF2F2] px-2.5 py-1 text-xs font-semibold text-[#EF4444]">
          <AlertTriangle className="h-3.5 w-3.5" />
          Rusak
        </span>
      );
    }
    if (condition === 'Perlu Servis') {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-[#FFFBEB] px-2.5 py-1 text-xs font-semibold text-[#D97706]">
          <Wrench className="h-3.5 w-3.5" />
          Perlu Servis
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-[#E6F5EE] px-2.5 py-1 text-xs font-semibold text-[#109A58]">
        <CheckCircle2 className="h-3.5 w-3.5" />
        Baik
      </span>
    );
  };

  return (
    <div className="mx-auto max-w-6xl space-y-5 p-4 lg:p-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-[#1A2E26]">Inventori Bahan Baku &amp; Aset</h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <ModuleRefreshButton />
          <PeriodicExcelExport
            moduleTitle="Inventori"
            description="Tarik master stok, valuasi aset/bahan, serta riwayat mutasi pembelian & opname per periode."
            testId="export-inventory-excel"
            buildExport={({ startDate, endDate }) =>
              buildInventoryExcelData({
                inventory,
                purchases,
                opnameLogs,
                startDate,
                endDate,
                shopName: settings.shopName,
              })
            }
          />

          {canManageInventory && (
            <button
              type="button"
              onClick={handleSyncFromFinance}
              disabled={syncingFromFinance}
              data-testid="sync-finance-inventory-toolbar-btn"
              className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-[#109A58]/40 bg-[#E6F5EE]/70 px-3.5 text-xs font-semibold text-[#109A58] transition-colors hover:border-[#109A58] hover:bg-[#E6F5EE] disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncingFromFinance ? 'animate-spin' : ''}`} />
              <span>{syncingFromFinance ? 'Menyinkronkan...' : 'Sinkron dari Keuangan'}</span>
              {unlinkedFinanceInventorySummary.unlinkedLinesCount > 0 && (
                <span className="ml-0.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-[#109A58] px-1.5 text-[10px] font-bold text-white tabular-nums">
                  {unlinkedFinanceInventorySummary.unlinkedLinesCount}
                </span>
              )}
            </button>
          )}

          {canManageInventory && (
            <button
              type="button"
              onClick={handleOpenAdd}
              className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[#109A58] px-5 text-xs font-semibold text-white transition-colors hover:bg-[#0D8A4E] whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              <span>Tambah Item Inventori</span>
            </button>
          )}
        </div>
      </div>

      {canManageInventory && unlinkedFinanceInventorySummary.unlinkedLinesCount > 0 && (
        <div
          data-testid="unlinked-finance-inventory-banner"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#109A58]/30 bg-[#E6F5EE]/70 px-4 py-3.5"
        >
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-[#1A2E26]">
              {unlinkedFinanceInventorySummary.uniqueItemNamesCount} item ({unlinkedFinanceInventorySummary.unlinkedLinesCount} baris) dari{' '}
              {unlinkedFinanceInventorySummary.unlinkedPurchasesCount} transaksi Keuangan belum tersinkron ke Inventori.
            </p>
          </div>
          <button
            type="button"
            onClick={handleSyncFromFinance}
            disabled={syncingFromFinance}
            data-testid="unlinked-finance-inventory-banner-btn"
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl bg-[#109A58] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#0D8A4E] disabled:opacity-50 whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncingFromFinance ? 'animate-spin' : ''}`} />
            <span>{syncingFromFinance ? 'Menyinkronkan...' : 'Sinkronkan Sekarang'}</span>
          </button>
        </div>
      )}

      {financeInventorySyncError && !feedbackBanner && (
        <div
          role="alert"
          data-testid="inventory-sync-error-banner"
          className="flex items-center gap-2.5 rounded-xl border border-[#EF4444]/40 bg-[#FEF2F2] px-4 py-3 text-xs font-medium text-[#DC2626]"
        >
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>
            Sinkronisasi otomatis item Keuangan ke database cloud gagal: {financeInventorySyncError}.
            Pastikan skema tabel &amp; policy RLS terbaru sudah dijalankan di Supabase.
          </span>
        </div>
      )}

      {feedbackBanner && (
        <div
          role="status"
          data-testid="inventory-feedback-banner"
          className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs font-semibold ${
            feedbackBanner.tone === 'error'
              ? 'border-[#EF4444]/40 bg-[#FEF2F2] text-[#DC2626]'
              : 'border-[#109A58]/30 bg-[#E6F5EE] text-[#109A58]'
          }`}
        >
          <span className="flex items-center gap-2">
            {feedbackBanner.tone === 'error' ? (
              <AlertTriangle className="h-4 w-4 shrink-0" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            )}
            {feedbackBanner.message}
          </span>
          <button
            type="button"
            onClick={() => setFeedbackBanner(null)}
            aria-label="Tutup notifikasi inventori"
            className={
              feedbackBanner.tone === 'error'
                ? 'text-[#DC2626] hover:text-[#991B1B]'
                : 'text-[#109A58] hover:text-[#0D8A4E]'
            }
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Category Tabs & Summary Strip */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div
          role="tablist"
          aria-label="Kategori Inventori"
          className="inline-flex flex-wrap rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] p-1"
        >
          {TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                activeTab === tab.id
                  ? 'bg-[#E6F5EE] text-[#109A58]'
                  : 'text-[#6B7280] hover:text-[#1A2E26]'
              }`}
            >
              {tab.label}{' '}
              <span className="ml-1 opacity-75 tabular-nums">({tabCounts[tab.id]})</span>
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <div
            data-testid="inventory-category-valuation"
            className="flex items-center gap-2 rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] px-3.5 py-2"
          >
            <Boxes className="h-4 w-4 text-[#109A58]" />
            <span className="text-[#6B7280]">
              {categorySummary.useFinanceBasis ? 'Nilai Data Keuangan:' : 'Estimasi Nilai:'}
            </span>
            <span className="font-bold text-[#1A2E26] tabular-nums">
              {formatRupiah(Math.round(categorySummary.totalValuation))}
            </span>
          </div>
          {categorySummary.alertCount > 0 && (
            <div className="flex items-center gap-1.5 rounded-xl border border-[#EF4444]/30 bg-[#FEF2F2] px-3.5 py-2 font-semibold text-[#EF4444] tabular-nums">
              <AlertTriangle className="h-3.5 w-3.5" />
              <span>
                {categorySummary.alertCount}{' '}
                {activeTab === 'asset' ? 'aset butuh perhatian' : 'item perlu restock'}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Inventory Table */}
      <div className="overflow-hidden rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF]">
        {/* Inline Search & Filter Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E7EB] px-5 py-3.5">
          <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B7280]" />
            <input
              type="search"
              data-testid="inventory-search-input"
              value={localSearch}
              onChange={(e) => setLocalSearch(e.target.value)}
              placeholder="Cari nama item, SKU, atau kategori..."
              aria-label="Cari item inventori"
              className="h-9 w-full rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] pl-9 pr-3 text-xs text-[#1A2E26] placeholder:text-[#6B7280] focus:border-[#109A58] focus:bg-white focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activeTab === 'asset' ? (
              <SearchableSelect
                aria-label="Filter kondisi aset"
                data-testid="inventory-condition-filter"
                value={conditionFilter}
                onChange={(e) => setConditionFilter(e.target.value as 'all' | AssetCondition)}
                className="h-9 rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
              >
                <option value="all">Semua Kondisi Aset</option>
                {ASSET_CONDITIONS.map((cond) => (
                  <option key={cond} value={cond}>
                    {cond}
                  </option>
                ))}
              </SearchableSelect>
            ) : (
              <SearchableSelect
                aria-label="Filter status stok"
                data-testid="inventory-stock-filter"
                value={stockFilter}
                onChange={(e) =>
                  setStockFilter(e.target.value as 'all' | 'ok' | 'low' | 'critical')
                }
                className="h-9 rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
              >
                <option value="all">Semua Status Stok</option>
                <option value="ok">Aman</option>
                <option value="low">Stok Menipis</option>
                <option value="critical">Stok Kritis</option>
              </SearchableSelect>
            )}

            {(localSearch || stockFilter !== 'all' || conditionFilter !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  setLocalSearch('');
                  setStockFilter('all');
                  setConditionFilter('all');
                }}
                className="inline-flex h-9 items-center gap-1 rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-semibold text-[#6B7280] hover:bg-[#F4F6F5] hover:text-[#1A2E26]"
              >
                <X className="h-3.5 w-3.5" />
                <span>Reset</span>
              </button>
            )}
          </div>
        </div>

        {paginatedItems.items.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-14 text-center">
            <Package className="h-9 w-9 text-[#6B7280]/50" />
            <p className="mt-3 text-sm font-semibold text-[#1A2E26]">Belum ada item di kategori ini</p>
          </div>
        ) : (
          <>
          {/* Mobile Card List */}
          <div className="divide-y divide-[#E5E7EB] md:hidden" data-testid="inventory-mobile-list">
            {paginatedItems.items.map((item) => {
              const stockView = getInventoryStockView(item, inventoryStockViews);
              const status = getInventoryStockStatus({
                ...item,
                current_stock: stockView.effectiveStock,
              });
              const prepLinkCount = inventoryPrepComponents.filter(
                (link) => link.prep_item_id === item.id
              ).length;
              return (
                <div key={item.id} className="space-y-2.5 px-4 py-3.5 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold text-[#1A2E26]">{item.name}</p>
                      <p className="mt-0.5 text-[11px] text-[#6B7280]">
                        <span className="font-mono">{item.sku}</span> ·{' '}
                        {getExpenseCategoryLabel(
                          item.expense_category ??
                            getDefaultExpenseCategoryForInventory(item.category_type)
                        )}
                      </p>
                    </div>
                    <div className="shrink-0">
                      {activeTab === 'asset' ? (
                        renderConditionBadge(item.asset_condition)
                      ) : status === 'critical' ? (
                        <span className="font-semibold text-[#EF4444]">Kritis</span>
                      ) : status === 'low' ? (
                        <span className="font-semibold text-[#D97706]">Menipis</span>
                      ) : (
                        <span className="font-semibold text-[#109A58]">Aman</span>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2 rounded-xl bg-[#F4F6F5]/70 px-3 py-2 tabular-nums">
                    <div>
                      <p className="text-[10px] text-[#6B7280]">
                        {activeTab === 'asset' ? 'Jumlah Unit' : 'Stok / Min'}
                      </p>
                      <p className="font-bold text-[#1A2E26]">
                        {item.current_stock} {item.unit}
                        {activeTab !== 'asset' && (
                          <span className="font-normal text-[#6B7280]">
                            {' '}
                            / {item.min_stock_threshold}
                          </span>
                        )}
                      </p>
                      {stockView.derivableStock > 0 && (
                        <p className="mt-0.5 text-[10px] font-medium text-[#109A58]">
                          +{stockView.derivableStock.toLocaleString('id-ID')} {item.unit} dari{' '}
                          {stockView.limitingComponent?.name ?? 'bahan induk'}
                        </p>
                      )}
                    </div>
                    <div className="text-right">
                      <p className="text-[10px] text-[#6B7280]">
                        {activeTab === 'asset' ? 'Nilai / Unit' : 'Harga Beli'}
                      </p>
                      <p className="font-semibold text-[#1A2E26]">
                        {formatRupiah(item.last_purchase_price)}
                        {activeTab !== 'asset' && (
                          <span className="font-normal text-[#6B7280]">/{item.unit}</span>
                        )}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <span className="text-[11px] text-[#6B7280] tabular-nums">
                      {formatDateTime(item.updated_at)}
                    </span>
                    {(canManageInventory || activeTab === 'asset') && (
                      <div className="inline-flex items-center gap-1.5">
                        {activeTab === 'asset' && (
                          <button
                            type="button"
                            onClick={() => handleOpenConditionModal(item)}
                            className="h-8 rounded-lg bg-[#E6F5EE] px-2.5 text-[11px] font-semibold text-[#109A58]"
                          >
                            Kondisi
                          </button>
                        )}
                        {canManageInventory && (
                          <>
                            {item.category_type === 'raw_material' && (
                              <button
                                type="button"
                                onClick={() => setPrepModalItem(item)}
                                aria-label={`Atur bahan prep ${item.name}`}
                                title={
                                  prepLinkCount > 0
                                    ? `${prepLinkCount} bahan penyusun`
                                    : 'Atur bahan penyusun (prep)'
                                }
                                className={`inline-flex h-8 items-center justify-center gap-1 rounded-lg border px-2 text-[10px] font-semibold ${
                                  prepLinkCount > 0
                                    ? 'border-[#109A58]/40 bg-[#E6F5EE] text-[#109A58]'
                                    : 'border-[#E5E7EB] text-[#6B7280]'
                                }`}
                              >
                                <Layers className="h-3.5 w-3.5" />
                                {prepLinkCount > 0 ? prepLinkCount : ''}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleOpenEdit(item)}
                              aria-label={`Edit ${item.name}`}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#E5E7EB] text-[#6B7280]"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeletingItem(item)}
                              aria-label={`Hapus ${item.name}`}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#E5E7EB] text-[#EF4444]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop Table */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[#E5E7EB] bg-[#F4F6F5]/60 text-xs font-semibold text-[#6B7280]">
                  <th className="px-5 py-3.5">SKU</th>
                  <th className="px-5 py-3.5">Nama Item</th>
                  <th className="px-5 py-3.5 text-right">
                    {activeTab === 'asset' ? 'Jumlah Unit' : 'Stok Saat Ini'}
                  </th>
                  {activeTab !== 'asset' && (
                    <th className="px-5 py-3.5 text-right">Batas Minimum</th>
                  )}
                  <th className="px-5 py-3.5 text-right">
                    {activeTab === 'asset' ? 'Nilai Aset / Unit' : 'Harga Beli Terakhir'}
                  </th>
                  <th className="px-5 py-3.5">
                    {activeTab === 'asset' ? 'Kondisi Aset' : 'Status Stok'}
                  </th>
                  <th className="px-5 py-3.5 text-right">Diperbarui</th>
                  {(canManageInventory || activeTab === 'asset') && (
                    <th className="px-5 py-3.5 text-right">Aksi</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB]">
                {paginatedItems.items.map((item) => {
                  const stockView = getInventoryStockView(item, inventoryStockViews);
                  const status = getInventoryStockStatus({
                    ...item,
                    current_stock: stockView.effectiveStock,
                  });
                  const prepLinkCount = inventoryPrepComponents.filter(
                    (link) => link.prep_item_id === item.id
                  ).length;
                  return (
                    <tr key={item.id} className="hover:bg-[#F4F6F5]/50">
                      <td className="px-5 py-3.5 font-mono text-xs text-[#6B7280]">{item.sku}</td>
                      <td className="px-5 py-3.5 text-xs">
                        <p className="font-semibold text-[#1A2E26]">{item.name}</p>
                        <p className="mt-0.5 text-[11px] text-[#6B7280]">
                          {getExpenseCategoryLabel(
                            item.expense_category ??
                              getDefaultExpenseCategoryForInventory(item.category_type)
                          )}
                        </p>
                      </td>
                      <td className="px-5 py-3.5 text-right text-xs font-bold text-[#1A2E26] tabular-nums">
                        {item.current_stock} {item.unit}
                        {stockView.derivableStock > 0 && (
                          <p className="mt-0.5 text-[10px] font-medium text-[#109A58]">
                            +{stockView.derivableStock.toLocaleString('id-ID')} {item.unit} dari{' '}
                            {stockView.limitingComponent?.name ?? 'bahan induk'}
                          </p>
                        )}
                      </td>
                      {activeTab !== 'asset' && (
                        <td className="px-5 py-3.5 text-right text-xs text-[#6B7280] tabular-nums">
                          {item.min_stock_threshold} {item.unit}
                        </td>
                      )}
                      <td className="px-5 py-3.5 text-right text-xs text-[#1A2E26] tabular-nums">
                        {formatRupiah(item.last_purchase_price)}
                        {activeTab !== 'asset' && (
                          <span className="text-[#6B7280]"> / {item.unit}</span>
                        )}
                      </td>
                      <td className="px-5 py-3.5 text-xs">
                        {activeTab === 'asset' ? (
                          renderConditionBadge(item.asset_condition)
                        ) : status === 'critical' ? (
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#FEF2F2] px-2.5 py-1 font-semibold text-[#EF4444]">
                            <AlertTriangle className="h-3.5 w-3.5" />
                            Stok Kritis
                          </span>
                        ) : status === 'low' ? (
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#FFFBEB] px-2.5 py-1 font-semibold text-[#D97706]">
                            <AlertTriangle className="h-3.5 w-3.5" />
                            Stok Menipis
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#E6F5EE] px-2.5 py-1 font-semibold text-[#109A58]">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Aman
                          </span>
                        )}
                      </td>
                      <td className="px-5 py-3.5 text-right text-xs text-[#6B7280] tabular-nums">
                        {formatDateTime(item.updated_at)}
                      </td>
                      {(canManageInventory || activeTab === 'asset') && (
                        <td className="px-5 py-3.5 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {activeTab === 'asset' && (
                              <button
                                type="button"
                                onClick={() => handleOpenConditionModal(item)}
                                aria-label={`Update kondisi ${item.name}`}
                                className="rounded-full bg-[#E6F5EE] px-3 py-1 text-[11px] font-semibold text-[#109A58] transition-colors hover:bg-[#D5EFE2] whitespace-nowrap"
                              >
                                Update Kondisi
                              </button>
                            )}
                            {canManageInventory && (
                              <>
                                {item.category_type === 'raw_material' && (
                                  <button
                                    type="button"
                                    onClick={() => setPrepModalItem(item)}
                                    aria-label={`Atur bahan prep ${item.name}`}
                                    title={
                                      prepLinkCount > 0
                                        ? `${prepLinkCount} bahan penyusun`
                                        : 'Atur bahan penyusun (prep)'
                                    }
                                    className={`rounded-lg p-1.5 transition-colors ${
                                      prepLinkCount > 0
                                        ? 'bg-[#E6F5EE] text-[#109A58]'
                                        : 'text-[#6B7280] hover:bg-[#E6F5EE] hover:text-[#109A58]'
                                    }`}
                                  >
                                    <Layers className="h-3.5 w-3.5" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => handleOpenEdit(item)}
                                  aria-label={`Edit ${item.name}`}
                                  className="rounded-lg p-1.5 text-[#6B7280] transition-colors hover:bg-[#E6F5EE] hover:text-[#109A58]"
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDeletingItem(item)}
                                  aria-label={`Hapus ${item.name}`}
                                  className="rounded-lg p-1.5 text-[#6B7280] transition-colors hover:bg-[#FEF2F2] hover:text-[#EF4444]"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <DataTablePagination
            currentPage={paginatedItems.currentPage}
            totalPages={paginatedItems.totalPages}
            totalItems={paginatedItems.totalItems}
            startIndex={paginatedItems.startIndex}
            endIndex={paginatedItems.endIndex}
            pageSize={paginatedItems.pageSize}
            onPageChange={setCurrentPage}
            onPageSizeChange={setPageSize}
            itemLabel="item inventori"
          />
          </>
        )}
      </div>

      {/* Add / Edit Item Modal (Owner & Manager) */}
      <InventoryItemModal
        isOpen={modalOpen}
        defaultCategory={activeTab}
        editingItem={editingItem}
        onClose={() => {
          setModalOpen(false);
          setEditingItem(null);
        }}
        onSubmit={handleSaveItem}
      />

      {/* Bahan Penyusun (Prep) Modal */}
      <InventoryPrepModal
        isOpen={Boolean(prepModalItem)}
        prepItem={prepModalItem}
        inventory={inventory}
        links={inventoryPrepComponents}
        onClose={() => setPrepModalItem(null)}
        onSave={async (drafts) => {
          if (!prepModalItem) return { ok: false, error: 'Item prep tidak ditemukan.' };
          return saveInventoryPrepComponents(
            prepModalItem.id,
            drafts,
            liveSupabaseEnabled
          );
        }}
      />

      {/* Update Asset Condition Modal */}
      {conditionModalAsset && (
        <ModalPortal>
          <div
            className="fixed inset-0 z-[60] flex items-center justify-center bg-[#1A2E26]/45 p-4 backdrop-blur-[1px]"
            role="dialog"
            aria-modal="true"
            aria-label={`Update Kondisi ${conditionModalAsset.name}`}
          >
          <div className="w-full max-w-sm rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-[#1A2E26]">Update Kondisi Aset</h2>
              <button
                type="button"
                onClick={() => setConditionModalAsset(null)}
                aria-label="Tutup modal kondisi aset"
                className="rounded-lg p-1 text-[#6B7280] hover:bg-[#F4F6F5]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="mt-1 text-xs text-[#6B7280]">
              {conditionModalAsset.name} ({conditionModalAsset.sku})
            </p>

            <div className="mt-4 space-y-2">
              {ASSET_CONDITIONS.map((cond) => (
                <button
                  key={cond}
                  type="button"
                  onClick={() => setNextCondition(cond)}
                  className={`flex w-full items-center justify-between rounded-xl border px-3.5 py-2.5 text-xs font-semibold transition-colors ${
                    nextCondition === cond
                      ? 'border-[#109A58] bg-[#E6F5EE] text-[#109A58]'
                      : 'border-[#E5E7EB] bg-[#FFFFFF] text-[#1A2E26] hover:bg-[#F4F6F5]'
                  }`}
                >
                  <span>{cond}</span>
                  {renderConditionBadge(cond)}
                </button>
              ))}
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConditionModalAsset(null)}
                className="h-9 rounded-full border border-[#E5E7EB] px-4 text-xs font-semibold text-[#6B7280]"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleSaveAssetCondition}
                className="h-9 rounded-full bg-[#109A58] px-5 text-xs font-semibold text-white hover:bg-[#0D8A4E]"
              >
                Simpan Kondisi
              </button>
            </div>
          </div>
          </div>
        </ModalPortal>
      )}

      {/* Confirm Delete & Edit Inventory Dialogs */}
      <ConfirmDialog
        open={Boolean(deletingItem)}
        variant="danger"
        title="Hapus Item Inventori?"
        description={
          deletingItem && (
            <div className="space-y-2.5">
              <p>
                Anda akan menghapus <strong className="text-[#1A2E26]">{deletingItem.name}</strong> (
                {deletingItem.sku}) secara permanen dari inventori.
              </p>
              {menusUsingDeletingItem.length > 0 && (
                <div className="rounded-xl border border-[#F59E0B]/40 bg-[#FFFBEB] p-3 text-xs text-[#92400E]">
                  Perhatian: Bahan ini sedang dipakai pada resep{' '}
                  <strong>{menusUsingDeletingItem.length} menu</strong> (
                  {menusUsingDeletingItem.map((m) => m.name).join(', ')}). Menghapus item ini akan
                  otomatis melepaskannya dari resep &amp; memperbarui perhitungan HPP.
                </div>
              )}
            </div>
          )
        }
        confirmLabel="Ya, Hapus Item"
        cancelLabel="Batal"
        isBusy={confirmBusy}
        onCancel={() => setDeletingItem(null)}
        onConfirm={handleConfirmDelete}
      />

      <ConfirmDialog
        open={Boolean(pendingItemEdit)}
        variant="warning"
        title="Konfirmasi Perubahan Item Inventori"
        description={
          pendingItemEdit && (
            <span>
              Simpan perubahan pada item{' '}
              <strong className="text-[#1A2E26]">{pendingItemEdit.data.name}</strong>? Kalkulasi
              HPP menu dan stok minimum akan otomatis menyesuaikan.
            </span>
          )
        }
        confirmLabel="Ya, Simpan Perubahan"
        cancelLabel="Batal"
        isBusy={confirmBusy}
        onCancel={() => setPendingItemEdit(null)}
        onConfirm={async () => {
          if (!pendingItemEdit) return;
          setConfirmBusy(true);
          try {
            const res = await updateInventoryItem(pendingItemEdit.id, {
              ...pendingItemEdit.data,
              enableSupabaseSync: liveSupabaseEnabled,
            });
            if (!res.ok) {
              showFeedback(
                `Gagal menyimpan perubahan inventori ke database (data dikembalikan): ${res.error || 'Coba ulangi.'}`,
                'error'
              );
            } else {
              showFeedback(
                `Item "${pendingItemEdit.data.name}" diperbarui. Kalkulasi HPP & daftar pembelian otomatis menyesuaikan.`
              );
            }
            setPendingItemEdit(null);
          } finally {
            setConfirmBusy(false);
          }
        }}
      />
    </div>
  );
}
