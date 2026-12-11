import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronUp,
  Clock,
  Coffee,
  Cookie,
  CupSoda,
  FileClock,
  Layers,
  LayoutGrid,
  Minus,
  Moon,
  PackagePlus,
  Pencil,
  Play,
  Plus,
  ShoppingBag,
  Sun,
  Sunrise,
  Sunset,
  Ticket,
  Trash2,
  UserPlus,
  Utensils,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { ConfirmDialog } from '../components/common/ConfirmDialog';
import { ModuleRefreshButton } from '../components/common/ModuleRefreshButton';
import { ProductVisual } from '../components/common/ProductVisual';
import { EmployeeAllowanceModal } from '../components/pos/EmployeeAllowanceModal';
import { MemberModal } from '../components/pos/MemberModal';
import { PaymentModal } from '../components/pos/PaymentModal';
import { useAuth } from '../context/AuthContext';
import { useStore, type CreateOrderResult } from '../context/StoreContext';
import type {
  CartItem,
  Category,
  Customer,
  MenuItem,
  OrderRecord,
  OrderType,
  PaymentMethod,
  UserProfile,
  VoucherRecord,
} from '../types';
import { calculateBundleEconomics, formatBundleItemsSummary } from '../utils/bundleMenu';
import {
  createDefaultAllowanceQuota,
  evaluateEmployeePosCartAllowance,
} from '../utils/employeeAllowance';
import { formatRupiah } from '../utils/format';
import {
  buildCashierGreeting,
  formatCashierClock,
  type GreetingPeriod,
} from '../utils/greeting';
import { doesMenuMatchCategoryFilter } from '../utils/menuCategoryMatcher';
import {
  evaluateMenuStockAvailability,
  formatMissingIngredientsLabel,
} from '../utils/menuStockAvailability';
import { buildInventoryStockViewMap } from '../utils/inventoryPrep';
import { calculateCartSummary, type CartSummary } from '../utils/posCalculations';
import { generateNextOrderNumber } from '../utils/orderNumber';
import {
  evaluateVoucherOnCart,
  formatVoucherSchemeSummary,
  getVoucherAvailability,
  normalizeVoucherCode,
} from '../utils/vouchers';

interface POSPageProps {
  searchQuery: string;
}

const CATEGORY_ICONS: Record<Category['icon_name'], React.ComponentType<{ className?: string }>> = {
  grid: LayoutGrid,
  coffee: Coffee,
  'cup-soda': CupSoda,
  utensils: Utensils,
  cookie: Cookie,
};

const ORDER_TYPES: Array<{ id: OrderType; label: string }> = [
  { id: 'dine_in', label: 'Dine-in' },
  { id: 'takeaway', label: 'Takeaway' },
  { id: 'delivery', label: 'Delivery' },
];

const GREETING_ICONS: Record<GreetingPeriod, React.ComponentType<{ className?: string }>> = {
  morning: Sunrise,
  afternoon: Sun,
  evening: Sunset,
  night: Moon,
};

export function POSPage({ searchQuery }: POSPageProps) {
  const { user, authMode } = useAuth();
  const {
    categories,
    menus,
    inventory,
    inventoryPrepComponents,
    customers,
    orders,
    activeCashierShift,
    setShiftModalMode,
    vouchers,
    employees,
    employeeAllowances,
    employeeAllowanceQuotas,
    settings,
    membershipProgram,
    createOrder,
    deleteDraftOrder,
    addCustomer,
    submitRestockRequest,
    recordEmployeeAllowanceBatch,
  } = useStore();
  const liveSupabaseEnabled = authMode === 'supabase';

  const [now, setNow] = useState<Date>(() => new Date());
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [orderType, setOrderType] = useState<OrderType>('dine_in');
  const [tableNumber, setTableNumber] = useState<string>('Meja 01');
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [selectedAllowanceEmployee, setSelectedAllowanceEmployee] = useState<UserProfile | null>(
    null
  );
  const [orderNote, setOrderNote] = useState<string>('');
  const [activeDraftId, setActiveDraftId] = useState<string | null>(null);
  const [editingNoteMenuId, setEditingNoteMenuId] = useState<string | null>(null);

  useEffect(() => {
    const interval = window.setInterval(() => {
      setNow(new Date());
    }, 30_000);
    return () => window.clearInterval(interval);
  }, []);

  const cashierGreeting = useMemo(
    () =>
      buildCashierGreeting({
        fullName: user?.full_name,
        username: user?.username,
        role: user?.role,
        shift: user?.shift,
        shopName: settings.shopName,
        date: now,
      }),
    [user?.full_name, user?.username, user?.role, user?.shift, settings.shopName, now]
  );
  const cashierClockLabel = useMemo(() => formatCashierClock(now), [now]);
  const GreetingIcon = GREETING_ICONS[cashierGreeting.period];

  // Rush Hour voucher redemption state
  const [voucherInput, setVoucherInput] = useState<string>('');
  const [appliedVoucherId, setAppliedVoucherId] = useState<string | null>(null);
  const [voucherError, setVoucherError] = useState<string | null>(null);
  const [voucherPickerOpen, setVoucherPickerOpen] = useState<boolean>(false);

  // Modals & UI feedback
  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [memberModalOpen, setMemberModalOpen] = useState(false);
  const [allowanceModalOpen, setAllowanceModalOpen] = useState(false);
  const [draftsDrawerOpen, setDraftsDrawerOpen] = useState(false);
  const [mobileCartOpen, setMobileCartOpen] = useState(false);
  const [confirmClearCartOpen, setConfirmClearCartOpen] = useState(false);
  const [deletingDraftOrder, setDeletingDraftOrder] = useState<OrderRecord | null>(null);
  const [feedbackBanner, setFeedbackBanner] = useState<string | null>(null);

  const filteredMenus = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return menus.filter((menu) => {
      if (!menu.is_available) return false;
      const matchesCategory = doesMenuMatchCategoryFilter(menu, selectedCategory, categories);
      const matchesSearch =
        !q ||
        menu.name.toLowerCase().includes(q) ||
        menu.description.toLowerCase().includes(q);
      return matchesCategory && matchesSearch;
    });
  }, [menus, selectedCategory, categories, searchQuery]);

  // Keep open non-draft cart items aligned with the latest menu prices pushed by Owner
  useEffect(() => {
    if (activeDraftId) return;
    setCart((prev) => {
      if (prev.length === 0) return prev;
      const menuById = new Map(menus.map((m) => [m.id, m]));
      let changed = false;
      const next = prev.map((item) => {
        const latest = menuById.get(item.menu.id);
        if (!latest) return item;
        if (
          latest.selling_price !== item.menu.selling_price ||
          latest.name !== item.menu.name ||
          latest.image_url !== item.menu.image_url
        ) {
          changed = true;
          return { ...item, menu: latest };
        }
        return item;
      });
      return changed ? next : prev;
    });
  }, [menus, activeDraftId]);

  const savedDrafts = useMemo(
    () => orders.filter((order) => order.status === 'draft'),
    [orders]
  );

  const activeVouchersNow = useMemo(() => {
    const now = new Date();
    return vouchers.filter((voucher) => getVoucherAvailability(voucher, now).active);
  }, [vouchers]);

  const appliedVoucher = useMemo(
    () => (appliedVoucherId ? vouchers.find((v) => v.id === appliedVoucherId) ?? null : null),
    [appliedVoucherId, vouchers]
  );

  const appliedVoucherEval = useMemo(() => {
    if (!appliedVoucher) return null;
    return evaluateVoucherOnCart(appliedVoucher, cart, new Date(), menus);
  }, [appliedVoucher, cart, menus]);

  const summary = useMemo(
    () =>
      calculateCartSummary(cart, selectedCustomer?.tier ?? null, {
        taxEnabled: settings.taxEnabled,
        taxPercent: settings.taxPercent,
        tierRules: membershipProgram.tiers,
        pointEarningStepRupiah: membershipProgram.limits.point_earning_step_rupiah,
        voucherDiscountAmount: appliedVoucherEval?.valid ? appliedVoucherEval.discountAmount : 0,
        voucherCode: appliedVoucherEval?.valid ? appliedVoucher?.code ?? null : null,
        voucherStackableWithMember: appliedVoucher?.stackable_with_member_discount ?? true,
      }),
    [
      cart,
      selectedCustomer,
      settings.taxEnabled,
      settings.taxPercent,
      membershipProgram.tiers,
      membershipProgram.limits.point_earning_step_rupiah,
      appliedVoucherEval,
      appliedVoucher,
    ]
  );

  const allowanceEval = useMemo(() => {
    if (!selectedAllowanceEmployee) return null;
    const quota =
      employeeAllowanceQuotas[selectedAllowanceEmployee.id] ??
      createDefaultAllowanceQuota(selectedAllowanceEmployee.id);
    return evaluateEmployeePosCartAllowance({
      cart,
      employeeId: selectedAllowanceEmployee.id,
      quota,
      logs: employeeAllowances,
      inventory,
      categories,
      taxEnabled: settings.taxEnabled,
      taxPercent: settings.taxPercent,
    });
  }, [
    selectedAllowanceEmployee,
    employeeAllowanceQuotas,
    cart,
    employeeAllowances,
    inventory,
    categories,
    settings.taxEnabled,
    settings.taxPercent,
  ]);

  const allowanceSplitByMenuId = useMemo(() => {
    if (!allowanceEval) return null;
    return new Map(allowanceEval.items.map((item) => [item.menuId, item]));
  }, [allowanceEval]);

  const effectiveGrandTotal = allowanceEval ? allowanceEval.billableTotalAmount : summary.totalAmount;

  const paymentSummary: CartSummary = useMemo(() => {
    if (!allowanceEval) return summary;
    return {
      itemCount: allowanceEval.billableItemsCount,
      subtotal: allowanceEval.billableSubtotal,
      discountRate: 0,
      memberDiscountAmount: 0,
      voucherDiscountAmount: 0,
      voucherCode: null,
      discountAmount: 0,
      taxableAmount: allowanceEval.billableSubtotal,
      taxEnabled: settings.taxEnabled,
      taxPercent: settings.taxPercent,
      taxAmount: allowanceEval.billableTaxAmount,
      totalAmount: allowanceEval.billableTotalAmount,
      pointsEarned: 0,
    };
  }, [allowanceEval, summary, settings.taxEnabled, settings.taxPercent]);

  const nextOrderNumber = useMemo(
    () => generateNextOrderNumber(orders.map((order) => order.order_number)),
    [orders]
  );

  const inventoryStockViews = useMemo(
    () => buildInventoryStockViewMap(inventory, inventoryPrepComponents),
    [inventory, inventoryPrepComponents]
  );

  const menuAvailabilityMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof evaluateMenuStockAvailability>>();
    for (const menu of menus) {
      map.set(menu.id, evaluateMenuStockAvailability(menu, inventory, cart, inventoryStockViews));
    }
    return map;
  }, [menus, inventory, cart, inventoryStockViews]);

  const outOfStockMenuCount = useMemo(
    () => filteredMenus.filter((m) => menuAvailabilityMap.get(m.id)?.isOutOfStock).length,
    [filteredMenus, menuAvailabilityMap]
  );

  const handleAddToCart = (menu: MenuItem) => {
    if (!activeCashierShift) {
      setShiftModalMode('start');
      setFeedbackBanner('Mulai shift kasir terlebih dahulu sebelum mencatat penjualan.');
      window.setTimeout(() => setFeedbackBanner(null), 4500);
      return;
    }
    const availability = evaluateMenuStockAvailability(menu, inventory, cart, inventoryStockViews);
    if (availability.isOutOfStock) {
      setFeedbackBanner(
        `"${menu.name}" tidak dapat dipesan karena ${formatMissingIngredientsLabel(availability.missingIngredients).toLowerCase()}.`
      );
      window.setTimeout(() => setFeedbackBanner(null), 4500);
      return;
    }
    if (!availability.canAddOneMore) {
      setFeedbackBanner(
        `Jumlah "${menu.name}" sudah mencapai batas maksimum stok bahan baku yang tersedia.`
      );
      window.setTimeout(() => setFeedbackBanner(null), 4000);
      return;
    }
    setCart((prev) => {
      const existing = prev.find((item) => item.menu.id === menu.id);
      if (existing) {
        return prev.map((item) =>
          item.menu.id === menu.id ? { ...item, quantity: item.quantity + 1 } : item
        );
      }
      return [...prev, { menu, quantity: 1 }];
    });
  };

  const handleQuickRequestRestock = (menu: MenuItem) => {
    if (!user) return;
    const availability = menuAvailabilityMap.get(menu.id);
    const firstMissing = availability?.missingIngredients[0];
    if (!firstMissing) return;
    const invItem = inventory.find((i) => i.id === firstMissing.inventory_item_id);
    const suggestedQty = Math.max(
      invItem ? invItem.min_stock_threshold * 2 : 10,
      firstMissing.needed_per_serving * 10
    );
    submitRestockRequest({
      inventory_item_id: firstMissing.inventory_item_id,
      requested_quantity: Math.round(suggestedQty),
      urgency: 'urgent',
      notes: `Bahan habis di Kasir POS (memblokir menu ${menu.name}).`,
      requested_by_id: user.id,
      requested_by_name: user.full_name,
      requested_by_role: user.role,
    });
    setFeedbackBanner(
      `Notifikasi permintaan restock "${firstMissing.name}" berhasil dikirim ke Owner & Manager.`
    );
    window.setTimeout(() => setFeedbackBanner(null), 5000);
  };

  const handleUpdateQty = (menuId: string, delta: number) => {
    if (delta > 0) {
      const targetMenu = menus.find((m) => m.id === menuId);
      if (targetMenu) {
        const availability = evaluateMenuStockAvailability(targetMenu, inventory, cart, inventoryStockViews);
        if (!availability.canAddOneMore) {
          setFeedbackBanner(
            `Stok bahan untuk "${targetMenu.name}" tidak mencukupi untuk menambah porsi lagi.`
          );
          window.setTimeout(() => setFeedbackBanner(null), 4000);
          return;
        }
      }
    }
    setCart((prev) =>
      prev
        .map((item) =>
          item.menu.id === menuId ? { ...item, quantity: item.quantity + delta } : item
        )
        .filter((item) => item.quantity > 0)
    );
  };

  const handleUpdateItemNote = (menuId: string, note: string) => {
    setCart((prev) =>
      prev.map((item) => (item.menu.id === menuId ? { ...item, note } : item))
    );
  };

  const handleRemoveItem = (menuId: string) => {
    setCart((prev) => prev.filter((item) => item.menu.id !== menuId));
  };

  const resetCart = () => {
    setCart([]);
    setSelectedCustomer(null);
    setSelectedAllowanceEmployee(null);
    setOrderNote('');
    setActiveDraftId(null);
    setEditingNoteMenuId(null);
    setVoucherInput('');
    setAppliedVoucherId(null);
    setVoucherError(null);
    setVoucherPickerOpen(false);
    setMobileCartOpen(false);
  };

  const applyVoucherRecord = (voucher: VoucherRecord) => {
    const evaluation = evaluateVoucherOnCart(voucher, cart, new Date(), menus);
    if (!evaluation.valid) {
      setVoucherError(evaluation.error || 'Voucher belum memenuhi syarat pesanan saat ini.');
      return;
    }
    setAppliedVoucherId(voucher.id);
    setVoucherInput(voucher.code);
    setVoucherError(null);
    setVoucherPickerOpen(false);
  };

  const handleApplyVoucherCode = () => {
    const normalized = normalizeVoucherCode(voucherInput);
    if (!normalized) {
      setVoucherError('Masukkan kode voucher terlebih dahulu.');
      return;
    }
    const found = vouchers.find((v) => normalizeVoucherCode(v.code) === normalized);
    if (!found) {
      setVoucherError(`Kode voucher "${normalized}" tidak ditemukan.`);
      return;
    }
    applyVoucherRecord(found);
  };

  const handleRemoveVoucher = () => {
    setAppliedVoucherId(null);
    setVoucherInput('');
    setVoucherError(null);
  };

  const handleSaveDraft = async () => {
    if (!user || cart.length === 0) return;
    if (!activeCashierShift) {
      setShiftModalMode('start');
      return;
    }
    const result = await createOrder({
      items: cart,
      orderType,
      tableNumber,
      customer: selectedCustomer,
      appliedVoucher: appliedVoucherEval?.valid ? appliedVoucher : null,
      paymentMethod: 'cash',
      notes: orderNote,
      status: 'draft',
      cashier: user,
      replacesDraftId: activeDraftId,
      enableSupabaseSync: liveSupabaseEnabled,
    });
    if (result.syncStatus.synced || result.syncStatus.queuedOffline) {
      resetCart();
      setFeedbackBanner(
        result.syncStatus.queuedOffline
          ? `Draft pesanan ${result.order.order_number} disimpan ke antrean offline dan akan disinkronkan saat koneksi kembali.`
          : `Draft pesanan ${result.order.order_number} berhasil disimpan.`
      );
      window.setTimeout(() => setFeedbackBanner(null), 4500);
    } else {
      setFeedbackBanner(
        result.syncStatus.error ||
          'Gagal menyimpan draft ke server. Keranjang tetap dipertahankan agar Anda dapat mencoba ulang.'
      );
      window.setTimeout(() => setFeedbackBanner(null), 6000);
    }
  };

  const handleLoadDraft = (draft: OrderRecord) => {
    const menuById = new Map(menus.map((m) => [m.id, m]));
    const restoredCart: CartItem[] = [];
    for (const line of draft.items) {
      const foundMenu = menuById.get(line.menu_id);
      if (foundMenu) {
        restoredCart.push({
          menu: foundMenu,
          quantity: line.quantity,
          note: line.notes,
        });
      }
    }
    setCart(restoredCart);
    setOrderType(draft.order_type);
    setTableNumber(draft.table_number);
    setOrderNote(draft.notes);
    setSelectedCustomer(
      draft.customer_id ? customers.find((c) => c.id === draft.customer_id) ?? null : null
    );
    if (draft.voucher_code) {
      const matchedVoucher = vouchers.find(
        (v) => normalizeVoucherCode(v.code) === normalizeVoucherCode(draft.voucher_code ?? '')
      );
      setAppliedVoucherId(matchedVoucher?.id ?? null);
      setVoucherInput(matchedVoucher?.code ?? '');
    } else {
      setAppliedVoucherId(null);
      setVoucherInput('');
    }
    setVoucherError(null);
    setActiveDraftId(draft.id);
    setDraftsDrawerOpen(false);
  };

  const handleClaimAllowanceOnly = async () => {
    if (!user || !selectedAllowanceEmployee || !allowanceEval) return;
    if (!activeCashierShift) {
      setShiftModalMode('start');
      return;
    }
    if (allowanceEval.coveredItems.length === 0) return;

    const empName = selectedAllowanceEmployee.full_name;
    const allowanceNotes = [
      `[Jatah Karyawan · ${empName}]`,
      orderNote.trim(),
    ]
      .filter(Boolean)
      .join(' · ');

    // Record in Orders (Pesanan) AND deduct BOM inventory once (atomic in Supabase when synced)
    const orderResult = await createOrder({
      items: cart,
      orderType,
      tableNumber,
      customer: null,
      customerNameOverride: `Jatah Karyawan · ${empName}`,
      allowanceDiscountAmount: allowanceEval.allowanceDiscountAmount,
      appliedVoucher: null,
      paymentMethod: 'cash',
      notes: allowanceNotes,
      status: 'completed',
      cashier: user,
      replacesDraftId: activeDraftId,
      enableSupabaseSync: liveSupabaseEnabled,
    });

    if (!orderResult.syncStatus.synced && !orderResult.syncStatus.queuedOffline) {
      setFeedbackBanner(
        orderResult.syncStatus.error ||
          'Gagal mencatat pesanan jatah karyawan ke server. Coba lagi.'
      );
      window.setTimeout(() => setFeedbackBanner(null), 5500);
      return;
    }

    // Log allowance consumption without double-deducting inventory (createOrder already deducted BOM stock)
    const res = recordEmployeeAllowanceBatch({
      employeeId: selectedAllowanceEmployee.id,
      items: allowanceEval.coveredItems.map((it) => ({
        menuId: it.menuId,
        quantity: it.quantity,
        note: it.note,
      })),
      orderNote,
      orderNumber: orderResult.order.order_number,
      skipInventoryDeduction: true,
      recordedByName: user.full_name,
    });

    resetCart();
    setFeedbackBanner(
      res.ok
        ? `Jatah karyawan ${empName} tercatat di Pesanan (${orderResult.order.order_number}) & stok bahan otomatis terpotong.`
        : `Pesanan jatah ${orderResult.order.order_number} berhasil dicatat.`
    );
    window.setTimeout(() => setFeedbackBanner(null), 5500);
  };

  const handleConfirmPayment = async (
    paymentMethod: PaymentMethod,
    options?: { forceOfflineQueue?: boolean }
  ): Promise<CreateOrderResult | null> => {
    if (!user || cart.length === 0) return null;

    // Employee Allowance mode with excess billable items (or exhausted quota)
    if (selectedAllowanceEmployee && allowanceEval) {
      const empName = selectedAllowanceEmployee.full_name;
      const coveredCount = allowanceEval.coveredItemsCount;

      const excessNote = [
        coveredCount > 0
          ? `[Jatah Karyawan · ${empName}] ${coveredCount} item ditanggung jatah, kelebihan ditagihkan`
          : `[Jatah Karyawan Habis · ${empName}] Seluruh item ditagihkan normal`,
        orderNote.trim(),
      ]
        .filter(Boolean)
        .join(' · ');

      // Record ALL cart items in Orders (with covered items applied as allowanceDiscountAmount)
      // so Pesanan & BOM inventory reflect the complete order in one atomic transaction
      const result = await createOrder({
        items: cart,
        orderType,
        tableNumber,
        customer: null,
        customerNameOverride: `Jatah Karyawan · ${empName}`,
        allowanceDiscountAmount: allowanceEval.allowanceDiscountAmount,
        appliedVoucher: null,
        paymentMethod,
        notes: excessNote,
        status: 'completed',
        cashier: user,
        replacesDraftId: activeDraftId,
        enableSupabaseSync: liveSupabaseEnabled,
        forceOfflineQueue: options?.forceOfflineQueue,
      });

      if (result.syncStatus.synced || result.syncStatus.queuedOffline) {
        if (allowanceEval.coveredItems.length > 0) {
          recordEmployeeAllowanceBatch({
            employeeId: selectedAllowanceEmployee.id,
            items: allowanceEval.coveredItems.map((it) => ({
              menuId: it.menuId,
              quantity: it.quantity,
              note: it.note,
            })),
            orderNote,
            orderNumber: result.order.order_number,
            skipInventoryDeduction: true,
            recordedByName: user.full_name,
          });
        }

        resetCart();
        setFeedbackBanner(
          coveredCount > 0
            ? `Jatah ${empName} (${coveredCount} item) & tagihan kelebihan tercatat di Pesanan ${result.order.order_number} (${formatRupiah(result.order.total_amount)}) lunas.`
            : `Tagihan karyawan ${empName} (${result.order.order_number} · ${formatRupiah(result.order.total_amount)}) selesai karena jatah sudah habis.`
        );
        window.setTimeout(() => setFeedbackBanner(null), 5500);
      }
      return result;
    }

    const result = await createOrder({
      items: cart,
      orderType,
      tableNumber,
      customer: selectedCustomer,
      appliedVoucher: appliedVoucherEval?.valid ? appliedVoucher : null,
      paymentMethod,
      notes: orderNote,
      status: 'completed',
      cashier: user,
      replacesDraftId: activeDraftId,
      enableSupabaseSync: liveSupabaseEnabled,
      forceOfflineQueue: options?.forceOfflineQueue,
    });

    if (result.syncStatus.synced || result.syncStatus.queuedOffline) {
      resetCart();
      setFeedbackBanner(
        result.syncStatus.queuedOffline
          ? `Transaksi ${result.order.order_number} tersimpan di antrean offline. Akan otomatis disinkronkan saat internet aktif.`
          : result.pointsEarned > 0
            ? `Transaksi ${result.order.order_number} selesai · +${result.pointsEarned} poin member & stok otomatis diperbarui.`
            : `Transaksi ${result.order.order_number} selesai · Stok bahan baku otomatis terpotong sesuai resep.`
      );
      window.setTimeout(() => setFeedbackBanner(null), 5000);
    }
    return result;
  };

  return (
    <div className="flex min-h-full flex-col md:h-full md:min-h-0 md:flex-row md:overflow-hidden">
      {/* Column 2: Center Menu Catalog */}
      <section
        aria-label="Katalog Menu POS"
        className="flex min-w-0 flex-col px-3.5 py-3.5 pb-28 md:flex-1 md:overflow-y-auto md:px-4 md:py-4 md:pb-5 lg:px-6 lg:py-5"
      >
        {feedbackBanner && (
          <div
            role="status"
            className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-[#109A58]/30 bg-[#E6F5EE] px-4 py-3 text-sm font-medium text-[#109A58]"
          >
            <span className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              {feedbackBanner}
            </span>
            <button
              type="button"
              onClick={() => setFeedbackBanner(null)}
              aria-label="Tutup pemberitahuan"
              className="text-[#109A58] hover:text-[#0D8A4E]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Personalized Cashier Greeting */}
        <header
          data-testid="pos-cashier-greeting"
          className="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-[#E5E7EB]/80 pb-3.5"
        >
          <div className="flex min-w-0 items-center gap-3">
            <div
              aria-hidden="true"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#E6F5EE] text-[#109A58]"
            >
              <GreetingIcon className="h-[18px] w-[18px]" />
            </div>
            <div className="min-w-0">
              <h1 className="truncate text-lg font-bold tracking-tight text-[#1A2E26] sm:text-xl">
                {cashierGreeting.greetingPrefix}{' '}
                <span data-testid="pos-cashier-greeting-name" className="text-[#109A58]">
                  {cashierGreeting.displayName}
                </span>
              </h1>
              <p className="mt-0.5 text-xs leading-relaxed text-[#6B7280] sm:truncate">
                {cashierGreeting.subtitle}
                {cashierGreeting.metaText ? ` · ${cashierGreeting.metaText}` : ''}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2.5">
            {cashierClockLabel && (
              <p className="hidden shrink-0 text-xs font-medium text-[#6B7280] tabular-nums sm:block">
                {cashierClockLabel}
              </p>
            )}
            <ModuleRefreshButton compact />
          </div>
        </header>

        {!activeCashierShift && (
          <div
            data-testid="shift-required-banner"
            className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#F59E0B]/40 bg-[#FFFBEB] px-4 py-3 text-xs text-[#92400E]"
          >
            <div className="flex items-center gap-2.5">
              <AlertTriangle className="h-4 w-4 shrink-0 text-[#D97706]" />
              <p className="font-semibold text-[#78350F]">Shift belum dimulai.</p>
            </div>
            <button
              type="button"
              onClick={() => setShiftModalMode('start')}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-[#109A58] px-3.5 text-xs font-semibold text-white hover:bg-[#0D8A4E]"
            >
              <Play className="h-3 w-3 fill-current" />
              <span>Mulai Shift</span>
            </button>
          </div>
        )}

        {/* Horizontal Category Strip */}
        <div className="mb-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-[#1A2E26]">Kategori Menu</h2>
            <div className="flex items-center gap-2 text-xs tabular-nums">
              <span className="text-[#6B7280]">{filteredMenus.length} menu tampil</span>
              {outOfStockMenuCount > 0 && (
                <span
                  data-testid="pos-outofstock-summary"
                  className="inline-flex items-center gap-1 rounded-full border border-[#EF4444]/30 bg-[#FEF2F2] px-2.5 py-0.5 text-[11px] font-semibold text-[#DC2626]"
                >
                  <AlertTriangle className="h-3 w-3" />
                  <span>{outOfStockMenuCount} bahan habis</span>
                </span>
              )}
            </div>
          </div>

          <div
            role="tablist"
            aria-label="Filter Kategori Menu"
            className="mt-3 flex gap-3 overflow-x-auto pb-1"
          >
            {categories.map((cat) => {
              const Icon = CATEGORY_ICONS[cat.icon_name] ?? LayoutGrid;
              const isActive = selectedCategory === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => setSelectedCategory(cat.id)}
                  className={`flex min-w-[96px] shrink-0 flex-col items-center justify-center gap-2 rounded-2xl border px-4 py-3.5 transition-[background-color,border-color,color,transform] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#109A58] ${
                    isActive
                      ? 'border-[#109A58] bg-[#E6F5EE] text-[#109A58]'
                      : 'border-[#E5E7EB] bg-[#FFFFFF] text-[#6B7280] hover:border-[#109A58]/40 hover:text-[#1A2E26]'
                  }`}
                >
                  <Icon className="h-5 w-5" />
                  <span className="text-xs font-semibold whitespace-nowrap">{cat.name}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Product Grid (3-4 columns on desktop) */}
        {filteredMenus.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] px-6 py-14 text-center">
            <Coffee className="h-10 w-10 text-[#6B7280]/50" />
            <p className="mt-3 text-sm font-semibold text-[#1A2E26]">Menu tidak ditemukan</p>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3.5 md:grid-cols-[repeat(auto-fill,minmax(168px,1fr))] lg:gap-4">
            {filteredMenus.map((menu) => {
              const inCartQty = cart.find((item) => item.menu.id === menu.id)?.quantity ?? 0;
              const availability =
                menuAvailabilityMap.get(menu.id) ??
                evaluateMenuStockAvailability(menu, inventory, cart, inventoryStockViews);
              const isBlocked = availability.isOutOfStock;
              const isCartFull = !isBlocked && !availability.canAddOneMore;
              const isBundleMenu = Boolean(menu.is_bundle && menu.bundle_items?.length);
              const bundleEcon = isBundleMenu
                ? calculateBundleEconomics(
                    menu.bundle_items ?? [],
                    menu.selling_price,
                    menus,
                    inventory
                  )
                : null;

              return (
                <article
                  key={menu.id}
                  data-testid={`pos-menu-card-${menu.id}`}
                  data-stock-status={isBlocked ? 'out-of-stock' : 'available'}
                  className={`flex flex-col items-center rounded-2xl border p-3.5 text-center shadow-xs transition-colors sm:p-4 ${
                    isBlocked
                      ? 'border-[#FCA5A5] bg-[#FEF2F2]/40'
                      : inCartQty > 0
                        ? 'border-[#109A58]/50 bg-[#FFFFFF] ring-1 ring-[#109A58]/15'
                        : 'border-[#E5E7EB] bg-[#FFFFFF] hover:border-[#109A58]/40'
                  }`}
                >
                  <div className="relative flex justify-center pt-1">
                    <div className={isBlocked ? 'opacity-50 grayscale' : ''}>
                      <ProductVisual
                        tone={menu.visual_tone}
                        name={menu.name}
                        imageUrl={menu.image_url}
                      />
                    </div>
                    {isBundleMenu && (
                      <span className="absolute -left-2 -top-1 inline-flex items-center gap-0.5 rounded-full bg-[#1A2E26] px-2 py-0.5 text-[9.5px] font-bold text-white shadow-xs">
                        <Layers className="h-2.5 w-2.5 text-[#34D399]" />
                        Bundling
                      </span>
                    )}
                    {isBlocked ? (
                      <span
                        data-testid={`pos-menu-oos-badge-${menu.id}`}
                        className="absolute -bottom-1.5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-[#DC2626] px-2.5 py-0.5 text-[10px] font-bold text-white shadow-xs"
                      >
                        Bahan Habis
                      </span>
                    ) : availability.isLowServings ? (
                      <span className="absolute -bottom-1.5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-[#D97706] px-2 py-0.5 text-[10px] font-bold text-white shadow-xs tabular-nums">
                        Sisa {availability.maxServingsFromStock} porsi
                      </span>
                    ) : null}
                    {inCartQty > 0 && (
                      <span
                        aria-label={`${inCartQty} di keranjang`}
                        className="absolute -right-1 -top-1 flex h-6 min-w-6 items-center justify-center rounded-full bg-[#109A58] px-1.5 text-xs font-bold text-white shadow-xs tabular-nums"
                      >
                        {inCartQty}
                      </span>
                    )}
                  </div>

                  <h2
                    className={`mt-3 line-clamp-2 min-h-[2.35rem] text-sm font-medium leading-snug ${
                      isBlocked ? 'text-[#6B7280]' : 'text-[#1A2E26]'
                    }`}
                  >
                    {menu.name}
                  </h2>

                  {isBundleMenu && menu.bundle_items && (
                    <p className="mt-0.5 line-clamp-2 text-[10.5px] leading-tight text-[#6B7280]">
                      {formatBundleItemsSummary(menu.bundle_items)}
                    </p>
                  )}

                  <div className="mt-1 flex flex-wrap items-baseline justify-center gap-1.5">
                    {bundleEcon && bundleEcon.savingsAmount > 0 && !isBlocked && (
                      <span className="text-[11px] font-normal text-[#9CA3AF] line-through tabular-nums">
                        {formatRupiah(bundleEcon.normalPrice)}
                      </span>
                    )}
                    <p
                      className={`text-sm font-bold tabular-nums ${
                        isBlocked ? 'text-[#9CA3AF] line-through' : 'text-[#1A2E26]'
                      }`}
                    >
                      {formatRupiah(menu.selling_price)}
                    </p>
                  </div>

                  {isBlocked && (
                    <p
                      data-testid={`pos-menu-oos-note-${menu.id}`}
                      className="mt-1.5 line-clamp-2 rounded-lg bg-[#FEF2F2] px-2 py-1 text-[10.5px] font-semibold leading-snug text-[#B91C1C]"
                    >
                      {formatMissingIngredientsLabel(availability.missingIngredients)}
                    </p>
                  )}

                  {isCartFull && (
                    <p className="mt-1.5 rounded-lg bg-[#FFFBEB] px-2 py-1 text-[10.5px] font-semibold text-[#B45309]">
                      Maks. stok bahan ({availability.maxServingsFromStock} porsi)
                    </p>
                  )}

                  <div className="mt-auto w-full pt-3 space-y-1.5">
                    {!isBlocked && inCartQty > 0 ? (
                      <div className="flex h-10 w-full items-center justify-between rounded-full border border-[#109A58] bg-[#E6F5EE] px-1.5">
                        <button
                          type="button"
                          onClick={() => handleUpdateQty(menu.id, -1)}
                          aria-label={`Kurangi ${menu.name} dari pesanan`}
                          className="flex h-7 w-7 items-center justify-center rounded-full bg-white text-[#1A2E26] shadow-xs hover:text-[#109A58]"
                        >
                          <Minus className="h-3.5 w-3.5" />
                        </button>
                        <span className="text-xs font-bold text-[#109A58] tabular-nums">
                          {inCartQty}
                        </span>
                        <button
                          type="button"
                          disabled={isCartFull}
                          onClick={() => handleAddToCart(menu)}
                          aria-label={`Tambah lagi ${menu.name} ke pesanan`}
                          className="flex h-7 w-7 items-center justify-center rounded-full bg-[#109A58] text-white shadow-xs hover:bg-[#0D8A4E] disabled:cursor-not-allowed disabled:bg-[#9CA3AF]"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={isBlocked || isCartFull}
                        onClick={() => handleAddToCart(menu)}
                        aria-label={
                          isBlocked
                            ? `${menu.name} tidak bisa dipesan karena bahan baku habis`
                            : `Tambah ${menu.name} ke pesanan`
                        }
                        className={`flex h-10 w-full items-center justify-center gap-1.5 rounded-full px-4 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#109A58] ${
                          isBlocked
                            ? 'cursor-not-allowed bg-[#E5E7EB] text-[#6B7280]'
                            : isCartFull
                              ? 'cursor-not-allowed bg-[#FEF3C7] text-[#92400E]'
                              : 'bg-[#109A58] text-white hover:bg-[#0D8A4E]'
                        }`}
                      >
                        {isBlocked ? (
                          <span className="whitespace-nowrap">Tidak Bisa Dipesan</span>
                        ) : isCartFull ? (
                          <span className="whitespace-nowrap">Stok Maksimal</span>
                        ) : (
                          <>
                            <Plus className="h-3.5 w-3.5" />
                            <span className="whitespace-nowrap">Tambah</span>
                          </>
                        )}
                      </button>
                    )}

                    {isBlocked && (
                      <button
                        type="button"
                        data-testid={`pos-request-restock-${menu.id}`}
                        onClick={() => handleQuickRequestRestock(menu)}
                        className="flex h-8 w-full items-center justify-center gap-1 rounded-full border border-[#F59E0B]/40 bg-[#FFFBEB] px-3 text-[11px] font-semibold text-[#B45309] transition-colors hover:bg-[#FEF3C7]"
                      >
                        <PackagePlus className="h-3 w-3 shrink-0" />
                        <span className="whitespace-nowrap">Ajukan Restock</span>
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Mobile Backdrop when Cart Sheet is open */}
      {mobileCartOpen && (
        <div
          className="fixed inset-0 z-40 bg-[#1A2E26]/45 backdrop-blur-[1px] md:hidden"
          onClick={() => setMobileCartOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Column 3: Right Order Panel (Slide-up Drawer on mobile <md, Side-by-side on md+) */}
      <aside
        aria-label="Pesanan Saat Ini"
        data-testid="pos-cart-panel"
        className={`${
          mobileCartOpen
            ? 'fixed inset-x-0 bottom-0 z-50 flex max-h-[92dvh] overflow-hidden rounded-t-3xl shadow-2xl'
            : 'hidden'
        } w-full shrink-0 flex-col border-t border-[#E5E7EB] bg-[#FFFFFF] md:static md:z-auto md:flex md:h-full md:max-h-none md:w-[300px] md:overflow-visible md:rounded-none md:border-l md:border-t-0 md:shadow-none lg:w-[330px] xl:w-[360px]`}
      >
        {/* Mobile Drawer Drag Handle & Close Bar (Always Pinned Top) */}
        <div className="flex shrink-0 items-center justify-between border-b border-[#E5E7EB] px-4 py-2.5 md:hidden">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-[#109A58] px-1.5 text-xs font-bold text-white tabular-nums">
              {summary.itemCount}
            </span>
            <span className="text-xs font-semibold text-[#1A2E26]">Ringkasan Keranjang</span>
          </div>
          <button
            type="button"
            data-testid="pos-mobile-cart-close"
            onClick={() => setMobileCartOpen(false)}
            aria-label="Tutup panel pesanan"
            className="inline-flex items-center gap-1 rounded-full border border-[#E5E7EB] bg-[#F4F6F5] px-3 py-1 text-xs font-semibold text-[#1A2E26]"
          >
            <X className="h-3.5 w-3.5" />
            <span>Tutup</span>
          </button>
        </div>

        {/* Scrollable Middle Area on Mobile (<md); Flex Column Container on Desktop (md+) */}
        <div
          data-testid="pos-cart-scroll-area"
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain [-webkit-overflow-scrolling:touch] md:flex md:flex-col md:overflow-hidden"
        >
          {/* Order Header */}
          <div className="shrink-0 border-b border-[#E5E7EB] px-4 py-3 xl:px-5 xl:py-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-[#1A2E26]">Pesanan Saat Ini</h2>
                <p className="mt-0.5 font-mono text-xs text-[#6B7280] tabular-nums">
                  {nextOrderNumber}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                {cart.length > 0 && (
                  <button
                    type="button"
                    data-testid="pos-clear-cart-button"
                    onClick={() => setConfirmClearCartOpen(true)}
                    aria-label="Batalkan dan kosongkan keranjang"
                    title="Batalkan / Kosongkan keranjang"
                    className="flex h-8 w-8 items-center justify-center rounded-full border border-[#FCA5A5] bg-[#FEF2F2] text-[#DC2626] transition-colors hover:bg-[#FEE2E2]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
                {savedDrafts.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setDraftsDrawerOpen((prev) => !prev)}
                    aria-label={`Lihat ${savedDrafts.length} draft tersimpan`}
                    className="flex items-center gap-1 rounded-full border border-[#E5E7EB] bg-[#F4F6F5] px-2.5 py-1.5 text-xs font-semibold text-[#1A2E26] hover:border-[#109A58] hover:text-[#109A58] whitespace-nowrap"
                  >
                    <FileClock className="h-3.5 w-3.5" />
                    <span className="tabular-nums">Draft ({savedDrafts.length})</span>
                  </button>
                )}
                <button
                  type="button"
                  data-testid="pos-employee-allowance-btn"
                  onClick={() => setAllowanceModalOpen(true)}
                  className={`flex items-center gap-1 rounded-full border px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                    selectedAllowanceEmployee
                      ? 'border-[#109A58] bg-[#E6F5EE] text-[#109A58]'
                      : 'border-[#E5E7EB] bg-[#F4F6F5] text-[#1A2E26] hover:border-[#109A58] hover:text-[#109A58]'
                  }`}
                >
                  <UtensilsCrossed className="h-3.5 w-3.5" />
                  <span>
                    {selectedAllowanceEmployee
                      ? `Jatah: ${selectedAllowanceEmployee.full_name.split(' ')[0]}`
                      : 'Jatah Karyawan'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setMemberModalOpen(true)}
                  className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                    selectedCustomer
                      ? 'border-[#109A58] bg-[#E6F5EE] text-[#109A58]'
                      : 'border-[#E5E7EB] bg-[#F4F6F5] text-[#1A2E26] hover:border-[#109A58] hover:text-[#109A58]'
                  }`}
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  <span>
                    {selectedCustomer ? selectedCustomer.name.split(' ')[0] : 'Member'}
                  </span>
                </button>
              </div>
            </div>

            {/* Saved Drafts Quick Picker */}
            {draftsDrawerOpen && savedDrafts.length > 0 && (
              <div className="mt-3 rounded-xl border border-[#E5E7EB] bg-[#F4F6F5] p-2.5">
                <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold text-[#6B7280]">
                  <span>Pilih Draft untuk Dilanjutkan</span>
                  <button
                    type="button"
                    onClick={() => setDraftsDrawerOpen(false)}
                    className="text-[#6B7280] hover:text-[#1A2E26]"
                  >
                    Tutup
                  </button>
                </div>
                <div className="space-y-1.5">
                  {savedDrafts.map((draft) => (
                    <div
                      key={draft.id}
                      className="flex items-center gap-1.5 rounded-lg bg-[#FFFFFF] px-2.5 py-2 hover:bg-[#E6F5EE]/50"
                    >
                      <button
                        type="button"
                        onClick={() => handleLoadDraft(draft)}
                        className="flex min-w-0 flex-1 items-center justify-between text-left text-xs"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-mono font-semibold text-[#1A2E26]">
                            {draft.order_number}
                          </p>
                          <p className="text-[11px] text-[#6B7280]">
                            {draft.table_number} · {draft.items.length} menu
                          </p>
                        </div>
                        <span className="ml-2 shrink-0 font-bold text-[#109A58] tabular-nums">
                          {formatRupiah(draft.total_amount)}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeletingDraftOrder(draft)}
                        aria-label={`Hapus draft ${draft.order_number}`}
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#FEF2F2] hover:text-[#EF4444]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {selectedCustomer && (
              <div className="mt-2.5 flex items-center justify-between rounded-xl bg-[#E6F5EE] px-3 py-2 text-xs text-[#109A58]">
                <span>
                  Member {selectedCustomer.tier} · {selectedCustomer.points} poin
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedCustomer(null)}
                  aria-label="Hapus pilihan member"
                  className="font-semibold underline hover:text-[#0D8A4E]"
                >
                  Lepas
                </button>
              </div>
            )}

            {selectedAllowanceEmployee && allowanceEval && (
              <div
                data-testid="pos-allowance-banner"
                className={`mt-2.5 rounded-xl border px-3 py-2.5 text-xs ${
                  allowanceEval.hasExcessBill
                    ? 'border-[#F59E0B]/45 bg-[#FFFBEB] text-[#92400E]'
                    : 'border-[#109A58]/35 bg-[#E6F5EE] text-[#065F46]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold truncate">
                    Jatah Karyawan · {selectedAllowanceEmployee.full_name}
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedAllowanceEmployee(null)}
                    aria-label="Keluar dari mode jatah karyawan"
                    className="shrink-0 font-semibold underline hover:opacity-80"
                  >
                    Lepas
                  </button>
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] tabular-nums">
                  <span className="rounded-full bg-white/80 px-2 py-0.5 font-semibold text-[#1A2E26]">
                    Sisa Minuman: {allowanceEval.remainingDrinkBefore}/{allowanceEval.dailyDrinkQuota}
                  </span>
                  <span className="rounded-full bg-white/80 px-2 py-0.5 font-semibold text-[#1A2E26]">
                    Sisa Makanan: {allowanceEval.remainingFoodBefore}/{allowanceEval.dailyFoodQuota}
                  </span>
                </div>
                {allowanceEval.exhaustedNotice && (
                  <p
                    data-testid="pos-allowance-exhausted-notice"
                    className="mt-1.5 flex items-start gap-1.5 text-[11px] font-semibold leading-snug text-[#B45309]"
                  >
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{allowanceEval.exhaustedNotice}</span>
                  </p>
                )}
              </div>
            )}

            {/* Order Type Switcher */}
            <div
              role="group"
              aria-label="Tipe Pesanan"
              className="mt-3 grid grid-cols-3 gap-1 rounded-xl bg-[#F4F6F5] p-1"
            >
              {ORDER_TYPES.map((type) => {
                const active = orderType === type.id;
                return (
                  <button
                    key={type.id}
                    type="button"
                    onClick={() => setOrderType(type.id)}
                    className={`rounded-lg py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                      active
                        ? 'border border-[#109A58]/40 bg-[#FFFFFF] text-[#109A58]'
                        : 'text-[#6B7280] hover:text-[#1A2E26]'
                    }`}
                  >
                    {type.label}
                  </button>
                );
              })}
            </div>

            {orderType === 'dine_in' && (
              <div className="mt-2.5 flex items-center gap-2">
                <label htmlFor="table-number" className="shrink-0 text-xs font-medium text-[#6B7280]">
                  Meja:
                </label>
                <input
                  id="table-number"
                  type="text"
                  value={tableNumber}
                  onChange={(e) => setTableNumber(e.target.value)}
                  className="h-9 flex-1 rounded-lg border border-[#E5E7EB] bg-[#F4F6F5] px-2.5 text-xs font-medium text-[#1A2E26] focus:border-[#109A58] focus:bg-white focus:outline-none md:h-8"
                />
              </div>
            )}
          </div>

          {/* Cart Items List (Flows naturally inside mobile scroll area; independently scrollable on md+) */}
          <div className="px-4 py-2.5 md:min-h-[140px] md:flex-1 md:overflow-y-auto xl:px-5">
            {cart.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center py-8 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[#F4F6F5] text-[#6B7280]">
                  <ShoppingBag className="h-5 w-5" />
                </div>
                <p className="mt-3 text-sm font-medium text-[#1A2E26]">Keranjang masih kosong</p>
              </div>
            ) : (
              <ul className="divide-y divide-[#E5E7EB]">
                {cart.map((item, idx) => (
                  <li key={item.menu.id} className="py-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-[#1A2E26]">
                          <span className="mr-1.5 text-xs text-[#6B7280] tabular-nums">
                            {idx + 1}.
                          </span>
                          {item.menu.name}
                        </p>
                        <div className="mt-0.5 flex items-center gap-2 text-xs text-[#6B7280]">
                          <span className="tabular-nums">
                            {formatRupiah(item.menu.selling_price)} / item
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setEditingNoteMenuId((prev) =>
                                prev === item.menu.id ? null : item.menu.id
                              )
                            }
                            className="text-[11px] font-medium text-[#109A58] hover:underline"
                          >
                            {item.note ? 'Edit varian' : '+ Varian'}
                          </button>
                        </div>
                        {item.note && editingNoteMenuId !== item.menu.id && (
                          <p className="mt-1 text-[11px] text-[#6B7280]">Catatan: {item.note}</p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveItem(item.menu.id)}
                        aria-label={`Hapus ${item.menu.name} dari pesanan`}
                        className="rounded-lg p-1 text-[#6B7280] transition-colors hover:bg-[#FEF2F2] hover:text-[#EF4444]"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>

                    {editingNoteMenuId === item.menu.id && (
                      <div className="mt-2">
                        <input
                          type="text"
                          value={item.note ?? ''}
                          onChange={(e) => handleUpdateItemNote(item.menu.id, e.target.value)}
                          onBlur={() => setEditingNoteMenuId(null)}
                          placeholder="Misal: Less sugar, extra shot, oat milk..."
                          aria-label={`Catatan varian untuk ${item.menu.name}`}
                          className="h-9 w-full rounded-lg border border-[#109A58]/50 bg-[#F4F6F5] px-2.5 text-xs text-[#1A2E26] focus:bg-white focus:outline-none md:h-8"
                        />
                      </div>
                    )}

                    <div className="mt-2.5 flex items-center justify-between">
                      <div className="inline-flex items-center gap-2 rounded-full border border-[#E5E7EB] bg-[#F4F6F5] px-1.5 py-0.5">
                        <button
                          type="button"
                          onClick={() => handleUpdateQty(item.menu.id, -1)}
                          aria-label={`Kurangi jumlah ${item.menu.name}`}
                          className="flex h-7 w-7 items-center justify-center rounded-full bg-[#FFFFFF] text-[#1A2E26] hover:text-[#109A58] md:h-6 md:w-6"
                        >
                          <Minus className="h-3 w-3" />
                        </button>
                        <span className="min-w-5 text-center text-xs font-semibold text-[#1A2E26] tabular-nums">
                          {item.quantity}
                        </span>
                        <button
                          type="button"
                          disabled={!menuAvailabilityMap.get(item.menu.id)?.canAddOneMore}
                          onClick={() => handleUpdateQty(item.menu.id, 1)}
                          aria-label={`Tambah jumlah ${item.menu.name}`}
                          className="flex h-7 w-7 items-center justify-center rounded-full bg-[#109A58] text-white hover:bg-[#0D8A4E] disabled:cursor-not-allowed disabled:bg-[#D1D5DB] md:h-6 md:w-6"
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                      </div>

                      <div className="text-right">
                        {(() => {
                          const split = allowanceSplitByMenuId?.get(item.menu.id);
                          if (!split) {
                            return (
                              <span className="text-sm font-semibold text-[#1A2E26] tabular-nums">
                                {formatRupiah(item.menu.selling_price * item.quantity)}
                              </span>
                            );
                          }
                          const normalLine = item.menu.selling_price * item.quantity;
                          return (
                            <div className="flex flex-col items-end gap-0.5">
                              {split.billableQty === 0 ? (
                                <span className="rounded-full bg-[#E6F5EE] px-2 py-0.5 text-[10px] font-bold text-[#109A58]">
                                  Gratis Jatah ({split.coveredQty}x)
                                </span>
                              ) : split.coveredQty > 0 ? (
                                <span className="rounded-full bg-[#FFFBEB] px-2 py-0.5 text-[10px] font-bold text-[#B45309]">
                                  {split.coveredQty}x Gratis · {split.billableQty}x Tagihan
                                </span>
                              ) : (
                                <span className="rounded-full bg-[#FEF2F2] px-2 py-0.5 text-[10px] font-bold text-[#DC2626]">
                                  Jatah Habis · Tagihan
                                </span>
                              )}
                              <div className="flex items-center gap-1.5 tabular-nums">
                                {split.coveredQty > 0 && (
                                  <span className="text-[11px] text-[#9CA3AF] line-through">
                                    {formatRupiah(normalLine)}
                                  </span>
                                )}
                                <span
                                  className={`text-sm font-bold ${
                                    split.billableSubtotal === 0
                                      ? 'text-[#109A58]'
                                      : 'text-[#1A2E26]'
                                  }`}
                                >
                                  {formatRupiah(split.billableSubtotal)}
                                </span>
                              </div>
                            </div>
                          );
                        })()}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Order Note + Voucher Rush Hour + Subtotal/Discount/Tax Breakdown */}
          <div className="shrink-0 border-t border-[#E5E7EB] px-4 py-3 xl:px-5">
            <div className="relative mb-2.5">
              <Pencil
                className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6B7280]"
                aria-hidden="true"
              />
              <input
                type="text"
                value={orderNote}
                onChange={(e) => setOrderNote(e.target.value)}
                placeholder="Tambah catatan..."
                aria-label="Catatan pesanan"
                className="h-9 w-full rounded-xl border border-[#E5E7EB] bg-[#F4F6F5] pl-8 pr-3 text-xs text-[#1A2E26] placeholder:text-[#6B7280] focus:border-[#109A58] focus:bg-[#FFFFFF] focus:outline-none"
              />
            </div>

            {/* Rush Hour Voucher Control (hidden during Employee Allowance mode) */}
            {!selectedAllowanceEmployee && (
              <div className="mb-3">
                {appliedVoucher ? (
                  <div
                    className={`rounded-xl border px-3 py-2 text-xs ${
                      appliedVoucherEval?.valid
                        ? 'border-[#109A58]/35 bg-[#E6F5EE] text-[#1A2E26]'
                        : 'border-[#F59E0B]/40 bg-[#FFFBEB] text-[#92400E]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <Ticket className="h-3.5 w-3.5 shrink-0 text-[#109A58]" />
                          <span className="truncate font-mono font-bold text-[#1A2E26]">
                            {appliedVoucher.code}
                          </span>
                        </div>
                        <p className="mt-0.5 text-[11px] leading-snug text-[#6B7280]">
                          {appliedVoucherEval?.valid
                            ? appliedVoucherEval.summaryLabel
                            : appliedVoucherEval?.error || 'Belum memenuhi syarat promo'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={handleRemoveVoucher}
                        aria-label="Lepas kode voucher"
                        className="shrink-0 text-[11px] font-semibold text-[#EF4444] hover:underline"
                      >
                        Lepas
                      </button>
                    </div>
                    {appliedVoucherEval?.valid &&
                      selectedCustomer &&
                      !appliedVoucher.stackable_with_member_discount && (
                        <p className="mt-1 text-[10px] text-[#6B7280]">
                          Voucher ini tidak digabung dengan diskon member.
                        </p>
                      )}
                  </div>
                ) : (
                  <div>
                    <div className="flex items-center gap-1.5">
                      <div className="relative flex-1">
                        <Ticket
                          className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6B7280]"
                          aria-hidden="true"
                        />
                        <input
                          type="text"
                          value={voucherInput}
                          onChange={(e) => {
                            setVoucherInput(e.target.value.toUpperCase());
                            if (voucherError) setVoucherError(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleApplyVoucherCode();
                            }
                          }}
                          placeholder="Kode voucher / Rush Hour"
                          aria-label="Kode voucher promo"
                          className="h-9 w-full rounded-xl border border-[#E5E7EB] bg-[#F4F6F5] pl-8 pr-2.5 font-mono text-xs text-[#1A2E26] uppercase placeholder:font-sans placeholder:normal-case placeholder:text-[#6B7280] focus:border-[#109A58] focus:bg-[#FFFFFF] focus:outline-none"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={handleApplyVoucherCode}
                        className="h-9 shrink-0 rounded-xl border border-[#109A58] bg-[#E6F5EE] px-3 text-xs font-semibold text-[#109A58] transition-colors hover:bg-[#109A58] hover:text-white"
                      >
                        Pakai
                      </button>
                    </div>

                    {activeVouchersNow.length > 0 && (
                      <div className="mt-1.5 flex items-center justify-between">
                        <button
                          type="button"
                          onClick={() => setVoucherPickerOpen((prev) => !prev)}
                          aria-expanded={voucherPickerOpen}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#109A58] hover:underline"
                        >
                          <Clock className="h-3 w-3" />
                          <span>
                            {voucherPickerOpen
                              ? 'Sembunyikan promo aktif'
                              : `Promo Rush Hour aktif (${activeVouchersNow.length})`}
                          </span>
                        </button>
                      </div>
                    )}

                    {voucherPickerOpen && activeVouchersNow.length > 0 && (
                      <div className="mt-2 max-h-36 space-y-1.5 overflow-y-auto rounded-xl border border-[#E5E7EB] bg-[#F4F6F5] p-2">
                        {activeVouchersNow.map((voucher) => (
                          <button
                            key={voucher.id}
                            type="button"
                            onClick={() => applyVoucherRecord(voucher)}
                            className="flex w-full items-center justify-between gap-2 rounded-lg border border-transparent bg-[#FFFFFF] px-2.5 py-2 text-left transition-colors hover:border-[#109A58]/40 hover:bg-[#E6F5EE]/40"
                          >
                            <div className="min-w-0">
                              <p className="truncate font-mono text-[11px] font-bold text-[#1A2E26]">
                                {voucher.code}
                              </p>
                              <p className="truncate text-[10px] text-[#6B7280]">
                                {formatVoucherSchemeSummary(voucher)} · {voucher.start_time}–
                                {voucher.end_time}
                              </p>
                            </div>
                            <span className="shrink-0 text-[11px] font-semibold text-[#109A58]">
                              Pakai
                            </span>
                          </button>
                        ))}
                      </div>
                    )}

                    {voucherError && (
                      <p role="alert" className="mt-1.5 text-[11px] font-medium text-[#EF4444]">
                        {voucherError}
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="space-y-1.5 text-sm">
              <div className="flex items-center justify-between text-[#6B7280]">
                <span>Subtotal ({summary.itemCount} item)</span>
                <span className="font-medium text-[#1A2E26] tabular-nums">
                  {formatRupiah(summary.subtotal)}
                </span>
              </div>

              {allowanceEval && allowanceEval.allowanceDiscountAmount > 0 && (
                <div
                  data-testid="pos-allowance-discount"
                  className="flex items-center justify-between text-[#109A58]"
                >
                  <span>Jatah Karyawan ({allowanceEval.coveredItemsCount} item)</span>
                  <span className="font-semibold tabular-nums">
                    -{formatRupiah(allowanceEval.allowanceDiscountAmount)}
                  </span>
                </div>
              )}

              {!allowanceEval && summary.memberDiscountAmount > 0 && (
                <div className="flex items-center justify-between text-[#EF4444]">
                  <span>Diskon Member ({Math.round(summary.discountRate * 100)}%)</span>
                  <span className="font-semibold tabular-nums">
                    -{formatRupiah(summary.memberDiscountAmount)}
                  </span>
                </div>
              )}

              {!allowanceEval && summary.voucherDiscountAmount > 0 && (
                <div
                  data-testid="pos-voucher-discount"
                  className="flex items-center justify-between text-[#109A58]"
                >
                  <span className="truncate pr-2">
                    Voucher {summary.voucherCode || 'Promo'}
                  </span>
                  <span className="shrink-0 font-semibold tabular-nums">
                    -{formatRupiah(summary.voucherDiscountAmount)}
                  </span>
                </div>
              )}

              {settings.taxEnabled && (!allowanceEval || allowanceEval.billableSubtotal > 0) && (
                <div className="flex items-center justify-between text-[#6B7280]">
                  <span>
                    {settings.taxLabel || 'Pajak'} ({settings.taxPercent}%)
                  </span>
                  <span
                    data-testid="pos-tax-amount"
                    className="font-medium text-[#1A2E26] tabular-nums"
                  >
                    {formatRupiah(allowanceEval ? allowanceEval.billableTaxAmount : summary.taxAmount)}
                  </span>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Always-Pinned Bottom Checkout Footer (Total Akhir + Simpan Draft + Proses Bayar / Klaim Jatah) */}
        <div
          data-testid="pos-cart-checkout-footer"
          className="shrink-0 border-t border-dashed border-[#E5E7EB] bg-[#FFFFFF] px-4 pt-3 pb-[max(0.875rem,env(safe-area-inset-bottom))] shadow-[0_-4px_16px_rgba(26,46,38,0.06)] md:shadow-none xl:px-5 xl:py-4"
        >
          <div className="mb-3 flex items-center justify-between">
            <span className="text-sm font-semibold text-[#1A2E26]">
              {allowanceEval
                ? allowanceEval.hasExcessBill
                  ? 'Total Tagihan Kelebihan'
                  : 'Total Akhir (Jatah)'
                : 'Total Akhir'}
            </span>
            <span
              data-testid="pos-grand-total"
              className={`text-xl font-bold tabular-nums ${
                allowanceEval && allowanceEval.isFullyCovered
                  ? 'text-[#109A58]'
                  : 'text-[#1A2E26]'
              }`}
            >
              {formatRupiah(effectiveGrandTotal)}
            </span>
          </div>

          {allowanceEval && allowanceEval.isFullyCovered ? (
            <button
              type="button"
              data-testid="pos-claim-allowance-btn"
              disabled={cart.length === 0}
              onClick={handleClaimAllowanceOnly}
              className="flex h-11 w-full items-center justify-center gap-2 rounded-full bg-[#109A58] text-sm font-semibold text-white transition-colors hover:bg-[#0D8A4E] disabled:cursor-not-allowed disabled:opacity-50 md:h-12"
            >
              <UtensilsCrossed className="h-4 w-4" />
              <span>Klaim Jatah Karyawan (Rp 0)</span>
            </button>
          ) : (
            <div className="grid grid-cols-2 gap-2 md:grid-cols-1 md:gap-2.5">
              {!allowanceEval && (
                <button
                  type="button"
                  disabled={cart.length === 0}
                  onClick={handleSaveDraft}
                  className="flex h-11 w-full items-center justify-center rounded-full bg-[#E6F5EE] text-sm font-semibold text-[#109A58] transition-colors hover:bg-[#D5EFE2] disabled:cursor-not-allowed disabled:opacity-50 md:h-10"
                >
                  Simpan Draft
                </button>
              )}
              <button
                type="button"
                data-testid="pos-checkout-btn"
                disabled={cart.length === 0}
                onClick={() => {
                  if (!activeCashierShift) {
                    setShiftModalMode('start');
                    return;
                  }
                  setPaymentModalOpen(true);
                }}
                className={`flex h-11 w-full items-center justify-center rounded-full bg-[#109A58] text-sm font-semibold text-white transition-colors hover:bg-[#0D8A4E] disabled:cursor-not-allowed disabled:opacity-50 md:h-12 ${
                  allowanceEval ? 'col-span-2 md:col-span-1' : ''
                }`}
              >
                {allowanceEval
                  ? cart.length === 0
                    ? 'Pilih Menu Jatah'
                    : `Bayar Tagihan (${formatRupiah(effectiveGrandTotal)})`
                  : 'Proses Bayar'}
              </button>
            </div>
          )}
        </div>
      </aside>

      {/* Sticky Mobile Bottom Cart Bar (< md only) */}
      {!mobileCartOpen && (cart.length > 0 || savedDrafts.length > 0) && (
        <div
          data-testid="pos-mobile-cart-bar"
          className="fixed inset-x-0 bottom-0 z-30 border-t border-[#E5E7EB] bg-white/95 px-3.5 py-2.5 shadow-[0_-4px_20px_rgba(26,46,38,0.08)] backdrop-blur-sm md:hidden"
        >
          <button
            type="button"
            onClick={() => setMobileCartOpen(true)}
            className="flex w-full items-center justify-between gap-3 rounded-2xl bg-[#109A58] px-4 py-3 text-left text-white shadow-sm active:scale-[0.99]"
          >
            <div className="flex items-center gap-2.5">
              <span className="flex h-7 min-w-7 items-center justify-center rounded-full bg-white/20 px-2 text-xs font-bold tabular-nums">
                {summary.itemCount}
              </span>
              <div>
                <p className="text-xs font-semibold leading-tight">
                  {cart.length > 0 ? 'Lihat Pesanan & Bayar' : `Lihat Draft (${savedDrafts.length})`}
                </p>
                <p className="text-[11px] text-white/85 tabular-nums">
                  {cart.length > 0
                    ? `${summary.itemCount} item · ${orderType === 'dine_in' ? tableNumber : orderType}`
                    : 'Tap untuk melanjutkan draft tersimpan'}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-sm font-bold tabular-nums">
                {formatRupiah(effectiveGrandTotal)}
              </span>
              <ChevronUp className="h-4 w-4 shrink-0" />
            </div>
          </button>
        </div>
      )}

      {/* Modular Modals */}
      <EmployeeAllowanceModal
        isOpen={allowanceModalOpen}
        employees={employees}
        currentUserId={user?.id ?? null}
        selectedEmployeeId={selectedAllowanceEmployee?.id ?? null}
        quotas={employeeAllowanceQuotas}
        logs={employeeAllowances}
        onClose={() => setAllowanceModalOpen(false)}
        onSelectEmployee={(emp) => {
          setSelectedAllowanceEmployee(emp);
          if (emp) {
            setSelectedCustomer(null);
            setAppliedVoucherId(null);
            setVoucherInput('');
            setVoucherError(null);
          }
        }}
      />

      <MemberModal
        isOpen={memberModalOpen}
        customers={customers}
        selectedCustomerId={selectedCustomer?.id ?? null}
        onClose={() => setMemberModalOpen(false)}
        onSelectCustomer={(customer) => {
          setSelectedCustomer(customer);
          if (customer) {
            setSelectedAllowanceEmployee(null);
          }
        }}
        onCreateCustomer={(input) =>
          addCustomer({ ...input, enableSupabaseSync: liveSupabaseEnabled })
        }
      />

      <PaymentModal
        isOpen={paymentModalOpen}
        orderNumber={nextOrderNumber}
        summary={paymentSummary}
        customer={selectedAllowanceEmployee ? null : selectedCustomer}
        employeeBillingNotice={
          selectedAllowanceEmployee && allowanceEval?.hasExcessBill
            ? allowanceEval.coveredItemsCount > 0
              ? `Karyawan ${selectedAllowanceEmployee.full_name}: ${allowanceEval.coveredItemsCount} item gratis jatah, ${allowanceEval.billableItemsCount} item kelebihan dikenakan tagihan normal.`
              : `Karyawan ${selectedAllowanceEmployee.full_name}: Jatah habis — seluruh ${allowanceEval.billableItemsCount} item dikenakan tagihan normal.`
            : null
        }
        settings={settings}
        onClose={() => setPaymentModalOpen(false)}
        onConfirm={handleConfirmPayment}
      />

      <ConfirmDialog
        open={confirmClearCartOpen}
        variant="danger"
        title="Batalkan Pesanan di Keranjang?"
        description={
          <span>
            Seluruh <strong>{summary.itemCount} item</strong> pada keranjang aktif senilai{' '}
            <strong className="text-[#1A2E26]">{formatRupiah(summary.totalAmount)}</strong> akan
            dihapus dan pesanan dibatalkan.
          </span>
        }
        confirmLabel="Ya, Batalkan Pesanan"
        cancelLabel="Kembali"
        onCancel={() => setConfirmClearCartOpen(false)}
        onConfirm={() => {
          setCart([]);
          setOrderNote('');
          setSelectedCustomer(null);
          setAppliedVoucherId(null);
          setVoucherInput('');
          setVoucherError(null);
          setActiveDraftId(null);
          setConfirmClearCartOpen(false);
          setFeedbackBanner('Pesanan di keranjang telah dibatalkan.');
          window.setTimeout(() => setFeedbackBanner(null), 3500);
        }}
      />

      <ConfirmDialog
        open={Boolean(deletingDraftOrder)}
        variant="danger"
        title="Hapus Draft Pesanan?"
        description={
          deletingDraftOrder && (
            <span>
              Draft <strong className="font-mono text-[#1A2E26]">{deletingDraftOrder.order_number}</strong>{' '}
              ({deletingDraftOrder.table_number} · {formatRupiah(deletingDraftOrder.total_amount)})
              akan dihapus permanen.
            </span>
          )
        }
        confirmLabel="Ya, Hapus Draft"
        cancelLabel="Batal"
        onCancel={() => setDeletingDraftOrder(null)}
        onConfirm={() => {
          if (!deletingDraftOrder) return;
          const draftNo = deletingDraftOrder.order_number;
          deleteDraftOrder(deletingDraftOrder.id);
          if (activeDraftId === deletingDraftOrder.id) {
            setActiveDraftId(null);
          }
          setDeletingDraftOrder(null);
          setFeedbackBanner(`Draft pesanan ${draftNo} telah dihapus.`);
          window.setTimeout(() => setFeedbackBanner(null), 3500);
        }}
      />
    </div>
  );
}
