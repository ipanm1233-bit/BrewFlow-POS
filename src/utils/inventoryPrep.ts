import type { InventoryItem, InventoryPrepComponent } from '../types';

/**
 * Ringkasan stok satu item setelah memperhitungkan hasil prep dari bahan induk.
 * Contoh: `Freebach Espresso (Prep 1:3)` punya stok fisik 190 ml, tetapi masih
 * bisa dibuat dari 5.895 gr biji kopi -> `effectiveStock` jauh di atas batas min.
 */
export interface InventoryStockView {
  physicalStock: number;
  derivableStock: number;
  effectiveStock: number;
  limitingComponent: {
    itemId: string;
    name: string;
    unit: string;
    stock: number;
    quantityPerUnit: number;
  } | null;
}

const MAX_PREP_DEPTH = 6;

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function sanitizeStock(value: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function sanitizeQuantity(value: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

export interface PrepComponentInput {
  component_item_id: string;
  quantity_per_unit: number;
}

/**
 * Menyusun peta stok efektif untuk seluruh inventori.
 * Stok prep = stok fisik + hasil yang masih bisa dibuat dari bahan induk.
 * Perhitungan berantai (prep dari prep) didukung dengan batas kedalaman dan
 * deteksi siklus agar tidak infinite loop.
 */
export function buildInventoryStockViewMap(
  inventory: InventoryItem[],
  components: InventoryPrepComponent[]
): Map<string, InventoryStockView> {
  const itemById = new Map(inventory.map((item) => [item.id, item]));
  const componentsByPrep = new Map<string, InventoryPrepComponent[]>();

  for (const link of components) {
    const quantity = sanitizeQuantity(link.quantity_per_unit);
    if (quantity <= 0) continue;
    if (!itemById.has(link.prep_item_id) || !itemById.has(link.component_item_id)) continue;
    if (link.prep_item_id === link.component_item_id) continue;
    const list = componentsByPrep.get(link.prep_item_id) ?? [];
    list.push(link);
    componentsByPrep.set(link.prep_item_id, list);
  }

  const memo = new Map<string, InventoryStockView>();

  const resolve = (itemId: string, visiting: Set<string>, depth: number): InventoryStockView => {
    const cached = memo.get(itemId);
    if (cached) return cached;

    const item = itemById.get(itemId);
    if (!item) {
      return {
        physicalStock: 0,
        derivableStock: 0,
        effectiveStock: 0,
        limitingComponent: null,
      };
    }

    const physicalStock = sanitizeStock(item.current_stock);
    const links = componentsByPrep.get(itemId) ?? [];
    if (links.length === 0 || depth >= MAX_PREP_DEPTH || visiting.has(itemId)) {
      const fallback: InventoryStockView = {
        physicalStock,
        derivableStock: 0,
        effectiveStock: round2(physicalStock),
        limitingComponent: null,
      };
      memo.set(itemId, fallback);
      return fallback;
    }

    const nextVisiting = new Set(visiting);
    nextVisiting.add(itemId);

    let derivableStock = Number.POSITIVE_INFINITY;
    let limitingComponent: InventoryStockView['limitingComponent'] = null;

    for (const link of links) {
      const componentItem = itemById.get(link.component_item_id);
      const quantityPerUnit = sanitizeQuantity(link.quantity_per_unit);
      if (!componentItem || quantityPerUnit <= 0) continue;

      const componentView = resolve(link.component_item_id, nextVisiting, depth + 1);
      const possibleUnits = sanitizeStock(componentView.effectiveStock) / quantityPerUnit;

      if (possibleUnits < derivableStock) {
        derivableStock = possibleUnits;
        limitingComponent = {
          itemId: componentItem.id,
          name: componentItem.name,
          unit: componentItem.unit,
          stock: round2(componentView.effectiveStock),
          quantityPerUnit,
        };
      }
    }

    if (!Number.isFinite(derivableStock)) derivableStock = 0;

    const view: InventoryStockView = {
      physicalStock,
      derivableStock: round2(Math.max(0, derivableStock)),
      effectiveStock: round2(physicalStock + Math.max(0, derivableStock)),
      limitingComponent,
    };
    memo.set(itemId, view);
    return view;
  };

  for (const item of inventory) {
    resolve(item.id, new Set<string>(), 0);
  }

  return memo;
}

export function getInventoryStockView(
  item: InventoryItem,
  views: Map<string, InventoryStockView>
): InventoryStockView {
  return (
    views.get(item.id) ?? {
      physicalStock: sanitizeStock(item.current_stock),
      derivableStock: 0,
      effectiveStock: round2(sanitizeStock(item.current_stock)),
      limitingComponent: null,
    }
  );
}

/**
 * Aturan low-stock memakai stok efektif (fisik + hasil prep), supaya item prep
 * tidak memicu alert "habis" selama bahan induknya masih cukup.
 */
export function isInventoryLowStockWithPrep(item: InventoryItem, view: InventoryStockView): boolean {
  if (item.category_type === 'asset') return false;
  const threshold = Number(item.min_stock_threshold) || 0;
  const effective = Number(view.effectiveStock) || 0;
  if (item.category_type === 'operational') {
    return threshold > 0 && effective <= threshold;
  }
  return effective <= 0 || (threshold > 0 && effective <= threshold);
}

export function computeLowStockItemsWithPrep(
  inventory: InventoryItem[],
  components: InventoryPrepComponent[]
): InventoryItem[] {
  const views = buildInventoryStockViewMap(inventory, components);
  return inventory.filter((item) => isInventoryLowStockWithPrep(item, getInventoryStockView(item, views)));
}

export function formatDerivableStockLabel(view: InventoryStockView, unit: string): string {
  if (view.derivableStock <= 0 || !view.limitingComponent) return '';
  return `+${view.derivableStock.toLocaleString('id-ID')} ${unit} bisa dibuat dari ${view.limitingComponent.name}`;
}
