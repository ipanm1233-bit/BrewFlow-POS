import type { InventoryItem, MenuBundleItem, MenuItem, MenuRecipeItem } from '../types';
import { calculateMenuHpp } from './posCalculations';

export interface BundleEconomicsSummary {
  normalPrice: number;
  bundlePrice: number;
  savingsAmount: number;
  savingsPercent: number;
  totalHpp: number;
  foodCostPercent: number;
  grossProfit: number;
  marginPercent: number;
  itemCount: number;
}

/**
 * Pure function: merges BOM recipes across all constituent menus of a bundle,
 * multiplying ingredient quantities by bundle item count and combining duplicate
 * inventory_item_id rows into a single clean BOM recipe list.
 */
export function aggregateBundleRecipes(
  bundleItems: MenuBundleItem[],
  allMenus: MenuItem[],
  bundleMenuId = 'bundle-draft'
): MenuRecipeItem[] {
  const menuById = new Map(allMenus.map((m) => [m.id, m]));
  const totals = new Map<string, number>();

  for (const entry of bundleItems) {
    if (!entry.menu_id || entry.quantity <= 0) continue;
    const constituent = menuById.get(entry.menu_id);
    if (!constituent) continue;
    for (const recipe of constituent.recipes) {
      const prev = totals.get(recipe.inventory_item_id) ?? 0;
      const added = recipe.quantity_needed * entry.quantity;
      totals.set(recipe.inventory_item_id, Math.round((prev + added) * 1000) / 1000);
    }
  }

  const merged: MenuRecipeItem[] = [];
  let idx = 0;
  for (const [inventoryItemId, qty] of totals.entries()) {
    if (qty <= 0) continue;
    merged.push({
      id: `brec-${bundleMenuId}-${idx}`,
      menu_id: bundleMenuId,
      inventory_item_id: inventoryItemId,
      quantity_needed: qty,
    });
    idx += 1;
  }

  return merged;
}

/**
 * Computes normal price sum, customer savings, and HPP profitability for a bundle menu.
 */
export function calculateBundleEconomics(
  bundleItems: MenuBundleItem[],
  bundlePrice: number,
  allMenus: MenuItem[],
  inventory: InventoryItem[]
): BundleEconomicsSummary {
  const menuById = new Map(allMenus.map((m) => [m.id, m]));
  let normalPrice = 0;
  let itemCount = 0;

  for (const entry of bundleItems) {
    if (!entry.menu_id || entry.quantity <= 0) continue;
    const constituent = menuById.get(entry.menu_id);
    if (!constituent) continue;
    normalPrice += constituent.selling_price * entry.quantity;
    itemCount += entry.quantity;
  }

  const safeBundlePrice = Math.max(0, Number(bundlePrice) || 0);
  const savingsAmount = Math.max(0, normalPrice - safeBundlePrice);
  const savingsPercent = normalPrice > 0 ? (savingsAmount / normalPrice) * 100 : 0;

  const aggregatedRecipes = aggregateBundleRecipes(bundleItems, allMenus);
  const hpp = calculateMenuHpp(safeBundlePrice, aggregatedRecipes, inventory);

  return {
    normalPrice,
    bundlePrice: safeBundlePrice,
    savingsAmount,
    savingsPercent,
    totalHpp: hpp.totalHpp,
    foodCostPercent: hpp.foodCostPercent,
    grossProfit: hpp.grossProfit,
    marginPercent: hpp.marginPercent,
    itemCount,
  };
}

export function formatBundleItemsSummary(bundleItems?: MenuBundleItem[]): string {
  if (!bundleItems || bundleItems.length === 0) return '';
  return bundleItems.map((item) => `${item.quantity}x ${item.menu_name}`).join(' + ');
}
