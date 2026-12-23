import type {
  CartItem,
  InventoryItem,
  MemberTier,
  MembershipTierRule,
  MenuItem,
  MenuRecipeItem,
  OrderItemRecord,
} from '../types';

export const TAX_RATE = 0.1;

export function getMemberDiscountRate(
  tier: MemberTier | null,
  tierRules?: MembershipTierRule[]
): number {
  if (!tier) return 0;
  if (tierRules && tierRules.length > 0) {
    const matched = tierRules.find((r) => r.tier === tier);
    if (matched) return Math.max(0, Math.min(1, matched.discount_percent / 100));
  }
  switch (tier) {
    case 'Platinum':
      return 0.15;
    case 'Gold':
      return 0.1;
    case 'Silver':
      return 0.05;
  }
}

export interface TaxConfig {
  taxEnabled: boolean;
  taxPercent: number;
  tierRules?: MembershipTierRule[];
  pointEarningStepRupiah?: number;
  voucherDiscountAmount?: number;
  voucherCode?: string | null;
  voucherStackableWithMember?: boolean;
}

export interface CartSummary {
  itemCount: number;
  subtotal: number;
  discountRate: number;
  memberDiscountAmount: number;
  voucherDiscountAmount: number;
  voucherCode: string | null;
  discountAmount: number;
  taxableAmount: number;
  taxEnabled: boolean;
  taxPercent: number;
  taxAmount: number;
  totalAmount: number;
  pointsEarned: number;
}

export function calculateCartSummary(
  items: CartItem[],
  memberTier: MemberTier | null,
  taxConfig: TaxConfig = { taxEnabled: true, taxPercent: TAX_RATE * 100 }
): CartSummary {
  const itemCount = items.reduce((sum, item) => sum + item.quantity, 0);
  const subtotal = items.reduce((sum, item) => sum + item.menu.selling_price * item.quantity, 0);
  const discountRate = getMemberDiscountRate(memberTier, taxConfig.tierRules);
  const rawMemberDiscount = Math.round(subtotal * discountRate);
  const rawVoucherDiscount = Math.max(0, Math.round(taxConfig.voucherDiscountAmount ?? 0));
  const hasVoucher = rawVoucherDiscount > 0;
  const allowStacking = taxConfig.voucherStackableWithMember !== false;

  const memberDiscountAmount = hasVoucher && !allowStacking ? 0 : rawMemberDiscount;
  const voucherDiscountAmount = Math.min(Math.max(0, subtotal - memberDiscountAmount), rawVoucherDiscount);
  const discountAmount = Math.min(subtotal, memberDiscountAmount + voucherDiscountAmount);
  const taxableAmount = Math.max(0, subtotal - discountAmount);
  const effectiveTaxPercent = taxConfig.taxEnabled ? Math.max(0, taxConfig.taxPercent) : 0;
  const taxAmount = Math.round(taxableAmount * (effectiveTaxPercent / 100));
  const totalAmount = taxableAmount + taxAmount;

  const stepRupiah = Math.max(1000, taxConfig.pointEarningStepRupiah ?? 10000);
  const tierMultiplier =
    memberTier && taxConfig.tierRules
      ? Math.max(0.5, taxConfig.tierRules.find((r) => r.tier === memberTier)?.points_multiplier ?? 1)
      : 1;
  const pointsEarned = memberTier ? Math.floor((totalAmount / stepRupiah) * tierMultiplier) : 0;

  return {
    itemCount,
    subtotal,
    discountRate: memberDiscountAmount > 0 ? discountRate : 0,
    memberDiscountAmount,
    voucherDiscountAmount,
    voucherCode: hasVoucher ? (taxConfig.voucherCode ?? null) : null,
    discountAmount,
    taxableAmount,
    taxEnabled: taxConfig.taxEnabled,
    taxPercent: effectiveTaxPercent,
    taxAmount,
    totalAmount,
    pointsEarned,
  };
}

export interface MenuHppResult {
  totalHpp: number;
  grossProfit: number;
  foodCostPercent: number;
  marginPercent: number;
}

export function calculateMenuHpp(
  sellingPrice: number,
  recipes: MenuRecipeItem[],
  inventoryItems: InventoryItem[]
): MenuHppResult {
  const inventoryById = new Map(inventoryItems.map((item) => [item.id, item]));
  const totalHpp = recipes.reduce((sum, recipe) => {
    const inv = inventoryById.get(recipe.inventory_item_id);
    if (!inv) return sum;
    return sum + inv.last_purchase_price * recipe.quantity_needed;
  }, 0);

  const roundedHpp = Math.round(totalHpp);
  const grossProfit = sellingPrice - roundedHpp;
  const foodCostPercent = sellingPrice > 0 ? (roundedHpp / sellingPrice) * 100 : 0;
  const marginPercent = sellingPrice > 0 ? (grossProfit / sellingPrice) * 100 : 0;

  return {
    totalHpp: roundedHpp,
    grossProfit,
    foodCostPercent,
    marginPercent,
  };
}

/**
 * Satu-satunya sumber kebenaran HPP per item pesanan untuk semua laporan
 * (Dashboard, Keuangan, Laporan Bulanan):
 * 1. Pakai snapshot `item.unit_hpp` saat checkout BILA nilainya valid (> 0).
 *    Nilai 0 / kosong / negatif dianggap snapshot tidak tersedia (mis. order lama
 *    sebelum kolom `unit_hpp` ada atau data hasil hydration yang terpotong).
 * 2. Fallback hitung dari resep menu × harga beli terakhir bahan (`calculateMenuHpp`).
 * 3. Bila menu sudah tidak ada, HPP dianggap 0.
 */
export function resolveOrderItemUnitHpp(
  item: Pick<OrderItemRecord, 'unit_hpp' | 'menu_id'>,
  menu: Pick<MenuItem, 'selling_price' | 'recipes'> | undefined,
  inventoryItems: InventoryItem[]
): number {
  if (
    typeof item.unit_hpp === 'number' &&
    Number.isFinite(item.unit_hpp) &&
    item.unit_hpp > 0
  ) {
    return item.unit_hpp;
  }
  if (!menu) return 0;
  return calculateMenuHpp(menu.selling_price, menu.recipes, inventoryItems).totalHpp;
}

export function calculateOpnameVariance(systemStock: number, actualStock: number): number {
  return Number((actualStock - systemStock).toFixed(2));
}
