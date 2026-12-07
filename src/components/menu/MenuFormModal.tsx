import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Calculator, ImagePlus, Layers, Lock, Minus, Plus, Sparkles, Trash2, X } from 'lucide-react';
import type { MenuItemInput } from '../../context/StoreContext';
import type { Category, InventoryItem, MenuBundleItem, MenuItem, MenuRecipeItem } from '../../types';
import {
  aggregateBundleRecipes,
  calculateBundleEconomics,
  formatBundleItemsSummary,
} from '../../utils/bundleMenu';
import { formatPercent, formatRupiah } from '../../utils/format';
import {
  uploadMenuImage,
  type MenuImageUploadProgress,
} from '../../services/menuImageService';
import { haveMenuRecipesChanged } from '../../services/operationsService';
import { inferCategoryVisualTone, resolveMenuCategoryId } from '../../utils/menuCategoryMatcher';
import { calculateMenuHpp } from '../../utils/posCalculations';
import { ProductVisual } from '../common/ProductVisual';
import { ModalPortal } from '../common/ModalPortal';
import { OwnerPricingAdvisor } from './OwnerPricingAdvisor';
import { SearchableSelect } from '../common/SearchableSelect';

interface MenuFormModalProps {
  isOpen: boolean;
  categories: Category[];
  editingMenu: MenuItem | null;
  allMenus?: MenuItem[];
  inventory?: InventoryItem[];
  showHppWorkflow?: boolean;
  onClose: () => void;
  onSubmit: (data: MenuItemInput, editingId: string | null) => Promise<void>;
}

const CATEGORY_DEFAULT_TONES: Record<string, MenuItem['visual_tone']> = {
  'cat-coffee': 'latte',
  'cat-non-coffee': 'matcha',
  'cat-food': 'savory',
  'cat-snack': 'pastry',
};

export function MenuFormModal({
  isOpen,
  categories,
  editingMenu,
  allMenus = [],
  inventory = [],
  showHppWorkflow = false,
  onClose,
  onSubmit,
}: MenuFormModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const initializedModalKeyRef = useRef<string | null>(null);

  const selectableCategories = useMemo(
    () => categories.filter((c) => c.id !== 'all'),
    [categories]
  );
  const defaultCategoryId = selectableCategories[0]?.id ?? 'cat-coffee';

  const [name, setName] = useState('');
  const [categoryId, setCategoryId] = useState(defaultCategoryId);
  const [sellingPrice, setSellingPrice] = useState('');
  const [description, setDescription] = useState('');
  const [imageUrl, setImageUrl] = useState<string | undefined>(undefined);
  const [isAvailable, setIsAvailable] = useState(true);
  const [isBundle, setIsBundle] = useState(false);
  const [bundleItems, setBundleItems] = useState<MenuBundleItem[]>([]);
  const [selectedBundleMenuId, setSelectedBundleMenuId] = useState('');
  const [selectedBundleQty, setSelectedBundleQty] = useState('1');
  const [draftRecipes, setDraftRecipes] = useState<MenuRecipeItem[]>([]);
  const [ingredientId, setIngredientId] = useState('');
  const [ingredientQty, setIngredientQty] = useState('');
  const [recipeInlineError, setRecipeInlineError] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [imageProgress, setImageProgress] = useState<MenuImageUploadProgress | null>(null);
  const [imageWarning, setImageWarning] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const consumableInventory = useMemo(
    () =>
      inventory.filter(
        (item) => item.category_type === 'raw_material' || item.category_type === 'packaging'
      ),
    [inventory]
  );

  const inventoryById = useMemo(
    () => new Map(inventory.map((item) => [item.id, item])),
    [inventory]
  );

  const availableConstituentMenus = useMemo(
    () => allMenus.filter((m) => !m.is_bundle && m.id !== editingMenu?.id),
    [allMenus, editingMenu?.id]
  );

  useEffect(() => {
    if (!isOpen) {
      initializedModalKeyRef.current = null;
      return;
    }
    const modalKey = editingMenu?.id ?? 'new';
    if (initializedModalKeyRef.current === modalKey) return;
    initializedModalKeyRef.current = modalKey;

    if (editingMenu) {
      const resolvedEditCat = resolveMenuCategoryId(editingMenu.category_id, categories);
      const validEditCat = selectableCategories.some((c) => c.id === resolvedEditCat)
        ? resolvedEditCat
        : defaultCategoryId;
      setName(editingMenu.name);
      setCategoryId(validEditCat);
      setSellingPrice(String(editingMenu.selling_price));
      setDescription(editingMenu.description);
      setImageUrl(editingMenu.image_url);
      setIsAvailable(editingMenu.is_available);
      setIsBundle(Boolean(editingMenu.is_bundle));
      setBundleItems(editingMenu.bundle_items ? editingMenu.bundle_items.map((b) => ({ ...b })) : []);
      setDraftRecipes(editingMenu.recipes.map((r) => ({ ...r })));
    } else {
      setName('');
      setCategoryId(defaultCategoryId);
      setSellingPrice('');
      setDescription('');
      setImageUrl(undefined);
      setIsAvailable(true);
      setIsBundle(false);
      setBundleItems([]);
      setDraftRecipes([]);
    }
    setImageProgress(null);
    setImageWarning(null);
    setSelectedBundleMenuId(availableConstituentMenus[0]?.id ?? '');
    setSelectedBundleQty('1');
    setIngredientId(consumableInventory[0]?.id ?? '');
    setIngredientQty('');
    setRecipeInlineError(null);
    setErrorMsg(null);
  }, [isOpen, editingMenu, consumableInventory, availableConstituentMenus, categories, selectableCategories, defaultCategoryId]);

  useEffect(() => {
    if (!isOpen) return;
    if (!ingredientId && consumableInventory.length > 0) {
      setIngredientId(consumableInventory[0].id);
    }
    if (!selectedBundleMenuId && availableConstituentMenus.length > 0) {
      setSelectedBundleMenuId(availableConstituentMenus[0].id);
    }
  }, [isOpen, ingredientId, consumableInventory, selectedBundleMenuId, availableConstituentMenus]);

  useEffect(() => {
    if (!isOpen || selectableCategories.length === 0) return;
    if (!selectableCategories.some((c) => c.id === categoryId)) {
      setCategoryId(defaultCategoryId);
    }
  }, [isOpen, selectableCategories, categoryId, defaultCategoryId]);

  const parsedSellingPrice = Number(sellingPrice) || 0;

  const hppSummary = useMemo(
    () => calculateMenuHpp(parsedSellingPrice, draftRecipes, inventory),
    [parsedSellingPrice, draftRecipes, inventory]
  );

  const bundleEconomics = useMemo(
    () =>
      isBundle
        ? calculateBundleEconomics(bundleItems, parsedSellingPrice, allMenus, inventory)
        : null,
    [isBundle, bundleItems, parsedSellingPrice, allMenus, inventory]
  );

  if (!isOpen) return null;

  const selectedIngredientMeta = consumableInventory.find((i) => i.id === ingredientId);
  const requiresHppBeforePrice = !editingMenu && showHppWorkflow && consumableInventory.length > 0;
  const isPriceStepUnlocked =
    !requiresHppBeforePrice || hppSummary.totalHpp > 0 || (isBundle && bundleItems.length > 0);

  const syncRecipesFromBundle = (nextBundleItems: MenuBundleItem[]) => {
    const merged = aggregateBundleRecipes(
      nextBundleItems,
      allMenus,
      editingMenu?.id ?? 'bundle-draft'
    );
    setDraftRecipes(merged);
  };

  const handleToggleBundle = (checked: boolean) => {
    setIsBundle(checked);
    setErrorMsg(null);
    if (checked) {
      if (bundleItems.length > 0) {
        syncRecipesFromBundle(bundleItems);
      }
    } else {
      setBundleItems([]);
    }
  };

  const handleAddBundleItem = () => {
    const qty = Math.max(1, Math.floor(Number(selectedBundleQty) || 1));
    const picked = availableConstituentMenus.find((m) => m.id === selectedBundleMenuId);
    if (!picked) return;
    const exists = bundleItems.some((b) => b.menu_id === picked.id);
    const nextItems: MenuBundleItem[] = exists
      ? bundleItems.map((b) =>
          b.menu_id === picked.id ? { ...b, quantity: b.quantity + qty } : b
        )
      : [
          ...bundleItems,
          {
            menu_id: picked.id,
            menu_name: picked.name,
            quantity: qty,
          },
        ];
    setBundleItems(nextItems);
    syncRecipesFromBundle(nextItems);
    setSelectedBundleQty('1');
    setErrorMsg(null);
  };

  const handleUpdateBundleQty = (menuId: string, delta: number) => {
    const nextItems = bundleItems
      .map((b) => (b.menu_id === menuId ? { ...b, quantity: b.quantity + delta } : b))
      .filter((b) => b.quantity > 0);
    setBundleItems(nextItems);
    syncRecipesFromBundle(nextItems);
  };

  const handleRemoveBundleItem = (menuId: string) => {
    const nextItems = bundleItems.filter((b) => b.menu_id !== menuId);
    setBundleItems(nextItems);
    syncRecipesFromBundle(nextItems);
  };

  const applyBundleDiscountPreset = (discountPercent: number) => {
    if (!bundleEconomics || bundleEconomics.normalPrice <= 0) return;
    const raw = bundleEconomics.normalPrice * (1 - discountPercent / 100);
    const rounded = Math.max(500, Math.round(raw / 500) * 500);
    setSellingPrice(String(rounded));
    setErrorMsg(null);
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setUploadingImage(true);
    setImageWarning(null);
    setErrorMsg(null);
    setImageProgress({ stage: 'validating', percent: 2, message: 'Menyiapkan foto…' });
    try {
      const result = await uploadMenuImage(file, {
        menuId: editingMenu?.id ?? null,
        onProgress: setImageProgress,
      });
      setImageUrl(result.url);
      if (result.warning) setImageWarning(result.warning);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Gagal memproses gambar. Gunakan file JPG/PNG/WEBP.'
      );
      setImageProgress(null);
    } finally {
      setUploadingImage(false);
    }
  };

  const handleAddDraftIngredient = () => {
    const qty = Number(ingredientQty);
    if (!ingredientId || !qty || qty <= 0) {
      setRecipeInlineError('Pilih bahan baku/kemasan dan isi takaran lebih dari 0.');
      return;
    }

    setDraftRecipes((prev) => {
      const existing = prev.find((r) => r.inventory_item_id === ingredientId);
      if (existing) {
        return prev.map((r) =>
          r.inventory_item_id === ingredientId ? { ...r, quantity_needed: qty } : r
        );
      }
      return [
        ...prev,
        {
          id: `draft-rec-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          menu_id: editingMenu?.id ?? 'draft-menu',
          inventory_item_id: ingredientId,
          quantity_needed: qty,
        },
      ];
    });
    setIngredientQty('');
    setRecipeInlineError(null);
    setErrorMsg(null);
  };

  const handleUpdateDraftQty = (recipeId: string, rawQty: string) => {
    const qty = Number(rawQty);
    if (Number.isNaN(qty) || qty <= 0) return;
    setDraftRecipes((prev) =>
      prev.map((r) => (r.id === recipeId ? { ...r, quantity_needed: qty } : r))
    );
  };

  const handleRemoveDraftIngredient = (recipeId: string) => {
    setDraftRecipes((prev) => prev.filter((r) => r.id !== recipeId));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (uploadingImage) {
      setErrorMsg('Tunggu proses unggah foto selesai sebelum menyimpan menu.');
      return;
    }
    const priceNum = Number(sellingPrice);
    if (!name.trim()) {
      setErrorMsg('Nama menu wajib diisi.');
      return;
    }
    if (isBundle && bundleItems.length === 0) {
      setErrorMsg('Pilih minimal 1 menu penyusun untuk paket bundling.');
      return;
    }
    if (!isPriceStepUnlocked) {
      setErrorMsg(
        'Lengkapi Kalkulasi HPP (minimal 1 bahan baku/kemasan) pada Langkah 2 terlebih dahulu sebelum menentukan harga jual.'
      );
      return;
    }
    if (!priceNum || priceNum <= 0) {
      setErrorMsg('Harga jual harus berupa angka lebih dari 0.');
      return;
    }

    const defaultDesc = isBundle
      ? `Paket Bundling: ${formatBundleItemsSummary(bundleItems)}`
      : 'Menu pilihan BrewFlow Coffee Shop';

    const effectiveCategoryId = selectableCategories.some((c) => c.id === categoryId)
      ? categoryId
      : defaultCategoryId;

    const shouldSubmitRecipes =
      !editingMenu
        ? showHppWorkflow || isBundle
        : (showHppWorkflow || isBundle) &&
          haveMenuRecipesChanged(editingMenu.recipes, draftRecipes);

    setSubmitting(true);
    try {
      await onSubmit(
        {
          name,
          category_id: effectiveCategoryId,
          selling_price: priceNum,
          description: description.trim() || defaultDesc,
          visual_tone:
            editingMenu?.visual_tone ??
            CATEGORY_DEFAULT_TONES[effectiveCategoryId] ??
            inferCategoryVisualTone(effectiveCategoryId, categories),
          image_url: imageUrl,
          is_available: isAvailable,
          is_bundle: isBundle,
          bundle_items: isBundle ? bundleItems : [],
          ...(shouldSubmitRecipes ? { recipes: draftRecipes } : {}),
        },
        editingMenu?.id ?? null
      );
      setSubmitting(false);
      onClose();
    } catch (err) {
      setSubmitting(false);
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal menyimpan menu. Silakan coba lagi.'
      );
    }
  };

  return (
    <ModalPortal>
      <div
        className="fixed inset-0 z-[60] flex items-center justify-center bg-[#1A2E26]/45 p-4 backdrop-blur-[1px]"
        role="dialog"
        aria-modal="true"
        aria-label={editingMenu ? `Edit Menu ${editingMenu.name}` : 'Tambah Menu Baru'}
      >
      <div
        className={`flex max-h-[92vh] w-full flex-col overflow-hidden rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] shadow-xl ${
          showHppWorkflow ? 'max-w-3xl' : 'max-w-lg'
        }`}
      >
        <div className="flex shrink-0 items-center justify-between border-b border-[#E5E7EB] px-6 py-4">
          <div>
            <h2 className="text-base font-semibold text-[#1A2E26]">
              {editingMenu ? `Edit Menu: ${editingMenu.name}` : 'Tambah Menu Baru'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup form menu"
            className="rounded-lg p-1.5 text-[#6B7280] hover:bg-[#F4F6F5] hover:text-[#1A2E26]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="flex-1 space-y-5 overflow-y-auto p-6">
            {errorMsg && (
              <div
                role="alert"
                className="rounded-xl border border-[#EF4444]/30 bg-[#FEF2F2] px-3.5 py-2.5 text-xs font-medium text-[#EF4444]"
              >
                {errorMsg}
              </div>
            )}

            {/* SECTION 1: Informasi Dasar Menu */}
            <section className="space-y-4">
              {showHppWorkflow && (
                <div className="flex items-center gap-2">
                  <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-[#109A58] text-[11px] font-bold text-white">
                    1
                  </span>
                  <h3 className="text-xs font-bold uppercase tracking-wide text-[#1A2E26]">
                    Informasi Dasar Menu
                  </h3>
                </div>
              )}

              {/* Photo Upload Row */}
              <div className="flex items-center gap-4 rounded-xl border border-[#E5E7EB] bg-[#F4F6F5]/60 p-3.5">
                <ProductVisual
                  tone={editingMenu?.visual_tone ?? CATEGORY_DEFAULT_TONES[categoryId] ?? 'latte'}
                  name={name || 'Preview Menu'}
                  imageUrl={imageUrl}
                  size="md"
                />
                <div className="min-w-0 flex-1 space-y-2">
                  <p className="text-xs font-semibold text-[#1A2E26]">Foto Produk Menu</p>
                  <p className="text-[11px] text-[#6B7280]">
                    Format JPG/PNG/WEBP, maks. 12 MB (otomatis dikompresi &amp; disimpan ke cloud).
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*"
                      onChange={handleImageUpload}
                      aria-label="Unggah foto produk menu"
                      className="hidden"
                    />
                    <button
                      type="button"
                      disabled={uploadingImage}
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 rounded-full bg-[#E6F5EE] px-3.5 py-1.5 text-xs font-semibold text-[#109A58] hover:bg-[#D5EFE2] disabled:opacity-50"
                    >
                      <ImagePlus className="h-3.5 w-3.5" />
                      <span>
                        {uploadingImage
                          ? `Memproses foto… ${imageProgress?.percent ?? 0}%`
                          : imageUrl
                            ? 'Ganti Gambar'
                            : 'Upload Gambar'}
                      </span>
                    </button>
                    {imageUrl && !uploadingImage && (
                      <button
                        type="button"
                        onClick={() => {
                          setImageUrl(undefined);
                          setImageWarning(null);
                          setImageProgress(null);
                          if (fileInputRef.current) fileInputRef.current.value = '';
                        }}
                        className="inline-flex items-center gap-1 rounded-full border border-[#E5E7EB] bg-white px-3 py-1.5 text-xs font-semibold text-[#6B7280] hover:text-[#EF4444]"
                      >
                        <Trash2 className="h-3 w-3" />
                        <span>Hapus Foto</span>
                      </button>
                    )}
                  </div>
                  {imageProgress && (
                    <div className="space-y-1" role="status" aria-live="polite">
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#E5E7EB]">
                        <div
                          className={`h-full rounded-full transition-all duration-200 ${
                            imageProgress.stage === 'done' ? 'bg-[#109A58]' : 'bg-[#109A58]/80'
                          }`}
                          style={{ width: `${imageProgress.percent}%` }}
                        />
                      </div>
                      <p className="text-[11px] text-[#6B7280]">{imageProgress.message}</p>
                    </div>
                  )}
                  {imageWarning && (
                    <p className="text-[11px] leading-relaxed text-[#B45309]">{imageWarning}</p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className={showHppWorkflow ? 'sm:col-span-1' : 'sm:col-span-2'}>
                  <label htmlFor="menu-name" className="block text-xs font-semibold text-[#1A2E26]">
                    Nama Menu *
                  </label>
                  <input
                    id="menu-name"
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Misal: Caramel Oat Latte"
                    className="mt-1.5 h-10 w-full rounded-xl border border-[#E5E7EB] px-3 text-sm text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="menu-category"
                    className="block text-xs font-semibold text-[#1A2E26]"
                  >
                    Kategori *
                  </label>
                  <SearchableSelect
                    id="menu-category"
                    value={categoryId}
                    onChange={(e) => setCategoryId(e.target.value)}
                    className="mt-1.5 h-10 w-full rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                  >
                    {selectableCategories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </SearchableSelect>
                </div>

                {/* Non-Owner retains standard price field here (HPP is Owner-only) */}
                {!showHppWorkflow && (
                  <div>
                    <label
                      htmlFor="menu-price"
                      className="block text-xs font-semibold text-[#1A2E26]"
                    >
                      Harga Jual (Rp) *
                    </label>
                    <input
                      id="menu-price"
                      type="number"
                      min={1}
                      step={1}
                      value={sellingPrice}
                      onChange={(e) => setSellingPrice(e.target.value)}
                      placeholder="32000"
                      className="mt-1.5 h-10 w-full rounded-xl border border-[#E5E7EB] px-3 text-xs font-semibold text-[#1A2E26] tabular-nums focus:border-[#109A58] focus:outline-none"
                    />
                  </div>
                )}

                <div className="sm:col-span-2">
                  <label htmlFor="menu-desc" className="block text-xs font-semibold text-[#1A2E26]">
                    Deskripsi Menu
                  </label>
                  <input
                    id="menu-desc"
                    type="text"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Deskripsi singkat cita rasa menu..."
                    className="mt-1.5 h-10 w-full rounded-xl border border-[#E5E7EB] px-3 text-xs text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                  />
                </div>

                <div className="sm:col-span-2 space-y-3">
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-[#1A2E26]">
                    <input
                      type="checkbox"
                      checked={isAvailable}
                      onChange={(e) => setIsAvailable(e.target.checked)}
                      className="h-4 w-4 accent-[#109A58]"
                    />
                    <span>Tampilkan menu sebagai tersedia di layar Kasir / POS</span>
                  </label>

                  {/* Menu Bundling Toggle & Composer */}
                  {availableConstituentMenus.length > 0 && (
                    <div className="rounded-xl border border-[#109A58]/30 bg-[#E6F5EE]/40 p-3.5 space-y-3">
                      <label className="flex items-start gap-2.5 cursor-pointer">
                        <input
                          type="checkbox"
                          data-testid="menu-bundle-toggle"
                          checked={isBundle}
                          onChange={(e) => handleToggleBundle(e.target.checked)}
                          className="mt-0.5 h-4 w-4 accent-[#109A58]"
                        />
                        <div className="min-w-0">
                          <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#1A2E26]">
                            <Layers className="h-3.5 w-3.5 text-[#109A58]" />
                            Menu Bundling (Paket)
                          </span>
                        </div>
                      </label>

                      {isBundle && (
                        <div
                          data-testid="bundle-composer-panel"
                          className="space-y-3 border-t border-[#109A58]/20 pt-3"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <SearchableSelect
                              aria-label="Pilih menu penyusun paket bundling"
                              data-testid="bundle-menu-select"
                              value={selectedBundleMenuId}
                              onChange={(e) => setSelectedBundleMenuId(e.target.value)}
                              className="h-9 min-w-[190px] flex-1 rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                            >
                              {availableConstituentMenus.map((m) => (
                                <option key={m.id} value={m.id}>
                                  {m.name} ({formatRupiah(m.selling_price)})
                                </option>
                              ))}
                            </SearchableSelect>
                            <input
                              type="number"
                              min={1}
                              step={1}
                              aria-label="Jumlah porsi menu dalam paket"
                              data-testid="bundle-menu-qty"
                              value={selectedBundleQty}
                              onChange={(e) => setSelectedBundleQty(e.target.value)}
                              className="h-9 w-20 rounded-xl border border-[#E5E7EB] bg-white px-2.5 text-center text-xs font-semibold text-[#1A2E26] tabular-nums focus:border-[#109A58] focus:outline-none"
                            />
                            <button
                              type="button"
                              data-testid="bundle-add-item-btn"
                              onClick={handleAddBundleItem}
                              className="inline-flex h-9 items-center gap-1 rounded-full bg-[#109A58] px-3.5 text-xs font-semibold text-white hover:bg-[#0D8A4E] whitespace-nowrap"
                            >
                              <Plus className="h-3.5 w-3.5" />
                              <span>Tambah ke Paket</span>
                            </button>
                          </div>

                          {bundleItems.length === 0 ? (
                            <p className="rounded-lg border border-dashed border-[#109A58]/30 bg-white px-3 py-2.5 text-center text-[11px] text-[#6B7280]">
                              Belum ada menu dalam paket. Pilih minimal 2 menu lalu klik &ldquo;Tambah
                              ke Paket&rdquo;.
                            </p>
                          ) : (
                            <div className="space-y-2">
                              <div className="divide-y divide-[#E5E7EB] overflow-hidden rounded-xl border border-[#E5E7EB] bg-white">
                                {bundleItems.map((entry) => {
                                  const refMenu = allMenus.find((m) => m.id === entry.menu_id);
                                  const lineNormal = (refMenu?.selling_price ?? 0) * entry.quantity;
                                  return (
                                    <div
                                      key={entry.menu_id}
                                      className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                                    >
                                      <div className="min-w-0">
                                        <p className="truncate font-semibold text-[#1A2E26]">
                                          {entry.menu_name}
                                        </p>
                                        <p className="text-[11px] text-[#6B7280] tabular-nums">
                                          Normal: {formatRupiah(refMenu?.selling_price ?? 0)} ×{' '}
                                          {entry.quantity} = {formatRupiah(lineNormal)}
                                        </p>
                                      </div>
                                      <div className="flex items-center gap-1.5">
                                        <button
                                          type="button"
                                          onClick={() => handleUpdateBundleQty(entry.menu_id, -1)}
                                          aria-label={`Kurangi ${entry.menu_name}`}
                                          className="flex h-6 w-6 items-center justify-center rounded-full border border-[#E5E7EB] bg-[#F4F6F5] text-[#1A2E26] hover:border-[#109A58]"
                                        >
                                          <Minus className="h-3 w-3" />
                                        </button>
                                        <span className="w-5 text-center font-bold tabular-nums">
                                          {entry.quantity}
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() => handleUpdateBundleQty(entry.menu_id, 1)}
                                          aria-label={`Tambah ${entry.menu_name}`}
                                          className="flex h-6 w-6 items-center justify-center rounded-full bg-[#109A58] text-white hover:bg-[#0D8A4E]"
                                        >
                                          <Plus className="h-3 w-3" />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => handleRemoveBundleItem(entry.menu_id)}
                                          aria-label={`Hapus ${entry.menu_name} dari paket`}
                                          className="ml-1 rounded-lg p-1 text-[#6B7280] hover:bg-[#FEF2F2] hover:text-[#EF4444]"
                                        >
                                          <Trash2 className="h-3.5 w-3.5" />
                                        </button>
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>

                              {bundleEconomics && bundleEconomics.normalPrice > 0 && (
                                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white px-3 py-2 text-xs border border-[#109A58]/25">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="text-[#6B7280]">Total Harga Normal:</span>
                                    <strong
                                      data-testid="bundle-normal-price"
                                      className="font-bold text-[#1A2E26] tabular-nums"
                                    >
                                      {formatRupiah(bundleEconomics.normalPrice)}
                                    </strong>
                                    {parsedSellingPrice > 0 && bundleEconomics.savingsAmount > 0 && (
                                      <span
                                        data-testid="bundle-savings-badge"
                                        className="inline-flex items-center gap-1 rounded-full bg-[#E6F5EE] px-2 py-0.5 text-[11px] font-bold text-[#109A58] tabular-nums"
                                      >
                                        <Sparkles className="h-3 w-3" />
                                        Hemat {formatRupiah(bundleEconomics.savingsAmount)} (
                                        {bundleEconomics.savingsPercent.toFixed(0)}%)
                                      </span>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-1">
                                    {[10, 15, 20].map((pct) => (
                                      <button
                                        key={pct}
                                        type="button"
                                        onClick={() => applyBundleDiscountPreset(pct)}
                                        className="rounded-full border border-[#109A58]/30 bg-[#E6F5EE]/70 px-2.5 py-0.5 text-[10px] font-semibold text-[#109A58] hover:bg-[#109A58] hover:text-white"
                                      >
                                        Diskon {pct}%
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </section>

            {/* SECTION 2 (OWNER ONLY): Kalkulasi HPP (Komposisi Bahan Baku & Kemasan) */}
            {showHppWorkflow && (
              <section
                data-testid="menu-modal-hpp-section"
                className="space-y-3 rounded-2xl border border-[#E5E7EB] bg-[#F9FAFB] p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-[#109A58] text-[11px] font-bold text-white">
                      2
                    </span>
                    <h3 className="text-xs font-bold uppercase tracking-wide text-[#1A2E26]">
                      Kalkulasi HPP (Resep Bahan &amp; Kemasan)
                    </h3>
                  </div>
                  <div className="inline-flex items-center gap-1.5 rounded-full border border-[#109A58]/25 bg-[#E6F5EE] px-3 py-1 text-xs font-bold text-[#109A58] tabular-nums">
                    <Calculator className="h-3.5 w-3.5" />
                    <span data-testid="modal-total-hpp">
                      Modal HPP: {formatRupiah(hppSummary.totalHpp)}
                    </span>
                  </div>
                </div>

                {/* Add Ingredient Controls */}
                <div className="flex flex-wrap items-center gap-2">
                  <SearchableSelect
                    id="modal-hpp-ingredient"
                    value={ingredientId}
                    onChange={(e) => setIngredientId(e.target.value)}
                    aria-label="Pilih bahan baku untuk kalkulasi HPP"
                    className="h-9 min-w-[200px] flex-1 rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                  >
                    {consumableInventory.length === 0 ? (
                      <option value="">Belum ada bahan baku / kemasan di Inventori</option>
                    ) : (
                      consumableInventory.map((inv) => (
                        <option key={inv.id} value={inv.id}>
                          {inv.name} ({formatRupiah(inv.last_purchase_price)}/{inv.unit})
                        </option>
                      ))
                    )}
                  </SearchableSelect>
                  <input
                    id="modal-hpp-qty"
                    type="number"
                    min={0.1}
                    step="any"
                    value={ingredientQty}
                    onChange={(e) => setIngredientQty(e.target.value)}
                    placeholder={`Takaran (${selectedIngredientMeta?.unit ?? 'unit'})`}
                    aria-label="Takaran bahan per porsi"
                    className="h-9 w-36 rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs text-[#1A2E26] tabular-nums focus:border-[#109A58] focus:outline-none"
                  />
                  <button
                    type="button"
                    data-testid="modal-add-hpp-ingredient"
                    onClick={handleAddDraftIngredient}
                    disabled={consumableInventory.length === 0}
                    className="inline-flex h-9 items-center gap-1 rounded-full bg-[#109A58] px-3.5 text-xs font-semibold text-white hover:bg-[#0D8A4E] disabled:opacity-50 whitespace-nowrap"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Tambah Bahan</span>
                  </button>
                </div>

                {recipeInlineError && (
                  <p className="text-[11px] font-medium text-[#EF4444]">{recipeInlineError}</p>
                )}

                {/* Draft Recipe List */}
                {draftRecipes.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[#D1D5DB] bg-white px-4 py-4 text-center text-xs text-[#6B7280]">
                    Belum ada bahan yang dimasukkan. Tambahkan bahan di atas untuk menghitung HPP.
                  </div>
                ) : (
                  <div className="overflow-hidden rounded-xl border border-[#E5E7EB] bg-white">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-[#E5E7EB] bg-[#F4F6F5]/70 text-[11px] text-[#6B7280]">
                          <th className="px-3 py-2">Bahan / Kemasan</th>
                          <th className="px-2 py-2 text-right">Takaran</th>
                          <th className="px-2 py-2 text-right">Harga/Unit</th>
                          <th className="px-3 py-2 text-right">Subtotal</th>
                          <th className="px-2 py-2 text-right"></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E5E7EB]">
                        {draftRecipes.map((recipe) => {
                          const inv = inventoryById.get(recipe.inventory_item_id);
                          if (!inv) {
                            return (
                              <tr key={recipe.id} className="bg-[#FFFBEB] text-[#92400E]">
                                <td className="px-3 py-2 font-medium">
                                  Bahan tidak ditemukan di Inventori{' '}
                                  <span className="font-mono text-[10px] opacity-75">
                                    ({recipe.inventory_item_id.slice(0, 8)}…)
                                  </span>
                                </td>
                                <td className="px-2 py-2 text-right tabular-nums">
                                  {recipe.quantity_needed}
                                </td>
                                <td className="px-2 py-2 text-right">—</td>
                                <td className="px-3 py-2 text-right font-semibold">Rp 0</td>
                                <td className="px-2 py-2 text-right">
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveDraftIngredient(recipe.id)}
                                    aria-label="Hapus bahan tidak ditemukan dari kalkulasi HPP"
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
                              <td className="px-3 py-2 font-medium text-[#1A2E26]">{inv.name}</td>
                              <td className="px-2 py-2 text-right">
                                <div className="inline-flex items-center justify-end gap-1">
                                  <input
                                    type="number"
                                    min={0.1}
                                    step="any"
                                    value={recipe.quantity_needed}
                                    aria-label={`Ubah takaran ${inv.name}`}
                                    onChange={(e) =>
                                      handleUpdateDraftQty(recipe.id, e.target.value)
                                    }
                                    className="h-7 w-16 rounded-lg border border-[#E5E7EB] px-1.5 text-right text-xs font-semibold text-[#1A2E26] tabular-nums focus:border-[#109A58] focus:outline-none"
                                  />
                                  <span className="w-7 text-left text-[11px] text-[#6B7280]">
                                    {inv.unit}
                                  </span>
                                </div>
                              </td>
                              <td className="px-2 py-2 text-right text-[11px] text-[#6B7280] tabular-nums whitespace-nowrap">
                                {formatRupiah(inv.last_purchase_price)}
                              </td>
                              <td className="px-3 py-2 text-right font-semibold text-[#1A2E26] tabular-nums whitespace-nowrap">
                                {formatRupiah(lineCost)}
                              </td>
                              <td className="px-2 py-2 text-right">
                                <button
                                  type="button"
                                  onClick={() => handleRemoveDraftIngredient(recipe.id)}
                                  aria-label={`Hapus ${inv.name} dari kalkulasi HPP`}
                                  className="rounded-lg p-1 text-[#6B7280] hover:bg-[#FEF2F2] hover:text-[#EF4444]"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            )}

            {/* SECTION 3 (OWNER ONLY): Saran & Penentuan Harga Jual (STRICTLY AFTER HPP!) */}
            {showHppWorkflow && (
              <section
                data-testid="menu-modal-pricing-section"
                className="space-y-4 rounded-2xl border border-[#109A58]/25 bg-white p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold ${
                        isPriceStepUnlocked
                          ? 'bg-[#109A58] text-white'
                          : 'bg-[#E5E7EB] text-[#6B7280]'
                      }`}
                    >
                      3
                    </span>
                    <h3 className="text-xs font-bold uppercase tracking-wide text-[#1A2E26]">
                      Saran &amp; Penentuan Harga Jual
                    </h3>
                  </div>
                  {!isPriceStepUnlocked && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#FFFBEB] px-2.5 py-0.5 text-[11px] font-semibold text-[#B45309]">
                      <Lock className="h-3 w-3" />
                      Isi HPP di Langkah 2 dulu
                    </span>
                  )}
                </div>

                <OwnerPricingAdvisor
                  totalHpp={hppSummary.totalHpp}
                  currentSellingPrice={parsedSellingPrice}
                  onSelectSuggestedPrice={(suggested) => {
                    setSellingPrice(String(suggested));
                    setErrorMsg(null);
                  }}
                  compact
                  testIdPrefix="modal-pricing"
                />

                <div className="grid grid-cols-1 gap-3 border-t border-[#E5E7EB] pt-3 sm:grid-cols-12 sm:items-end">
                  <div className="sm:col-span-6">
                    <label
                      htmlFor="menu-price"
                      className="block text-xs font-semibold text-[#1A2E26]"
                    >
                      Harga Jual Final (Rp) *
                    </label>
                    <input
                      id="menu-price"
                      type="number"
                      min={1}
                      step={1}
                      disabled={!isPriceStepUnlocked}
                      value={sellingPrice}
                      onChange={(e) => setSellingPrice(e.target.value)}
                      placeholder={
                        isPriceStepUnlocked
                          ? 'Pilih saran di atas atau ketik harga jual'
                          : 'Terbuka otomatis setelah HPP diisi'
                      }
                      className="mt-1.5 h-10 w-full rounded-xl border border-[#E5E7EB] bg-white px-3 text-sm font-bold text-[#1A2E26] tabular-nums focus:border-[#109A58] focus:outline-none disabled:cursor-not-allowed disabled:bg-[#F4F6F5] disabled:text-[#9CA3AF]"
                    />
                  </div>

                  <div className="grid grid-cols-3 gap-2 sm:col-span-6">
                    <div className="rounded-xl bg-[#F4F6F5] px-2.5 py-2">
                      <p className="text-[10px] text-[#6B7280]">Modal HPP</p>
                      <p className="text-xs font-bold text-[#1A2E26] tabular-nums">
                        {formatRupiah(hppSummary.totalHpp)}
                      </p>
                    </div>
                    <div className="rounded-xl bg-[#F4F6F5] px-2.5 py-2">
                      <p className="text-[10px] text-[#6B7280]">Food Cost</p>
                      <p
                        className={`text-xs font-bold tabular-nums ${
                          parsedSellingPrice > 0 && hppSummary.foodCostPercent > 35
                            ? 'text-[#EF4444]'
                            : parsedSellingPrice > 0 && hppSummary.foodCostPercent > 30
                              ? 'text-[#D97706]'
                              : 'text-[#109A58]'
                        }`}
                      >
                        {parsedSellingPrice > 0 ? formatPercent(hppSummary.foodCostPercent) : '—'}
                      </p>
                    </div>
                    <div className="rounded-xl bg-[#E6F5EE]/70 px-2.5 py-2">
                      <p className="text-[10px] text-[#065F46]">Profit/Cup</p>
                      <p
                        className={`text-xs font-bold tabular-nums ${
                          parsedSellingPrice > 0 && hppSummary.grossProfit <= 0
                            ? 'text-[#EF4444]'
                            : 'text-[#109A58]'
                        }`}
                      >
                        {parsedSellingPrice > 0 ? formatRupiah(hppSummary.grossProfit) : '—'}
                      </p>
                    </div>
                  </div>
                </div>
              </section>
            )}
          </div>

          <div className="flex shrink-0 items-center justify-end gap-2.5 border-t border-[#E5E7EB] bg-[#FFFFFF] px-6 py-4">
            <button
              type="button"
              onClick={onClose}
              className="h-10 rounded-full border border-[#E5E7EB] px-5 text-xs font-semibold text-[#6B7280] hover:text-[#1A2E26]"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={submitting || uploadingImage || !isPriceStepUnlocked}
              className="h-10 rounded-full bg-[#109A58] px-6 text-xs font-semibold text-white hover:bg-[#0D8A4E] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitting ? 'Menyimpan...' : editingMenu ? 'Simpan Perubahan' : 'Simpan Menu'}
            </button>
          </div>
        </form>
      </div>
      </div>
    </ModalPortal>
  );
}
