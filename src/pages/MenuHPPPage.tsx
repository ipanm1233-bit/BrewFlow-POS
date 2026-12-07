import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Calculator,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Database,
  Layers,
  Lock,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { AccessDenied } from '../components/common/AccessDenied';
import { ConfirmDialog } from '../components/common/ConfirmDialog';
import { DataTablePagination } from '../components/common/DataTablePagination';
import { ModuleRefreshButton } from '../components/common/ModuleRefreshButton';
import { PeriodicExcelExport } from '../components/common/PeriodicExcelExport';
import { ProductVisual } from '../components/common/ProductVisual';
import { MenuFormModal } from '../components/menu/MenuFormModal';
import { OwnerPricingAdvisor } from '../components/menu/OwnerPricingAdvisor';
import { useAuth } from '../context/AuthContext';
import { useStore, type MenuItemInput } from '../context/StoreContext';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import type { MenuItem } from '../types';
import { calculateBundleEconomics, formatBundleItemsSummary } from '../utils/bundleMenu';
import { buildMenuHppExcelData } from '../utils/excelExport';
import { formatPercent, formatRupiah } from '../utils/format';
import { resolveMenuCategoryId } from '../utils/menuCategoryMatcher';
import { DEFAULT_PAGE_SIZE, paginateItems } from '../utils/pagination';
import { calculateMenuHpp } from '../utils/posCalculations';
import {
  countMenusWithMissingCatalog80sRecipes,
  countMissingClientCatalog80s,
} from '../data/clientCatalog80s';
import { SearchableSelect } from '../components/common/SearchableSelect';

interface MenuHPPPageProps {
  searchQuery: string;
}

export function MenuHPPPage({ searchQuery }: MenuHPPPageProps) {
  const { user, authMode, canSeeHPP } = useAuth();
  const {
    categories,
    menus,
    inventory,
    inventoryCostAccessBlocked,
    orders,
    settings,
    addMenuItem,
    updateMenuItem,
    deleteMenuItem,
    toggleMenuAvailability,
    updateMenuRecipes,
    restoreMissingCatalog80sRecipes,
    importClientCatalog80s,
  } = useStore();

  // Aktif untuk sesi login Supabase OAuth maupun Username/Password (non-local demo)
  const liveSupabaseEnabled = Boolean(isSupabaseConfigured && supabase && authMode === 'supabase');

  // Strict double-check: HPP module is strictly restricted to role === 'owner'
  const isOwnerHppAuthorized = user?.role === 'owner' && canSeeHPP;

  const [activeTab, setActiveTab] = useState<'menus' | 'hpp'>('menus');
  const [localSearch, setLocalSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [availabilityFilter, setAvailabilityFilter] = useState<'all' | 'available' | 'unavailable'>('all');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [hppMenuSearch, setHppMenuSearch] = useState('');
  const [menuModalOpen, setMenuModalOpen] = useState(false);
  const [editingMenu, setEditingMenu] = useState<MenuItem | null>(null);
  const [deletingMenu, setDeletingMenu] = useState<MenuItem | null>(null);
  const [pendingMenuEdit, setPendingMenuEdit] = useState<{
    id: string;
    data: MenuItemInput;
  } | null>(null);
  const [confirmMenuBusy, setConfirmMenuBusy] = useState(false);
  const [syncingCatalog80s, setSyncingCatalog80s] = useState(false);
  const [restoringHppRecipes, setRestoringHppRecipes] = useState(false);
  const [expandedHppMenuId, setExpandedHppMenuId] = useState<string | null>(null);
  const [feedbackBanner, setFeedbackBanner] = useState<{
    message: string;
    tone: 'success' | 'warning' | 'error';
  } | null>(null);
  const feedbackTimerRef = useRef<number | null>(null);
  const recipeQtyDebounceRef = useRef<Record<string, number>>({});
  const [draftRecipeQtys, setDraftRecipeQtys] = useState<Record<string, string>>({});

  const missingCatalogCounts = useMemo(
    () => countMissingClientCatalog80s(inventory, menus),
    [inventory, menus]
  );
  const hasMissingCatalog80s =
    missingCatalogCounts.missingMenusCount > 0 || missingCatalogCounts.missingInventoryCount > 0;
  const missingHppRecipes = useMemo(
    () => countMenusWithMissingCatalog80sRecipes(menus, inventory),
    [menus, inventory]
  );

  const consumableInventory = useMemo(
    () =>
      inventory.filter(
        (item) => item.category_type === 'raw_material' || item.category_type === 'packaging'
      ),
    [inventory]
  );

  // Owner HPP Calculator state
  const [selectedMenuId, setSelectedMenuId] = useState<string>(menus[0]?.id ?? '');
  const [newIngredientId, setNewIngredientId] = useState<string>(
    consumableInventory[0]?.id ?? ''
  );
  const [newIngredientQty, setNewIngredientQty] = useState<string>('');
  const [recipeError, setRecipeError] = useState<string | null>(null);
  const [hppSellingPriceInput, setHppSellingPriceInput] = useState<string>('');
  const [savingTabPrice, setSavingTabPrice] = useState(false);

  useEffect(() => {
    if (
      consumableInventory.length > 0 &&
      !consumableInventory.some((inv) => inv.id === newIngredientId)
    ) {
      setNewIngredientId(consumableInventory[0].id);
    }
  }, [consumableInventory, newIngredientId]);

  const effectiveTab = isOwnerHppAuthorized ? activeTab : 'menus';
  const combinedSearch = (localSearch || searchQuery).trim().toLowerCase();

  useEffect(() => {
    setCurrentPage(1);
  }, [combinedSearch, categoryFilter, availabilityFilter]);

  const filteredMenus = useMemo(() => {
    const q = combinedSearch;
    return menus.filter((m) => {
      if (categoryFilter !== 'all') {
        const resolvedCat = resolveMenuCategoryId(m.category_id, categories);
        if (m.category_id !== categoryFilter && resolvedCat !== categoryFilter) return false;
      }
      if (availabilityFilter === 'available' && !m.is_available) return false;
      if (availabilityFilter === 'unavailable' && m.is_available) return false;
      if (!q) return true;
      return m.name.toLowerCase().includes(q) || m.description.toLowerCase().includes(q);
    });
  }, [menus, categories, combinedSearch, categoryFilter, availabilityFilter]);

  const paginatedMenus = useMemo(
    () => paginateItems(filteredMenus, currentPage, pageSize),
    [filteredMenus, currentPage, pageSize]
  );

  const hppFilteredMenus = useMemo(() => {
    const q = hppMenuSearch.trim().toLowerCase();
    if (!q) return menus;
    return menus.filter((m) => m.name.toLowerCase().includes(q));
  }, [menus, hppMenuSearch]);

  const categoryNameMap = useMemo(
    () => new Map(categories.map((c) => [c.id, c.name])),
    [categories]
  );

  const selectedMenu: MenuItem | undefined =
    menus.find((m) => m.id === selectedMenuId) ?? menus[0];

  const selectedRecipesFingerprint = useMemo(
    () =>
      selectedMenu
        ? selectedMenu.recipes
            .map((r) => `${r.id}:${r.inventory_item_id}:${r.quantity_needed}`)
            .join('|')
        : '',
    [selectedMenu]
  );

  useEffect(() => {
    if (selectedMenu) {
      setHppSellingPriceInput(String(selectedMenu.selling_price));
    }
  }, [selectedMenu?.id, selectedMenu?.selling_price]);

  useEffect(() => {
    if (selectedMenu) {
      const nextDrafts: Record<string, string> = {};
      for (const r of selectedMenu.recipes) {
        nextDrafts[r.id] = String(r.quantity_needed);
      }
      setDraftRecipeQtys(nextDrafts);
    }
  }, [selectedMenu?.id, selectedRecipesFingerprint]);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) window.clearTimeout(feedbackTimerRef.current);
      Object.values(recipeQtyDebounceRef.current).forEach((timerId) =>
        window.clearTimeout(timerId)
      );
    };
  }, []);

  const selectedHpp = useMemo(() => {
    if (!selectedMenu || !isOwnerHppAuthorized) return null;
    return calculateMenuHpp(selectedMenu.selling_price, selectedMenu.recipes, inventory);
  }, [selectedMenu, isOwnerHppAuthorized, inventory]);

  const showFeedback = (msg: string, tone: 'success' | 'warning' | 'error' = 'success') => {
    if (feedbackTimerRef.current) window.clearTimeout(feedbackTimerRef.current);
    setFeedbackBanner({ message: msg, tone });
    if (tone === 'success') {
      feedbackTimerRef.current = window.setTimeout(() => setFeedbackBanner(null), 6000);
    }
  };

  const handleApplyHppSellingPrice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMenu || !isOwnerHppAuthorized) return;
    const nextPrice = Number(hppSellingPriceInput);
    if (!nextPrice || nextPrice <= 0) {
      setRecipeError('Harga jual harus berupa angka lebih dari 0.');
      return;
    }
    setSavingTabPrice(true);
    const res = await updateMenuItem(selectedMenu.id, {
      selling_price: nextPrice,
      enableSupabaseSync: liveSupabaseEnabled,
    });
    setSavingTabPrice(false);
    if (!res.ok) {
      const errMsg = res.error || 'Gagal menyimpan harga jual ke database.';
      setRecipeError(errMsg);
      showFeedback(`Harga jual gagal disimpan ke Supabase: ${errMsg}`, 'error');
      return;
    }
    setRecipeError(null);
    if (res.syncMode === 'local') {
      showFeedback(
        `Harga "${selectedMenu.name}" hanya berubah di browser ini (koneksi Supabase belum aktif di lingkungan ini), sehingga akan kembali ke awal saat refresh.`,
        'warning'
      );
      return;
    }
    showFeedback(
      `Harga jual "${selectedMenu.name}" diperbarui menjadi ${formatRupiah(nextPrice)} & tersimpan ke database Supabase.`
    );
  };

  const handleRestoreMissingHppRecipes = async () => {
    if (!isOwnerHppAuthorized || restoringHppRecipes) return;
    setRestoringHppRecipes(true);
    try {
      const res = await restoreMissingCatalog80sRecipes(liveSupabaseEnabled);
      if (res.supabaseError && res.restoredMenusCount === 0) {
        showFeedback(`Gagal memulihkan resep HPP: ${res.supabaseError}`, 'error');
      } else if (res.supabaseError) {
        showFeedback(
          `Resep HPP dipulihkan untuk ${res.restoredMenusCount} menu (harga jual tidak diubah), namun sebagian gagal sinkron: ${res.supabaseError}`,
          'error'
        );
      } else if (res.restoredMenusCount > 0) {
        showFeedback(
          `Berhasil memulihkan resep & perhitungan HPP untuk ${res.restoredMenusCount} menu tanpa mengubah harga jual menu Anda.`
        );
      } else {
        showFeedback("Semua menu katalog 80's sudah memiliki resep HPP.");
      }
    } finally {
      setRestoringHppRecipes(false);
    }
  };

  const handleImportCatalog80s = async () => {
    if (!isOwnerHppAuthorized || syncingCatalog80s) return;
    setSyncingCatalog80s(true);
    try {
      const res = await importClientCatalog80s(liveSupabaseEnabled);
      if (res.supabaseError) {
        showFeedback(
          `Katalog 80's dimuat lokal (+${res.addedMenusCount} menu, +${res.addedInventoryCount} bahan), sebagian sinkron Supabase perlu dicek: ${res.supabaseError}`,
          'error'
        );
      } else {
        showFeedback(
          `Katalog 80's berhasil disinkronkan: +${res.addedMenusCount} menu & +${res.addedInventoryCount} bahan baku/kemasan.`
        );
      }
    } finally {
      setSyncingCatalog80s(false);
    }
  };

  const handleSaveMenu = async (data: MenuItemInput, editingId: string | null) => {
    if (editingId) {
      setPendingMenuEdit({ id: editingId, data });
      return;
    }
    const created = await addMenuItem({
      ...data,
      enableSupabaseSync: liveSupabaseEnabled,
    });
    setSelectedMenuId(created.id);
    showFeedback(`Menu "${created.name}" ditambahkan ke katalog POS.`);
  };

  const handleConfirmDeleteMenu = async () => {
    if (!deletingMenu) return;
    const target = deletingMenu;
    setDeletingMenu(null);
    try {
      await deleteMenuItem(target.id, liveSupabaseEnabled);
      showFeedback(`Menu "${target.name}" dihapus dari katalog.`);
    } catch (err) {
      showFeedback(
        err instanceof Error ? err.message : `Gagal menghapus menu "${target.name}".`,
        'error'
      );
    }
  };

  const handleAddRecipeIngredient = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMenu || !isOwnerHppAuthorized) return;
    const qty = Number(newIngredientQty);
    if (!newIngredientId || !qty || qty <= 0) {
      setRecipeError('Pilih bahan baku dan masukkan takaran lebih dari 0.');
      return;
    }

    const existing = selectedMenu.recipes.find((r) => r.inventory_item_id === newIngredientId);
    const updatedRecipes = existing
      ? selectedMenu.recipes.map((r) =>
          r.inventory_item_id === newIngredientId ? { ...r, quantity_needed: qty } : r
        )
      : [
          ...selectedMenu.recipes,
          {
            id: `rec-${Date.now()}`,
            menu_id: selectedMenu.id,
            inventory_item_id: newIngredientId,
            quantity_needed: qty,
          },
        ];

    const res = await updateMenuRecipes(selectedMenu.id, updatedRecipes, liveSupabaseEnabled);
    if (!res.ok) {
      const errMsg = res.error || 'Gagal menyimpan komposisi resep HPP ke database.';
      setRecipeError(errMsg);
      showFeedback(`Resep HPP gagal disimpan: ${errMsg}`, 'error');
      return;
    }
    setNewIngredientQty('');
    setRecipeError(null);
    if (res.syncMode === 'local') {
      showFeedback(
        `Komposisi resep "${selectedMenu.name}" hanya berubah lokal di browser ini (koneksi Supabase belum aktif), sehingga akan kembali saat refresh.`,
        'warning'
      );
      return;
    }
    showFeedback(`Komposisi resep "${selectedMenu.name}" & kalkulasi HPP tersimpan ke database Supabase.`);
  };

  const commitRecipeQtyUpdate = async (menuSnapshot: MenuItem, recipeId: string, nextQtyRaw: string) => {
    const qty = Number(nextQtyRaw);
    if (Number.isNaN(qty) || qty <= 0) return;
    const targetRec = menuSnapshot.recipes.find((r) => r.id === recipeId);
    if (!targetRec || targetRec.quantity_needed === qty) return;
    const updatedRecipes = menuSnapshot.recipes.map((r) =>
      r.id === recipeId ? { ...r, quantity_needed: qty } : r
    );
    const res = await updateMenuRecipes(menuSnapshot.id, updatedRecipes, liveSupabaseEnabled);
    if (!res.ok) {
      const errMsg = res.error || 'Gagal menyimpan takaran resep HPP ke database.';
      setRecipeError(errMsg);
      showFeedback(`Takaran resep HPP gagal disimpan: ${errMsg}`, 'error');
    } else if (res.syncMode === 'local') {
      setRecipeError(null);
      showFeedback(
        `Takaran resep "${menuSnapshot.name}" hanya tersimpan lokal di browser ini (Supabase belum aktif).`,
        'warning'
      );
    } else {
      setRecipeError(null);
    }
  };

  const handleUpdateRecipeQty = (recipeId: string, nextQtyRaw: string, immediate = false) => {
    if (!selectedMenu || !isOwnerHppAuthorized) return;
    setDraftRecipeQtys((prev) => ({ ...prev, [recipeId]: nextQtyRaw }));

    const existingTimer = recipeQtyDebounceRef.current[recipeId];
    if (existingTimer) {
      window.clearTimeout(existingTimer);
      delete recipeQtyDebounceRef.current[recipeId];
    }

    const menuSnapshot = selectedMenu;
    if (immediate) {
      void commitRecipeQtyUpdate(menuSnapshot, recipeId, nextQtyRaw);
      return;
    }

    recipeQtyDebounceRef.current[recipeId] = window.setTimeout(() => {
      delete recipeQtyDebounceRef.current[recipeId];
      void commitRecipeQtyUpdate(menuSnapshot, recipeId, nextQtyRaw);
    }, 450);
  };

  const handleRemoveRecipeIngredient = async (recipeId: string) => {
    if (!selectedMenu || !isOwnerHppAuthorized) return;
    const res = await updateMenuRecipes(
      selectedMenu.id,
      selectedMenu.recipes.filter((r) => r.id !== recipeId),
      liveSupabaseEnabled
    );
    if (!res.ok) {
      const errMsg = res.error || 'Gagal menghapus bahan dari resep HPP.';
      setRecipeError(errMsg);
      showFeedback(`Gagal memperbarui resep HPP: ${errMsg}`, 'error');
    } else if (res.syncMode === 'local') {
      setRecipeError(null);
      showFeedback(
        `Perubahan resep "${selectedMenu.name}" hanya tersimpan lokal di browser ini (Supabase belum aktif).`,
        'warning'
      );
    } else {
      setRecipeError(null);
      showFeedback(`Bahan dihapus dari resep "${selectedMenu.name}" di database Supabase.`);
    }
  };

  const selectedIngredientMeta = consumableInventory.find((i) => i.id === newIngredientId);

  return (
    <div className="mx-auto max-w-6xl space-y-5 p-4 lg:p-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-[#1A2E26]">
            {isOwnerHppAuthorized ? 'Manajemen Menu & Kalkulator HPP' : 'Manajemen Menu'}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <ModuleRefreshButton />
          {isOwnerHppAuthorized && (
            <div
              role="tablist"
              aria-label="Tab Menu dan HPP"
              className="inline-flex rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] p-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={effectiveTab === 'menus'}
                onClick={() => setActiveTab('menus')}
                className={`flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                  effectiveTab === 'menus'
                    ? 'bg-[#E6F5EE] text-[#109A58]'
                    : 'text-[#6B7280] hover:text-[#1A2E26]'
                }`}
              >
                <UtensilsCrossed className="h-3.5 w-3.5" />
                <span>Daftar Menu</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={effectiveTab === 'hpp'}
                onClick={() => setActiveTab('hpp')}
                className={`flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                  effectiveTab === 'hpp'
                    ? 'bg-[#E6F5EE] text-[#109A58]'
                    : 'text-[#6B7280] hover:text-[#1A2E26]'
                }`}
              >
                <Calculator className="h-3.5 w-3.5" />
                <span>Resep &amp; Kalkulasi HPP</span>
              </button>
            </div>
          )}

          <PeriodicExcelExport
            moduleTitle={isOwnerHppAuthorized ? 'Menu & HPP' : 'Daftar Menu'}
            description={
              isOwnerHppAuthorized
                ? 'Tarik katalog menu, performa penjualan per periode, HPP, margin, dan resep BOM.'
                : 'Tarik daftar menu, harga jual, dan ringkasan penjualan menu per periode.'
            }
            testId="export-menu-hpp-excel"
            buildExport={({ startDate, endDate }) =>
              buildMenuHppExcelData({
                menus,
                categories,
                inventory,
                orders,
                startDate,
                endDate,
                includeHpp: isOwnerHppAuthorized,
                shopName: settings.shopName,
              })
            }
          />

          {isOwnerHppAuthorized && missingHppRecipes.restorableMenuCount > 0 && (
            <button
              type="button"
              data-testid="restore-hpp-recipes-btn"
              disabled={restoringHppRecipes}
              onClick={handleRestoreMissingHppRecipes}
              className="inline-flex h-10 items-center gap-1.5 rounded-full border border-[#D97706] bg-[#FEF3C7] px-4 text-xs font-semibold text-[#92400E] transition-colors hover:bg-[#FDE68A] disabled:opacity-60 whitespace-nowrap"
              title="Hanya memulihkan resep HPP yang kosong tanpa mengubah harga jual menu"
            >
              <RotateCcw className={`h-3.5 w-3.5 ${restoringHppRecipes ? 'animate-spin' : ''}`} />
              <span>
                {restoringHppRecipes
                  ? 'Memulihkan HPP...'
                  : `Pulihkan Resep HPP (${missingHppRecipes.restorableMenuCount} Menu)`}
              </span>
            </button>
          )}

          {effectiveTab === 'menus' && isOwnerHppAuthorized && hasMissingCatalog80s && (
            <button
              type="button"
              data-testid="load-catalog-80s-btn"
              disabled={syncingCatalog80s}
              onClick={handleImportCatalog80s}
              className="inline-flex h-10 items-center gap-1.5 rounded-full border border-[#109A58] bg-[#E6F5EE] px-4 text-xs font-semibold text-[#109A58] transition-colors hover:bg-[#D5EFE2] disabled:opacity-60 whitespace-nowrap"
            >
              <Database className="h-3.5 w-3.5" />
              <span>
                {syncingCatalog80s
                  ? 'Menyinkronkan...'
                  : missingCatalogCounts.missingMenusCount > 0
                    ? `Muat Katalog 80's (+${missingCatalogCounts.missingMenusCount} Menu)`
                    : `Sinkronkan Bahan 80's (+${missingCatalogCounts.missingInventoryCount})`}
              </span>
            </button>
          )}

          {effectiveTab === 'menus' && (
            <button
              type="button"
              onClick={() => {
                setEditingMenu(null);
                setMenuModalOpen(true);
              }}
              className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[#109A58] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#0D8A4E] whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              <span>Tambah Menu</span>
            </button>
          )}
        </div>
      </div>

      {feedbackBanner && (
        <div
          role={feedbackBanner.tone === 'error' ? 'alert' : 'status'}
          data-testid={`menu-feedback-${feedbackBanner.tone}`}
          className={`fixed right-4 top-20 z-[85] flex max-w-md items-start justify-between gap-3 rounded-2xl border px-4 py-3 text-xs font-semibold shadow-xl ${
            feedbackBanner.tone === 'error'
              ? 'border-[#EF4444]/40 bg-[#FEF2F2] text-[#B91C1C]'
              : feedbackBanner.tone === 'warning'
                ? 'border-[#D97706]/40 bg-[#FFFBEB] text-[#92400E]'
                : 'border-[#109A58]/35 bg-[#E6F5EE] text-[#065F46]'
          }`}
        >
          <span className="flex items-start gap-2 leading-relaxed">
            {feedbackBanner.tone === 'success' ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#109A58]" />
            ) : (
              <AlertTriangle
                className={`mt-0.5 h-4 w-4 shrink-0 ${
                  feedbackBanner.tone === 'error' ? 'text-[#DC2626]' : 'text-[#D97706]'
                }`}
              />
            )}
            <span>{feedbackBanner.message}</span>
          </span>
          <button
            type="button"
            onClick={() => setFeedbackBanner(null)}
            aria-label="Tutup notifikasi menu"
            className={`shrink-0 ${
              feedbackBanner.tone === 'error'
                ? 'text-[#B91C1C] hover:text-[#991B1B]'
                : feedbackBanner.tone === 'warning'
                  ? 'text-[#92400E] hover:text-[#78350F]'
                  : 'text-[#109A58] hover:text-[#0D8A4E]'
            }`}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {isOwnerHppAuthorized && inventoryCostAccessBlocked && (
        <div
          role="alert"
          data-testid="hpp-inventory-rls-warning"
          className="flex items-start gap-2.5 rounded-xl border border-[#D97706]/40 bg-[#FFFBEB] px-4 py-3 text-xs text-[#92400E]"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#D97706]" />
          <div>
            <p className="font-semibold">
              Harga beli bahan baku belum terbaca dari database (HPP terbaca Rp 0)
            </p>
            <p className="mt-0.5 leading-relaxed">
              Kebijakan akses (RLS) pada tabel <code className="font-mono">inventory_items</code>{' '}
              membatasi pembacaan harga beli. Pastikan login sebagai Owner aktif dan jalankan skrip
              RLS Supabase terbaru, lalu klik tombol <strong>Refresh</strong> di atas.
            </p>
          </div>
        </div>
      )}

      {/* TAB 1: Menu Catalog Table */}
      {effectiveTab === 'menus' && (
        <div className="overflow-hidden rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF]">
          {/* Inline Search & Filter Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E7EB] px-5 py-3.5">
            <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B7280]" />
              <input
                type="search"
                data-testid="menus-search-input"
                value={localSearch}
                onChange={(e) => setLocalSearch(e.target.value)}
                placeholder="Cari nama menu atau deskripsi..."
                aria-label="Cari menu"
                className="h-9 w-full rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] pl-9 pr-3 text-xs text-[#1A2E26] placeholder:text-[#6B7280] focus:border-[#109A58] focus:bg-white focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <SearchableSelect
                aria-label="Filter kategori menu"
                data-testid="menus-category-filter"
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="h-9 rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
              >
                <option value="all">Semua Kategori</option>
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.name}
                  </option>
                ))}
              </SearchableSelect>

              <SearchableSelect
                aria-label="Filter status ketersediaan menu"
                data-testid="menus-availability-filter"
                value={availabilityFilter}
                onChange={(e) =>
                  setAvailabilityFilter(e.target.value as 'all' | 'available' | 'unavailable')
                }
                className="h-9 rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
              >
                <option value="all">Semua Status</option>
                <option value="available">Aktif di POS</option>
                <option value="unavailable">Nonaktif</option>
              </SearchableSelect>

              {(localSearch || categoryFilter !== 'all' || availabilityFilter !== 'all') && (
                <button
                  type="button"
                  onClick={() => {
                    setLocalSearch('');
                    setCategoryFilter('all');
                    setAvailabilityFilter('all');
                  }}
                  className="inline-flex h-9 items-center gap-1 rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-semibold text-[#6B7280] hover:bg-[#F4F6F5] hover:text-[#1A2E26]"
                >
                  <X className="h-3.5 w-3.5" />
                  <span>Reset</span>
                </button>
              )}
            </div>
          </div>

          {/* Mobile Menu Card List */}
          <div className="divide-y divide-[#E5E7EB] md:hidden" data-testid="menu-mobile-list">
            {paginatedMenus.items.length === 0 ? (
              <div className="px-4 py-10 text-center text-xs text-[#6B7280]">
                Tidak ada menu yang sesuai pencarian atau filter.
              </div>
            ) : (
              paginatedMenus.items.map((menu) => {
                const hpp = isOwnerHppAuthorized
                  ? calculateMenuHpp(menu.selling_price, menu.recipes, inventory)
                  : null;
                const isBundleMenu = Boolean(menu.is_bundle && menu.bundle_items?.length);
                return (
                  <div key={menu.id} className="space-y-2.5 px-4 py-3.5 text-xs">
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <ProductVisual
                          tone={menu.visual_tone}
                          name={menu.name}
                          imageUrl={menu.image_url}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-[#1A2E26]">
                            {menu.name}
                            {isBundleMenu ? ' · Bundling' : ''}
                          </p>
                          <p className="text-[11px] text-[#6B7280]">
                            {categoryNameMap.get(menu.category_id) ??
                              categoryNameMap.get(resolveMenuCategoryId(menu.category_id, categories)) ??
                              'Lainnya'}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => toggleMenuAvailability(menu.id, liveSupabaseEnabled)}
                        className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                          menu.is_available
                            ? 'bg-[#E6F5EE] text-[#109A58]'
                            : 'bg-[#F4F6F5] text-[#6B7280]'
                        }`}
                      >
                        {menu.is_available ? 'Aktif' : 'Nonaktif'}
                      </button>
                    </div>

                    <div
                      className={`grid gap-2 rounded-xl bg-[#F4F6F5]/70 px-3 py-2 tabular-nums ${
                        isOwnerHppAuthorized && hpp ? 'grid-cols-3' : 'grid-cols-1'
                      }`}
                    >
                      <div>
                        <p className="text-[10px] text-[#6B7280]">Harga Jual</p>
                        <p className="font-bold text-[#1A2E26]">{formatRupiah(menu.selling_price)}</p>
                      </div>
                      {isOwnerHppAuthorized && hpp && (
                        <>
                          <div>
                            <p className="text-[10px] text-[#6B7280]">HPP · FC</p>
                            <p className="font-semibold text-[#1A2E26]">
                              {formatRupiah(hpp.totalHpp)}{' '}
                              <span
                                className={
                                  hpp.foodCostPercent > 35
                                    ? 'text-[#EF4444]'
                                    : hpp.foodCostPercent > 30
                                      ? 'text-[#D97706]'
                                      : 'text-[#109A58]'
                                }
                              >
                                ({formatPercent(hpp.foodCostPercent)})
                              </span>
                            </p>
                          </div>
                          <div className="text-right">
                            <p className="text-[10px] text-[#6B7280]">Profit</p>
                            <p className="font-bold text-[#109A58]">
                              {formatRupiah(hpp.grossProfit)}
                            </p>
                          </div>
                        </>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-end gap-1.5">
                      {isOwnerHppAuthorized && (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedHppMenuId((prev) => (prev === menu.id ? null : menu.id))
                            }
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#109A58]/35 bg-[#E6F5EE]/60 px-2.5 text-[11px] font-semibold text-[#109A58]"
                          >
                            <span>Detail HPP ({menu.recipes.length})</span>
                            {expandedHppMenuId === menu.id ? (
                              <ChevronUp className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronDown className="h-3.5 w-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedMenuId(menu.id);
                              setActiveTab('hpp');
                            }}
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#E5E7EB] px-2.5 text-[11px] font-semibold text-[#1A2E26]"
                          >
                            <Calculator className="h-3.5 w-3.5 text-[#109A58]" />
                            <span>Resep HPP</span>
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setEditingMenu(menu);
                          setMenuModalOpen(true);
                        }}
                        aria-label={`Edit menu ${menu.name}`}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#E5E7EB] text-[#6B7280]"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeletingMenu(menu)}
                        aria-label={`Hapus menu ${menu.name}`}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#E5E7EB] text-[#EF4444]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    {isOwnerHppAuthorized && expandedHppMenuId === menu.id && hpp && (
                      <div className="space-y-2 rounded-xl border border-[#109A58]/25 bg-[#F4FBF7] p-3 text-[11px]">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[#1A2E26]">
                            Rincian Bahan HPP ({menu.recipes.length} bahan)
                          </span>
                          <span className="font-bold text-[#109A58] tabular-nums">
                            Total: {formatRupiah(hpp.totalHpp)}
                          </span>
                        </div>
                        {menu.recipes.length === 0 ? (
                          <p className="text-[#6B7280]">
                            Belum ada komposisi bahan baku untuk menu ini.
                          </p>
                        ) : (
                          <div className="divide-y divide-[#E5E7EB]/80 rounded-lg border border-[#E5E7EB] bg-white">
                            {menu.recipes.map((rec) => {
                              const inv = inventory.find((i) => i.id === rec.inventory_item_id);
                              if (!inv) {
                                return (
                                  <div
                                    key={rec.id}
                                    className="flex items-center justify-between px-2.5 py-1.5 text-[#B45309]"
                                  >
                                    <span>Bahan tidak ditemukan di Inventori</span>
                                    <span className="tabular-nums">{rec.quantity_needed}</span>
                                  </div>
                                );
                              }
                              const lineCost = Math.round(
                                inv.last_purchase_price * rec.quantity_needed
                              );
                              return (
                                <div
                                  key={rec.id}
                                  className="flex items-center justify-between gap-2 px-2.5 py-1.5"
                                >
                                  <div className="min-w-0">
                                    <p className="truncate font-medium text-[#1A2E26]">
                                      {inv.name}
                                    </p>
                                    <p className="text-[10px] text-[#6B7280] tabular-nums">
                                      {rec.quantity_needed} {inv.unit} ×{' '}
                                      {formatRupiah(inv.last_purchase_price)}
                                    </p>
                                  </div>
                                  <span className="shrink-0 font-semibold text-[#1A2E26] tabular-nums">
                                    {formatRupiah(lineCost)}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[#E5E7EB] bg-[#F4F6F5]/60 text-xs font-semibold text-[#6B7280]">
                  <th className="px-5 py-3.5">Menu</th>
                  <th className="px-5 py-3.5">Kategori</th>
                  <th className="px-5 py-3.5 text-right">Harga Jual</th>
                  {isOwnerHppAuthorized && <th className="px-5 py-3.5 text-right">Modal HPP</th>}
                  {isOwnerHppAuthorized && <th className="px-5 py-3.5 text-right">Food Cost</th>}
                  {isOwnerHppAuthorized && (
                    <th className="px-5 py-3.5 text-right">Profit / Cup</th>
                  )}
                  <th className="px-5 py-3.5 text-center">Status POS</th>
                  <th className="px-5 py-3.5 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB]">
                {paginatedMenus.items.length === 0 ? (
                  <tr>
                    <td
                      colSpan={isOwnerHppAuthorized ? 8 : 5}
                      className="px-5 py-10 text-center text-xs text-[#6B7280]"
                    >
                      Tidak ada menu yang sesuai pencarian atau filter.
                    </td>
                  </tr>
                ) : (
                  paginatedMenus.items.map((menu) => {
                  const hpp = isOwnerHppAuthorized
                    ? calculateMenuHpp(menu.selling_price, menu.recipes, inventory)
                    : null;
                  const isBundleMenu = Boolean(menu.is_bundle && menu.bundle_items?.length);
                  const bundleSummaryText = isBundleMenu
                    ? formatBundleItemsSummary(menu.bundle_items)
                    : '';
                  const bundleEcon = isBundleMenu
                    ? calculateBundleEconomics(
                        menu.bundle_items ?? [],
                        menu.selling_price,
                        menus,
                        inventory
                      )
                    : null;
                  const isHppExpanded = isOwnerHppAuthorized && expandedHppMenuId === menu.id;
                  return (
                    <React.Fragment key={menu.id}>
                    <tr className="hover:bg-[#F4F6F5]/50">
                      <td className="px-5 py-3">
                        <div className="flex items-center gap-3">
                          <ProductVisual
                            tone={menu.visual_tone}
                            name={menu.name}
                            imageUrl={menu.image_url}
                            size="sm"
                          />
                          <div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <p className="text-xs font-semibold text-[#1A2E26]">{menu.name}</p>
                              {isBundleMenu && (
                                <span
                                  data-testid={`menu-bundle-badge-${menu.id}`}
                                  className="inline-flex items-center gap-1 rounded-full bg-[#E6F5EE] px-2 py-0.5 text-[10px] font-bold text-[#109A58]"
                                >
                                  <Layers className="h-2.5 w-2.5" />
                                  Bundling
                                </span>
                              )}
                            </div>
                            <p className="max-w-xs truncate text-[11px] text-[#6B7280]">
                              {isBundleMenu && bundleSummaryText
                                ? `Isi paket: ${bundleSummaryText}`
                                : menu.description}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="px-5 py-3 text-xs text-[#6B7280]">
                        {categoryNameMap.get(menu.category_id) ??
                          categoryNameMap.get(resolveMenuCategoryId(menu.category_id, categories)) ??
                          'Lainnya'}
                      </td>
                      <td className="px-5 py-3 text-right text-xs font-semibold text-[#1A2E26] tabular-nums whitespace-nowrap">
                        {bundleEcon && bundleEcon.savingsAmount > 0 && (
                          <p className="text-[10px] font-normal text-[#9CA3AF] line-through">
                            {formatRupiah(bundleEcon.normalPrice)}
                          </p>
                        )}
                        <p>{formatRupiah(menu.selling_price)}</p>
                        {bundleEcon && bundleEcon.savingsAmount > 0 && (
                          <p className="text-[10px] font-semibold text-[#109A58]">
                            Hemat {formatRupiah(bundleEcon.savingsAmount)}
                          </p>
                        )}
                      </td>
                      {isOwnerHppAuthorized && hpp && (
                        <>
                          <td className="px-5 py-3 text-right text-xs font-medium text-[#6B7280] tabular-nums whitespace-nowrap">
                            <p className="font-semibold text-[#1A2E26]">
                              {formatRupiah(hpp.totalHpp)}
                            </p>
                            <button
                              type="button"
                              data-testid={`toggle-hpp-detail-${menu.id}`}
                              onClick={() =>
                                setExpandedHppMenuId((prev) => (prev === menu.id ? null : menu.id))
                              }
                              className="mt-0.5 inline-flex items-center gap-0.5 text-[10.5px] font-semibold text-[#109A58] hover:underline"
                            >
                              <span>Detail HPP ({menu.recipes.length} bahan)</span>
                              {isHppExpanded ? (
                                <ChevronUp className="h-3 w-3" />
                              ) : (
                                <ChevronDown className="h-3 w-3" />
                              )}
                            </button>
                          </td>
                          <td className="px-5 py-3 text-right text-xs font-semibold tabular-nums whitespace-nowrap">
                            <span
                              className={
                                hpp.foodCostPercent > 35
                                  ? 'text-[#EF4444]'
                                  : hpp.foodCostPercent > 30
                                    ? 'text-[#D97706]'
                                    : 'text-[#109A58]'
                              }
                            >
                              {formatPercent(hpp.foodCostPercent)}
                            </span>
                          </td>
                          <td className="px-5 py-3 text-right text-xs font-bold text-[#109A58] tabular-nums whitespace-nowrap">
                            {formatRupiah(hpp.grossProfit)}
                          </td>
                        </>
                      )}
                      <td className="px-5 py-3 text-center">
                        <button
                          type="button"
                          onClick={() => toggleMenuAvailability(menu.id, liveSupabaseEnabled)}
                          className={`rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
                            menu.is_available
                              ? 'bg-[#E6F5EE] text-[#109A58] hover:bg-[#D5EFE2]'
                              : 'bg-[#F4F6F5] text-[#6B7280] hover:bg-[#E5E7EB]'
                          }`}
                        >
                          {menu.is_available ? 'Aktif' : 'Nonaktif'}
                        </button>
                      </td>
                      <td className="px-5 py-3 text-right">
                        <div className="inline-flex items-center justify-end gap-1">
                          {isOwnerHppAuthorized && (
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedMenuId(menu.id);
                                setActiveTab('hpp');
                              }}
                              aria-label={`Atur resep HPP ${menu.name}`}
                              title="Atur Resep & HPP"
                              className="rounded-lg p-1.5 text-[#6B7280] transition-colors hover:bg-[#E6F5EE] hover:text-[#109A58]"
                            >
                              <Calculator className="h-3.5 w-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setEditingMenu(menu);
                              setMenuModalOpen(true);
                            }}
                            aria-label={`Edit menu ${menu.name}`}
                            className="rounded-lg p-1.5 text-[#6B7280] transition-colors hover:bg-[#E6F5EE] hover:text-[#109A58]"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeletingMenu(menu)}
                            aria-label={`Hapus menu ${menu.name}`}
                            className="rounded-lg p-1.5 text-[#6B7280] transition-colors hover:bg-[#FEF2F2] hover:text-[#EF4444]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                    {isHppExpanded && hpp && (
                      <tr
                        data-testid={`hpp-detail-panel-${menu.id}`}
                        className="bg-[#F4FBF7]/80"
                      >
                        <td colSpan={8} className="px-6 py-4">
                          <div className="space-y-3 rounded-xl border border-[#109A58]/25 bg-white p-4">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div>
                                <p className="text-xs font-bold text-[#1A2E26]">
                                  Detail Perhitungan HPP — {menu.name}
                                </p>
                                <p className="text-[11px] text-[#6B7280] tabular-nums">
                                  Harga Jual {formatRupiah(menu.selling_price)} · Total HPP{' '}
                                  {formatRupiah(hpp.totalHpp)} · Food Cost{' '}
                                  {formatPercent(hpp.foodCostPercent)} · Margin{' '}
                                  {formatPercent(hpp.marginPercent)} · Profit{' '}
                                  {formatRupiah(hpp.grossProfit)}
                                </p>
                              </div>
                              <div className="flex items-center gap-2">
                                {menu.recipes.length === 0 &&
                                  missingHppRecipes.menuNames.includes(menu.name) && (
                                    <button
                                      type="button"
                                      disabled={restoringHppRecipes}
                                      onClick={handleRestoreMissingHppRecipes}
                                      className="inline-flex h-8 items-center gap-1 rounded-full border border-[#D97706] bg-[#FEF3C7] px-3 text-[11px] font-semibold text-[#92400E] hover:bg-[#FDE68A]"
                                    >
                                      <RotateCcw className="h-3 w-3" />
                                      <span>Pulihkan Resep HPP</span>
                                    </button>
                                  )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedMenuId(menu.id);
                                    setActiveTab('hpp');
                                  }}
                                  className="inline-flex h-8 items-center gap-1 rounded-full bg-[#109A58] px-3 text-[11px] font-semibold text-white hover:bg-[#0D8A4E]"
                                >
                                  <Calculator className="h-3 w-3" />
                                  <span>Atur Resep &amp; HPP</span>
                                </button>
                              </div>
                            </div>

                            {menu.recipes.length === 0 ? (
                              <div className="rounded-lg border border-dashed border-[#D1D5DB] bg-[#F9FAFB] px-4 py-3 text-center text-xs text-[#6B7280]">
                                Belum ada komposisi bahan resep untuk menu ini. Klik{' '}
                                <strong>Atur Resep &amp; HPP</strong> untuk menambahkan bahan baku
                                atau gunakan tombol <strong>Pulihkan Resep HPP</strong> jika
                                tersedia.
                              </div>
                            ) : (
                              <div className="overflow-x-auto rounded-lg border border-[#E5E7EB]">
                                <table className="w-full text-left text-xs">
                                  <thead>
                                    <tr className="border-b border-[#E5E7EB] bg-[#F4F6F5]/70 text-[11px] text-[#6B7280]">
                                      <th className="px-3 py-2">Bahan Baku / Kemasan</th>
                                      <th className="px-3 py-2 text-right">Takaran / Porsi</th>
                                      <th className="px-3 py-2 text-right">Harga Beli / Unit</th>
                                      <th className="px-3 py-2 text-right">Subtotal HPP</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-[#E5E7EB]">
                                    {menu.recipes.map((rec) => {
                                      const inv = inventory.find(
                                        (i) => i.id === rec.inventory_item_id
                                      );
                                      if (!inv) {
                                        return (
                                          <tr
                                            key={rec.id}
                                            className="bg-[#FFFBEB] text-[#92400E]"
                                          >
                                            <td className="px-3 py-2 font-medium">
                                              Bahan tidak ditemukan di Inventori{' '}
                                              <span className="font-mono text-[10px] opacity-75">
                                                ({rec.inventory_item_id.slice(0, 8)}…)
                                              </span>
                                            </td>
                                            <td className="px-3 py-2 text-right tabular-nums">
                                              {rec.quantity_needed}
                                            </td>
                                            <td className="px-3 py-2 text-right">—</td>
                                            <td className="px-3 py-2 text-right font-semibold">
                                              Rp 0
                                            </td>
                                          </tr>
                                        );
                                      }
                                      const lineCost = Math.round(
                                        inv.last_purchase_price * rec.quantity_needed
                                      );
                                      return (
                                        <tr key={rec.id}>
                                          <td className="px-3 py-2 font-medium text-[#1A2E26]">
                                            {inv.name}
                                            <span className="ml-1.5 font-mono text-[10px] text-[#6B7280]">
                                              ({inv.sku})
                                            </span>
                                          </td>
                                          <td className="px-3 py-2 text-right text-[#1A2E26] tabular-nums">
                                            {rec.quantity_needed} {inv.unit}
                                          </td>
                                          <td className="px-3 py-2 text-right text-[#6B7280] tabular-nums">
                                            {formatRupiah(inv.last_purchase_price)} / {inv.unit}
                                          </td>
                                          <td className="px-3 py-2 text-right font-semibold text-[#1A2E26] tabular-nums">
                                            {formatRupiah(lineCost)}
                                          </td>
                                        </tr>
                                      );
                                    })}
                                  </tbody>
                                  <tfoot>
                                    <tr className="border-t border-[#E5E7EB] bg-[#F9FAFB] font-bold text-[#1A2E26]">
                                      <td colSpan={3} className="px-3 py-2 text-right">
                                        Total Modal HPP per Porsi
                                      </td>
                                      <td className="px-3 py-2 text-right text-[#109A58] tabular-nums">
                                        {formatRupiah(hpp.totalHpp)}
                                      </td>
                                    </tr>
                                  </tfoot>
                                </table>
                              </div>
                            )}
                          </div>
                        </td>
                      </tr>
                    )}
                    </React.Fragment>
                  );
                })
                )}
              </tbody>
            </table>
          </div>
          <DataTablePagination
            currentPage={paginatedMenus.currentPage}
            totalPages={paginatedMenus.totalPages}
            totalItems={paginatedMenus.totalItems}
            startIndex={paginatedMenus.startIndex}
            endIndex={paginatedMenus.endIndex}
            pageSize={paginatedMenus.pageSize}
            onPageChange={setCurrentPage}
            onPageSizeChange={setPageSize}
            itemLabel="menu"
          />
        </div>
      )}

      {/* TAB 2: Strictly Owner-Only Recipe & HPP Calculator */}
      {effectiveTab === 'hpp' &&
        (!isOwnerHppAuthorized ? (
          <AccessDenied
            title="Akses Kalkulator HPP Terbatas"
            description="Panel Resep & Kalkulasi HPP hanya dapat diakses oleh akun dengan role Owner."
            onNavigateBack={() => setActiveTab('menus')}
          />
        ) : !selectedMenu || !selectedHpp ? (
          <div className="rounded-2xl border border-[#E5E7EB] bg-white p-8 text-center">
            <p className="text-sm font-semibold text-[#1A2E26]">Belum ada menu untuk dihitung HPP</p>
            <p className="mt-1 text-xs text-[#6B7280]">
              Tambahkan menu terlebih dahulu di tab Daftar Menu atau klik tombol Refresh di atas.
            </p>
          </div>
        ) : (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              {/* Left Selector List */}
              <div className="rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] p-4 lg:col-span-4">
                <div className="flex items-center justify-between pb-3">
                  <h2 className="text-sm font-semibold text-[#1A2E26]">Pilih Menu</h2>
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#109A58]">
                    <Lock className="h-3 w-3" />
                    Khusus Owner
                  </span>
                </div>
                <div className="relative mb-2.5">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6B7280]" />
                  <input
                    type="search"
                    value={hppMenuSearch}
                    onChange={(e) => setHppMenuSearch(e.target.value)}
                    placeholder="Cari menu..."
                    aria-label="Cari menu untuk kalkulasi HPP"
                    className="h-8.5 w-full rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] pl-8 pr-3 text-xs text-[#1A2E26] focus:border-[#109A58] focus:bg-white focus:outline-none"
                  />
                </div>
                <div className="max-h-[420px] space-y-1 overflow-y-auto pb-2 pr-1">
                  {hppFilteredMenus.map((menu) => {
                    const active = menu.id === selectedMenu.id;
                    const menuHpp = calculateMenuHpp(menu.selling_price, menu.recipes, inventory);
                    return (
                      <button
                        key={menu.id}
                        type="button"
                        onClick={() => setSelectedMenuId(menu.id)}
                        className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-xs transition-colors ${
                          active
                            ? 'bg-[#E6F5EE] text-[#109A58]'
                            : 'text-[#1A2E26] hover:bg-[#F4F6F5]'
                        }`}
                      >
                        <div className="min-w-0 pr-2">
                          <p className="truncate font-semibold">{menu.name}</p>
                          <p className="text-[11px] opacity-75 tabular-nums">
                            {menu.recipes.length} bahan · FC {formatPercent(menuHpp.foodCostPercent)}
                          </p>
                        </div>
                        <span className="shrink-0 font-bold tabular-nums">
                          {formatRupiah(menu.selling_price)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Right BOM Recipe & Cost Breakdown */}
              <div className="space-y-4 lg:col-span-8">
                {/* HPP Summary Row */}
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] p-4">
                    <p className="text-xs text-[#6B7280]">Harga Jual</p>
                    <p
                      data-testid="hpp-selling-price"
                      className="mt-1 text-lg font-bold text-[#1A2E26] tabular-nums"
                    >
                      {formatRupiah(selectedMenu.selling_price)}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] p-4">
                    <p className="text-xs text-[#6B7280]">Total HPP</p>
                    <p
                      data-testid="hpp-total-cost"
                      className="mt-1 text-lg font-bold text-[#1A2E26] tabular-nums"
                    >
                      {formatRupiah(selectedHpp.totalHpp)}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] p-4">
                    <p className="text-xs text-[#6B7280]">Food Cost %</p>
                    <p
                      data-testid="hpp-food-cost"
                      className={`mt-1 text-lg font-bold tabular-nums ${
                        selectedHpp.foodCostPercent > 35
                          ? 'text-[#EF4444]'
                          : selectedHpp.foodCostPercent > 30
                            ? 'text-[#D97706]'
                            : 'text-[#109A58]'
                      }`}
                    >
                      {formatPercent(selectedHpp.foodCostPercent)}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] p-4">
                    <p className="text-xs text-[#6B7280]">Profit Bersih / Cup</p>
                    <p
                      data-testid="hpp-net-profit"
                      className="mt-1 text-lg font-bold text-[#109A58] tabular-nums"
                    >
                      {formatRupiah(selectedHpp.grossProfit)}
                    </p>
                  </div>
                </div>

                {/* Recipe Ingredients Card */}
                <div className="rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold text-[#1A2E26]">
                        Komposisi Resep (BOM) — {selectedMenu.name}
                      </h3>
                    </div>
                    <span className="rounded-full bg-[#E6F5EE] px-3 py-1 text-xs font-semibold text-[#109A58] tabular-nums">
                      Margin {formatPercent(selectedHpp.marginPercent)}
                    </span>
                  </div>

                  <div className="mt-4 overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-[#E5E7EB] text-[#6B7280]">
                          <th className="py-2.5 pr-3">Bahan Baku / Kemasan</th>
                          <th className="px-2 py-2.5 text-right whitespace-nowrap">Takaran / Porsi</th>
                          <th className="px-2 py-2.5 text-right whitespace-nowrap">Harga Beli / Unit</th>
                          <th className="px-3 py-2.5 text-right whitespace-nowrap">Subtotal HPP</th>
                          <th className="py-2.5 pl-2 text-right">Aksi</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E5E7EB]">
                        {selectedMenu.recipes.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="py-6 text-center text-[#6B7280]">
                              <p>
                                Belum ada bahan resep untuk menu ini. Tambahkan bahan baku di bawah.
                              </p>
                              {missingHppRecipes.menuNames.includes(selectedMenu.name) && (
                                <button
                                  type="button"
                                  disabled={restoringHppRecipes}
                                  onClick={handleRestoreMissingHppRecipes}
                                  className="mt-2.5 inline-flex h-8 items-center gap-1.5 rounded-full border border-[#D97706] bg-[#FEF3C7] px-3.5 text-xs font-semibold text-[#92400E] hover:bg-[#FDE68A]"
                                >
                                  <RotateCcw className="h-3.5 w-3.5" />
                                  <span>Pulihkan Resep HPP Menu Ini</span>
                                </button>
                              )}
                            </td>
                          </tr>
                        ) : (
                          selectedMenu.recipes.map((recipe) => {
                            const inv = inventory.find(
                              (i) => i.id === recipe.inventory_item_id
                            );
                            if (!inv) {
                              return (
                                <tr
                                  key={recipe.id}
                                  data-testid={`unmatched-recipe-${recipe.id}`}
                                  className="bg-[#FFFBEB] text-[#92400E]"
                                >
                                  <td className="py-3 pr-3 font-medium">
                                    Bahan tidak ditemukan di Inventori
                                    <span className="ml-1.5 font-mono text-[10px] opacity-75">
                                      ({recipe.inventory_item_id.slice(0, 8)}…)
                                    </span>
                                  </td>
                                  <td className="px-2 py-3 text-right tabular-nums">
                                    {recipe.quantity_needed}
                                  </td>
                                  <td className="px-2 py-3 text-right text-[#B45309]">—</td>
                                  <td className="px-3 py-3 text-right font-semibold tabular-nums">
                                    Rp 0
                                  </td>
                                  <td className="py-3 pl-2 text-right">
                                    <button
                                      type="button"
                                      onClick={() => handleRemoveRecipeIngredient(recipe.id)}
                                      aria-label="Hapus bahan tidak ditemukan dari resep"
                                      className="rounded-lg p-1 text-[#B45309] hover:bg-[#FEF2F2] hover:text-[#EF4444]"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                  </td>
                                </tr>
                              );
                            }
                            const lineCost = Math.round(
                              inv.last_purchase_price * recipe.quantity_needed
                            );
                            return (
                              <tr key={recipe.id}>
                                <td className="py-3 pr-3 font-medium text-[#1A2E26]">
                                  {inv.name}
                                  <span className="ml-1.5 font-mono text-[10px] text-[#6B7280]">
                                    ({inv.sku})
                                  </span>
                                </td>
                                <td className="px-2 py-3 text-right">
                                  <div className="inline-flex items-center justify-end gap-1.5">
                                    <input
                                      type="number"
                                      min={0.1}
                                      step="any"
                                      value={draftRecipeQtys[recipe.id] ?? String(recipe.quantity_needed)}
                                      aria-label={`Takaran ${inv.name} untuk ${selectedMenu.name}`}
                                      onChange={(e) =>
                                        handleUpdateRecipeQty(recipe.id, e.target.value, false)
                                      }
                                      onBlur={(e) =>
                                        handleUpdateRecipeQty(recipe.id, e.target.value, true)
                                      }
                                      className="h-7 w-20 rounded-lg border border-[#E5E7EB] px-2 text-right text-xs font-semibold text-[#1A2E26] tabular-nums focus:border-[#109A58] focus:outline-none"
                                    />
                                    <span className="w-8 text-left text-[#6B7280]">{inv.unit}</span>
                                  </div>
                                </td>
                                <td className="px-2 py-3 text-right text-[#6B7280] tabular-nums whitespace-nowrap">
                                  {formatRupiah(inv.last_purchase_price)} / {inv.unit}
                                </td>
                                <td className="px-3 py-3 text-right font-semibold text-[#1A2E26] tabular-nums whitespace-nowrap">
                                  {formatRupiah(lineCost)}
                                </td>
                                <td className="py-3 pl-2 text-right">
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveRecipeIngredient(recipe.id)}
                                    aria-label={`Hapus ${inv.name} dari resep`}
                                    className="rounded-lg p-1 text-[#6B7280] hover:bg-[#FEF2F2] hover:text-[#EF4444]"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>

                  {/* Add Ingredient to Recipe */}
                  <form
                    onSubmit={handleAddRecipeIngredient}
                    className="mt-4 space-y-2 border-t border-[#E5E7EB] pt-4"
                  >
                    {recipeError && (
                      <p className="text-xs font-medium text-[#EF4444]">{recipeError}</p>
                    )}
                    <div className="flex flex-wrap items-center gap-2.5">
                      <SearchableSelect
                        value={newIngredientId}
                        onChange={(e) => setNewIngredientId(e.target.value)}
                        aria-label="Pilih bahan baku dari inventori"
                        className="h-9 min-w-[220px] flex-1 rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                      >
                        {consumableInventory.map((inv) => (
                          <option key={inv.id} value={inv.id}>
                            {inv.name} ({inv.unit} · {formatRupiah(inv.last_purchase_price)}/
                            {inv.unit})
                          </option>
                        ))}
                      </SearchableSelect>
                      <input
                        type="number"
                        min={0.1}
                        step="any"
                        value={newIngredientQty}
                        onChange={(e) => setNewIngredientQty(e.target.value)}
                        placeholder={`Takaran (${selectedIngredientMeta?.unit ?? 'unit'})`}
                        aria-label="Takaran bahan per porsi"
                        className="h-9 w-36 rounded-xl border border-[#E5E7EB] px-3 text-xs text-[#1A2E26] tabular-nums focus:border-[#109A58] focus:outline-none"
                      />
                      <button
                        type="submit"
                        className="h-9 rounded-full bg-[#109A58] px-4 text-xs font-semibold text-white hover:bg-[#0D8A4E] whitespace-nowrap"
                      >
                        + Tambah Bahan
                      </button>
                    </div>
                  </form>
                </div>

                {/* Owner Pricing Suggestions & Selling Price Determination (AFTER HPP Calculation) */}
                <div
                  data-testid="hpp-tab-pricing-card"
                  className="rounded-2xl border border-[#109A58]/25 bg-[#FFFFFF] p-5 space-y-4"
                >
                  <div>
                    <h3 className="text-sm font-semibold text-[#1A2E26]">
                      Penentuan &amp; Saran Harga Jual — {selectedMenu.name}
                    </h3>
                  </div>

                  <OwnerPricingAdvisor
                    totalHpp={selectedHpp.totalHpp}
                    currentSellingPrice={Number(hppSellingPriceInput) || 0}
                    onSelectSuggestedPrice={(suggested) => {
                      setHppSellingPriceInput(String(suggested));
                      setRecipeError(null);
                    }}
                    testIdPrefix="hpp-tab-pricing"
                  />

                  <form
                    onSubmit={handleApplyHppSellingPrice}
                    className="flex flex-wrap items-end gap-3 border-t border-[#E5E7EB] pt-4"
                  >
                    <div className="min-w-[200px] flex-1">
                      <label
                        htmlFor="hpp-tab-selling-price"
                        className="block text-xs font-semibold text-[#1A2E26]"
                      >
                        Harga Jual Menu (Rp)
                      </label>
                      <input
                        id="hpp-tab-selling-price"
                        type="number"
                        min={1}
                        step={1}
                        value={hppSellingPriceInput}
                        onChange={(e) => setHppSellingPriceInput(e.target.value)}
                        placeholder="Pilih saran di atas atau masukkan harga jual"
                        className="mt-1.5 h-10 w-full rounded-xl border border-[#E5E7EB] bg-white px-3 text-sm font-bold text-[#1A2E26] tabular-nums focus:border-[#109A58] focus:outline-none"
                      />
                    </div>
                    <button
                      type="submit"
                      data-testid="hpp-tab-apply-price"
                      disabled={
                        savingTabPrice ||
                        Number(hppSellingPriceInput) <= 0 ||
                        Number(hppSellingPriceInput) === selectedMenu.selling_price
                      }
                      className="h-10 rounded-full bg-[#109A58] px-5 text-xs font-semibold text-white transition-colors hover:bg-[#0D8A4E] disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap"
                    >
                      {savingTabPrice ? 'Menyimpan...' : 'Terapkan Harga Jual'}
                    </button>
                  </form>
                  {recipeError && (
                    <div
                      role="alert"
                      data-testid="hpp-tab-price-inline-error"
                      className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700"
                    >
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>{recipeError}</span>
                    </div>
                  )}
                </div>
              </div>
            </div>
        ))}

      {/* Add / Edit Menu Modal */}
      <MenuFormModal
        isOpen={menuModalOpen}
        categories={categories}
        editingMenu={editingMenu}
        allMenus={menus}
        inventory={inventory}
        showHppWorkflow={isOwnerHppAuthorized}
        onClose={() => {
          setMenuModalOpen(false);
          setEditingMenu(null);
        }}
        onSubmit={handleSaveMenu}
      />

      {/* Confirm Delete Menu Dialog */}
      <ConfirmDialog
        open={Boolean(deletingMenu)}
        variant="danger"
        title="Hapus Menu?"
        description={
          deletingMenu && (
            <span>
              Menu <strong className="text-[#1A2E26]">{deletingMenu.name}</strong> akan dihapus
              permanen dari katalog POS dan daftar resep.
            </span>
          )
        }
        confirmLabel="Ya, Hapus Menu"
        cancelLabel="Batal"
        onCancel={() => setDeletingMenu(null)}
        onConfirm={handleConfirmDeleteMenu}
      />

      {/* Confirm Edit Menu Dialog */}
      <ConfirmDialog
        open={Boolean(pendingMenuEdit)}
        variant="warning"
        title="Konfirmasi Perubahan Data Menu"
        description={
          pendingMenuEdit && (
            <span>
              Simpan perubahan pada menu{' '}
              <strong className="text-[#1A2E26]">{pendingMenuEdit.data.name}</strong> dengan harga
              jual <strong>{formatRupiah(pendingMenuEdit.data.selling_price)}</strong>?
            </span>
          )
        }
        confirmLabel="Ya, Simpan Perubahan"
        cancelLabel="Batal"
        isBusy={confirmMenuBusy}
        onCancel={() => setPendingMenuEdit(null)}
        onConfirm={async () => {
          if (!pendingMenuEdit) return;
          setConfirmMenuBusy(true);
          try {
            const res = await updateMenuItem(pendingMenuEdit.id, {
              ...pendingMenuEdit.data,
              enableSupabaseSync: liveSupabaseEnabled,
            });
            if (!res.ok) {
              showFeedback(
                `Gagal menyimpan perubahan menu ke database (data dikembalikan): ${res.error || 'Coba ulangi.'}`,
                'error'
              );
            } else if (res.syncMode === 'local') {
              showFeedback(
                `Perubahan "${pendingMenuEdit.data.name}" hanya tersimpan lokal di browser ini (koneksi Supabase belum aktif), sehingga akan kembali ke awal saat refresh.`,
                'warning'
              );
            } else {
              showFeedback(
                `Menu "${pendingMenuEdit.data.name}" (${formatRupiah(pendingMenuEdit.data.selling_price)}) tersimpan ke database Supabase.`
              );
            }
            setPendingMenuEdit(null);
          } finally {
            setConfirmMenuBusy(false);
          }
        }}
      />
    </div>
  );
}
