import type {
  ExpenseCategoryId,
  InventoryItem,
  ItemCategoryType,
  PurchaseItemRecord,
  PurchaseRecord,
} from '../types';
import {
  getInventoryTypeForExpenseCategory,
  isInventoryLinkedExpenseCategory,
} from './expenseCategories';
import {
  getEffectiveStockQuantity,
  getEffectiveStockUnit,
  getEffectiveStockUnitPrice,
  isMismatchedUnconvertedUnitForInventory,
} from './purchaseUnitConversion';

export interface UnlinkedInventoryPurchaseSummary {
  /** Number of purchase line items eligible for inventory that are not yet linked */
  unlinkedLinesCount: number;
  /** Number of distinct purchases containing at least one unlinked inventory line */
  unlinkedPurchasesCount: number;
  /** Distinct normalized item names across all unlinked inventory lines */
  uniqueItemNamesCount: number;
  /** Deterministic fingerprint of currently unlinked lines so auto-sync never loops */
  fingerprint: string;
}

export interface PurchaseItemInventoryLinkUpdate {
  purchaseId: string;
  purchaseItemId?: string;
  itemName: string;
  quantity: number;
  inventoryItemId: string;
}

export interface ReconcilePurchasesToInventoryResult {
  nextInventory: InventoryItem[];
  nextPurchases: PurchaseRecord[];
  createdItems: InventoryItem[];
  updatedExistingItems: InventoryItem[];
  linkedUpdates: PurchaseItemInventoryLinkUpdate[];
  linkedLinesCount: number;
  touchedPurchasesCount: number;
}

const SKU_PREFIX_BY_CATEGORY: Record<ItemCategoryType, string> = {
  raw_material: 'BB',
  packaging: 'KM',
  asset: 'AS',
  operational: 'OP',
};

/**
 * Generates a readable, collision-free SKU for an inventory item created from finance records.
 */
export function generateUniqueFinanceInventorySku(
  itemName: string,
  categoryType: ItemCategoryType,
  usedSkus: Set<string>,
  seedIndex: number
): string {
  const prefix = SKU_PREFIX_BY_CATEGORY[categoryType] ?? 'BB';
  const cleanWords = itemName
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  let codePart = cleanWords
    .map((w) => w.slice(0, 2))
    .join('')
    .slice(0, 4);
  if (codePart.length < 2) {
    codePart = (cleanWords[0] ?? 'ITEM').slice(0, 4).padEnd(2, 'X');
  }

  let seq = Math.max(1, seedIndex);
  let candidate = `${prefix}-${codePart}-${String(seq).padStart(3, '0')}`;
  while (usedSkus.has(candidate.toUpperCase())) {
    seq += 1;
    candidate = `${prefix}-${codePart}-${String(seq).padStart(3, '0')}`;
  }
  usedSkus.add(candidate.toUpperCase());
  return candidate;
}

/**
 * Normalizes legacy or display-label expense category values to canonical ExpenseCategoryId.
 */
export function resolveCanonicalExpenseCategory(
  raw: string | ExpenseCategoryId | null | undefined
): ExpenseCategoryId {
  const value = String(raw ?? '')
    .trim()
    .toLowerCase();
  if (!value) return 'pembelian_bahan_baku';

  if (
    value === 'pembelian_bahan_baku' ||
    value === 'raw_material' ||
    value.includes('bahan baku') ||
    value.includes('raw material')
  ) {
    return 'pembelian_bahan_baku';
  }
  if (
    value === 'kemasan_perlengkapan' ||
    value === 'packaging' ||
    value.includes('kemasan') ||
    value.includes('perlengkapan') ||
    value.includes('packaging')
  ) {
    return 'kemasan_perlengkapan';
  }
  if (
    value === 'pembelian_asset' ||
    value === 'asset' ||
    value.includes('asset') ||
    value.includes('aset')
  ) {
    return 'pembelian_asset';
  }

  return raw as ExpenseCategoryId;
}

function isLineLinkedToExistingInventory(
  line: PurchaseItemRecord,
  inventoryById: Map<string, InventoryItem>
): boolean {
  return Boolean(line.inventory_item_id && inventoryById.has(line.inventory_item_id));
}

function isEligibleInventoryLine(
  purchase: PurchaseRecord,
  line: PurchaseItemRecord,
  inventoryById: Map<string, InventoryItem>
): boolean {
  if (line.skip_inventory_sync) return false;
  const canonicalCategory = resolveCanonicalExpenseCategory(purchase.expense_category);
  if (!isInventoryLinkedExpenseCategory(canonicalCategory)) return false;
  if (isLineLinkedToExistingInventory(line, inventoryById)) return false;
  if (!line.item_name || !line.item_name.trim()) return false;
  if (!(Number(line.quantity) > 0)) return false;
  return true;
}

/**
 * Scans existing finance purchases and counts stock-linked items (Bahan Baku, Kemasan & Perlengkapan,
 * Pembelian Asset) that have not yet been linked to an entry in `inventory`.
 */
export function findUnlinkedInventoryPurchaseLines(
  purchases: PurchaseRecord[],
  inventory: InventoryItem[]
): UnlinkedInventoryPurchaseSummary {
  const inventoryById = new Map(inventory.map((inv) => [inv.id, inv]));
  let unlinkedLinesCount = 0;
  let unlinkedPurchasesCount = 0;
  const uniqueNames = new Set<string>();
  const fingerprintParts: string[] = [];

  for (const purchase of purchases) {
    let purchaseHasUnlinked = false;
    purchase.items.forEach((line, idx) => {
      if (!isEligibleInventoryLine(purchase, line, inventoryById)) return;
      purchaseHasUnlinked = true;
      unlinkedLinesCount += 1;
      const lowerName = line.item_name.trim().toLowerCase();
      uniqueNames.add(lowerName);
      fingerprintParts.push(`${purchase.id}:${line.id ?? idx}:${lowerName}:${line.quantity}`);
    });
    if (purchaseHasUnlinked) {
      unlinkedPurchasesCount += 1;
    }
  }

  fingerprintParts.sort();

  return {
    unlinkedLinesCount,
    unlinkedPurchasesCount,
    uniqueItemNamesCount: uniqueNames.size,
    fingerprint: fingerprintParts.join('|'),
  };
}

/**
 * Reconciles all unlinked stock-category purchases (Bahan Baku, Kemasan & Perlengkapan, Aset)
 * into the inventory catalog, processed chronologically (oldest -> newest) so stock accumulates
 * accurately and `last_purchase_price` reflects the newest invoice.
 *
 * Idempotent: any line whose `inventory_item_id` already points to an existing inventory item
 * is left untouched and never double-counted.
 */
export function reconcilePurchasesToInventory(
  purchases: PurchaseRecord[],
  currentInventory: InventoryItem[],
  nowIso: string = new Date().toISOString()
): ReconcilePurchasesToInventoryResult {
  const existingInventoryIds = new Set(currentInventory.map((inv) => inv.id));
  const workingInventory: InventoryItem[] = currentInventory.map((inv) => ({ ...inv }));
  const inventoryById = new Map<string, InventoryItem>(
    workingInventory.map((inv) => [inv.id, inv])
  );
  const inventoryByLowerName = new Map<string, InventoryItem>(
    workingInventory.map((inv) => [inv.name.trim().toLowerCase(), inv])
  );
  const usedSkus = new Set<string>(
    workingInventory.map((inv) => inv.sku.trim().toUpperCase()).filter(Boolean)
  );

  // Process chronologically (oldest -> newest) so latest purchase price always wins
  const chronologicalIndices = purchases
    .map((purchase, originalIndex) => ({
      originalIndex,
      timestamp: new Date(purchase.purchase_date).getTime() || 0,
    }))
    .sort((a, b) => a.timestamp - b.timestamp);

  const nextPurchases: PurchaseRecord[] = purchases.map((p) => ({
    ...p,
    items: p.items.map((it) => ({ ...it })),
  }));

  const createdIds = new Set<string>();
  const updatedExistingIds = new Set<string>();
  const linkedUpdates: PurchaseItemInventoryLinkUpdate[] = [];
  const touchedPurchaseIds = new Set<string>();
  let createdSeq = 0;

  for (const { originalIndex } of chronologicalIndices) {
    const purchase = nextPurchases[originalIndex];
    const canonicalCategory = resolveCanonicalExpenseCategory(purchase.expense_category);
    if (!isInventoryLinkedExpenseCategory(canonicalCategory)) continue;

    const categoryType = getInventoryTypeForExpenseCategory(canonicalCategory);
    const purchaseTs = new Date(purchase.purchase_date).getTime() || 0;

    for (let lineIdx = 0; lineIdx < purchase.items.length; lineIdx += 1) {
      const line = purchase.items[lineIdx];
      if (!isEligibleInventoryLine(purchase, line, inventoryById)) continue;

      const cleanName = line.item_name.trim();
      const lowerName = cleanName.toLowerCase();
      const qty = Math.max(0, getEffectiveStockQuantity(line));
      const unitPrice = Math.max(0, getEffectiveStockUnitPrice(line));
      const fallbackUnit =
        categoryType === 'raw_material' ? 'gr' : categoryType === 'asset' ? 'unit' : 'pcs';
      const cleanUnit = getEffectiveStockUnit(line, fallbackUnit);

      let targetItem = inventoryByLowerName.get(lowerName);

      if (targetItem) {
        targetItem.current_stock = Number((targetItem.current_stock + qty).toFixed(2));
        const targetTs = new Date(targetItem.updated_at).getTime() || 0;
        const skipPriceOverwrite =
          targetItem.last_purchase_price > 0 &&
          isMismatchedUnconvertedUnitForInventory(targetItem.unit, line);
        if (
          !skipPriceOverwrite &&
          unitPrice > 0 &&
          (purchaseTs >= targetTs || targetItem.last_purchase_price <= 0)
        ) {
          targetItem.last_purchase_price = Number(unitPrice.toFixed(2));
        }
        if (purchaseTs >= targetTs) {
          targetItem.updated_at = purchase.purchase_date || nowIso;
        }
        if (createdIds.has(targetItem.id)) {
          // Keep min_stock_threshold proportional for newly backfilled items
          targetItem.min_stock_threshold =
            targetItem.category_type === 'asset' || targetItem.current_stock <= 1
              ? 0
              : Math.max(1, Math.round(targetItem.current_stock * 0.2));
        } else if (existingInventoryIds.has(targetItem.id)) {
          updatedExistingIds.add(targetItem.id);
        }
      } else {
        createdSeq += 1;
        const newId = `inv-sync-${Date.now()}-${createdSeq}-${Math.random().toString(36).slice(2, 6)}`;
        const sku = generateUniqueFinanceInventorySku(cleanName, categoryType, usedSkus, createdSeq);
        const created: InventoryItem = {
          id: newId,
          name: cleanName,
          sku,
          category_type: categoryType,
          expense_category: canonicalCategory,
          unit: cleanUnit,
          current_stock: Number(qty.toFixed(2)),
          min_stock_threshold:
            categoryType === 'asset' || qty <= 1 ? 0 : Math.max(1, Math.round(qty * 0.2)),
          last_purchase_price: Number(unitPrice.toFixed(2)),
          asset_condition: categoryType === 'asset' ? 'Baik' : undefined,
          updated_at: purchase.purchase_date || nowIso,
        };
        workingInventory.push(created);
        inventoryById.set(created.id, created);
        inventoryByLowerName.set(lowerName, created);
        createdIds.add(created.id);
        targetItem = created;
      }

      line.inventory_item_id = targetItem.id;
      touchedPurchaseIds.add(purchase.id);
      linkedUpdates.push({
        purchaseId: purchase.id,
        purchaseItemId: line.id,
        itemName: cleanName,
        quantity: qty,
        inventoryItemId: targetItem.id,
      });
    }
  }

  const createdItems = workingInventory.filter((inv) => createdIds.has(inv.id));
  const updatedExistingItems = workingInventory.filter((inv) => updatedExistingIds.has(inv.id));

  return {
    nextInventory: workingInventory,
    nextPurchases,
    createdItems,
    updatedExistingItems,
    linkedUpdates,
    linkedLinesCount: linkedUpdates.length,
    touchedPurchasesCount: touchedPurchaseIds.size,
  };
}

/**
 * Detaches all historical purchase line items referencing a deleted inventory item
 * (including lines whose `inventory_item_id` was already set to NULL by a prior DB delete)
 * and marks them `skip_inventory_sync: true` so reloading the app or running
 * `reconcilePurchasesToInventory` NEVER resurrects the deleted inventory item.
 */
export function detachDeletedInventoryFromPurchases(
  purchases: PurchaseRecord[],
  deletedItem: Pick<InventoryItem, 'id' | 'name'>,
  remainingInventoryIds: Set<string>
): {
  nextPurchases: PurchaseRecord[];
  modifiedPurchases: PurchaseRecord[];
} {
  const deletedLowerName = deletedItem.name.trim().toLowerCase();
  const modifiedPurchases: PurchaseRecord[] = [];

  const nextPurchases = purchases.map((purchase) => {
    let changed = false;
    const nextItems = purchase.items.map((line) => {
      const pointsToDeletedId = line.inventory_item_id === deletedItem.id;
      const isOrphanWithSameName =
        deletedLowerName.length > 0 &&
        (!line.inventory_item_id || !remainingInventoryIds.has(line.inventory_item_id)) &&
        line.item_name.trim().toLowerCase() === deletedLowerName;

      if (!pointsToDeletedId && !isOrphanWithSameName) {
        return line;
      }

      if (!line.inventory_item_id && line.skip_inventory_sync) {
        return line;
      }

      changed = true;
      return {
        ...line,
        inventory_item_id: null,
        skip_inventory_sync: true,
      };
    });

    if (!changed) return purchase;
    const updatedPurchase: PurchaseRecord = {
      ...purchase,
      items: nextItems,
    };
    modifiedPurchases.push(updatedPurchase);
    return updatedPurchase;
  });

  return {
    nextPurchases,
    modifiedPurchases,
  };
}

