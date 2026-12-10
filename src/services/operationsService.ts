import { isSupabaseConfigured, supabase } from '../lib/supabase';
import type {
  InventoryItem,
  MenuItem,
  MenuRecipeItem,
  PurchaseItemRecord,
  PurchaseRecord,
  StockOpnameDetailItem,
  StockOpnameLog,
  StockOpnameSchedule,
  StoreSettings,
} from '../types';
import type { SupabaseSyncStatus } from './posService';
import {
  decodePurchaseNotesWithMeta,
  encodePurchaseNotesPreservingConversions,
  encodePurchaseNotesWithMeta,
} from '../utils/purchaseMetaSync';
import {
  getEffectiveStockQuantity,
  getEffectiveStockUnitPrice,
  isMismatchedUnconvertedUnitForInventory,
} from '../utils/purchaseUnitConversion';

export type InventoryStockSeverity = 'asset' | 'critical' | 'low' | 'ok';

/**
 * Pure function: determines badge severity for inventory rows.
 * - Assets return 'asset' (condition-based rather than stock threshold)
 * - Stock <= 50% of threshold or 0 returns 'critical' (red badge)
 * - Stock <= threshold returns 'low' (yellow/amber badge)
 * - Otherwise returns 'ok' (emerald badge)
 */
export function getInventoryStockStatus(item: InventoryItem): InventoryStockSeverity {
  if (item.category_type === 'asset') return 'asset';
  if (item.current_stock <= 0 || item.current_stock <= item.min_stock_threshold * 0.5) {
    return 'critical';
  }
  if (item.current_stock <= item.min_stock_threshold) {
    return 'low';
  }
  return 'ok';
}

/**
 * Pure function: applies a multi-item purchase to inventory state.
 * Increments `current_stock` and refreshes `last_purchase_price` so HPP
 * calculations immediately reflect latest supplier market prices.
 */
export function applyPurchaseToInventory(
  inventory: InventoryItem[],
  purchaseItems: PurchaseItemRecord[],
  timestampIso = new Date().toISOString()
): InventoryItem[] {
  const inventoryById = new Map(inventory.map((inv) => [inv.id, inv]));
  const aggregated = new Map<string, { totalQty: number; latestPrice: number | null }>();

  for (const line of purchaseItems) {
    if (!line.inventory_item_id) continue;
    const targetInv = inventoryById.get(line.inventory_item_id);
    const existing = aggregated.get(line.inventory_item_id);
    const effectiveQty = getEffectiveStockQuantity(line);
    const effectivePrice = getEffectiveStockUnitPrice(line);
    const skipPriceOverwrite =
      Boolean(targetInv) &&
      (targetInv!.last_purchase_price > 0) &&
      isMismatchedUnconvertedUnitForInventory(targetInv!.unit, line);

    aggregated.set(line.inventory_item_id, {
      totalQty: Number(((existing?.totalQty ?? 0) + effectiveQty).toFixed(2)),
      latestPrice: skipPriceOverwrite ? (existing?.latestPrice ?? null) : effectivePrice,
    });
  }

  return inventory.map((inv) => {
    const entry = aggregated.get(inv.id);
    if (!entry) return inv;
    return {
      ...inv,
      current_stock: Number((inv.current_stock + entry.totalQty).toFixed(2)),
      last_purchase_price:
        entry.latestPrice !== null ? entry.latestPrice : inv.last_purchase_price,
      updated_at: timestampIso,
    };
  });
}

/**
 * Pure function: prepends newly created inventory items (e.g. via "Lainnya" in Purchasing)
 * without creating duplicate IDs so subsequent purchase stock updates never lose new rows.
 */
export function mergeInventoryWithNewItems(
  existing: InventoryItem[],
  extraItems: InventoryItem[]
): InventoryItem[] {
  if (extraItems.length === 0) return existing;
  const existingIds = new Set(existing.map((i) => i.id));
  const uniqueExtras = extraItems.filter((item) => !existingIds.has(item.id));
  if (uniqueExtras.length === 0) return existing;
  return [...uniqueExtras, ...existing];
}

/**
 * Pure function: removes an inventory item and cleans up any menu_recipes
 * referencing it so HPP calculations and BOM deductions never hold stale IDs.
 */
export function removeInventoryAndPruneRecipes(
  inventory: InventoryItem[],
  menus: MenuItem[],
  itemId: string
): { inventory: InventoryItem[]; menus: MenuItem[]; affectedMenuCount: number } {
  let affectedMenuCount = 0;
  const nextMenus = menus.map((menu) => {
    const hasRef = menu.recipes.some((r) => r.inventory_item_id === itemId);
    if (!hasRef) return menu;
    affectedMenuCount += 1;
    return {
      ...menu,
      recipes: menu.recipes.filter((r) => r.inventory_item_id !== itemId),
    };
  });

  return {
    inventory: inventory.filter((inv) => inv.id !== itemId),
    menus: nextMenus,
    affectedMenuCount,
  };
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function isUuid(value: string | null | undefined): boolean {
  return typeof value === 'string' && UUID_REGEX.test(value.trim());
}

function isMissingColumnError(message: string | null | undefined): boolean {
  if (!message) return false;
  const lower = message.toLowerCase();
  return (
    lower.includes('42703') ||
    lower.includes('pgrst204') ||
    lower.includes('schema cache') ||
    (lower.includes('column') && lower.includes('does not exist'))
  );
}

/**
 * Persists a newly created or edited inventory item to Supabase `inventory_items`.
 * Automatically falls back to core columns if the remote database schema has not yet
 * added optional columns (`expense_category`, `asset_condition`).
 */
export async function upsertInventoryItemToSupabase(
  item: InventoryItem,
  isNew: boolean,
  enableSupabaseSync = false
): Promise<SupabaseSyncStatus> {
  if (!enableSupabaseSync || !isSupabaseConfigured || !supabase) {
    return { mode: 'local', synced: true };
  }

  const corePayload = {
    name: item.name,
    sku: item.sku,
    category_type: item.category_type,
    unit: item.unit,
    current_stock: item.current_stock,
    min_stock_threshold: item.min_stock_threshold,
    last_purchase_price: item.last_purchase_price,
    updated_at: item.updated_at,
  };

  const fullPayload = {
    ...corePayload,
    expense_category: item.expense_category ?? null,
    asset_condition: item.category_type === 'asset' ? item.asset_condition ?? 'Baik' : null,
  };

  const attemptWrite = async (payload: Record<string, unknown>): Promise<SupabaseSyncStatus> => {
    if (isNew || !isUuid(item.id)) {
      if (!isNew && item.sku) {
        const { data: updatedBySku, error: skuErr } = await supabase!
          .from('inventory_items')
          .update(payload)
          .eq('sku', item.sku)
          .select('id')
          .maybeSingle();

        if (!skuErr && updatedBySku?.id) {
          return { mode: 'supabase', synced: true, id: String(updatedBySku.id) };
        }
        if (skuErr && isMissingColumnError(skuErr.message)) {
          return { mode: 'supabase', synced: false, error: skuErr.message };
        }
      }

      const { data, error } = await supabase!
        .from('inventory_items')
        .upsert(payload, { onConflict: 'sku' })
        .select('id')
        .single();

      if (error) return { mode: 'supabase', synced: false, error: error.message };
      return { mode: 'supabase', synced: true, id: data?.id ? String(data.id) : undefined };
    }

    const { data: updatedRows, error } = await supabase!
      .from('inventory_items')
      .update(payload)
      .eq('id', item.id)
      .select('id');
    if (error) return { mode: 'supabase', synced: false, error: error.message };
    if (Array.isArray(updatedRows) && updatedRows.length > 0) {
      return { mode: 'supabase', synced: true, id: String(updatedRows[0].id) };
    }

    // Fallback: match by SKU if the local UUID was stale
    if (item.sku) {
      const { data: updatedBySku, error: skuErr } = await supabase!
        .from('inventory_items')
        .update(payload)
        .eq('sku', item.sku)
        .select('id')
        .maybeSingle();
      if (skuErr && isMissingColumnError(skuErr.message)) {
        return { mode: 'supabase', synced: false, error: skuErr.message };
      }
      if (!skuErr && updatedBySku?.id) {
        return { mode: 'supabase', synced: true, id: String(updatedBySku.id) };
      }
    }

    const { data: existingRow } = await supabase!
      .from('inventory_items')
      .select('id')
      .eq('id', item.id)
      .maybeSingle();

    if (existingRow?.id) {
      return {
        mode: 'supabase',
        synced: false,
        error:
          'Perubahan inventori ditolak oleh kebijakan akses database (RLS). Pastikan login sebagai Owner/Manager aktif dan kebijakan UPDATE tabel inventory_items sudah aktif di Supabase.',
      };
    }

    return {
      mode: 'supabase',
      synced: false,
      error: 'Item inventori tidak ditemukan di database Supabase. Silakan muat ulang data lalu coba lagi.',
    };
  };

  try {
    const primaryResult = await attemptWrite(fullPayload);
    if (!primaryResult.synced && isMissingColumnError(primaryResult.error)) {
      return await attemptWrite(corePayload);
    }
    return primaryResult;
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error: err instanceof Error ? err.message : 'Gagal menyinkronkan inventori ke Supabase.',
    };
  }
}

export interface PurchaseItemInventoryLinkPayload {
  purchaseId: string;
  purchaseItemId?: string;
  itemName: string;
  inventoryItemId: string;
}

/**
 * Links previously unlinked `purchase_items` rows in Supabase to their reconciled
 * `inventory_items.id` UUIDs so subsequent reloads remain idempotent and never double-count stock.
 */
export async function linkPurchaseItemsToInventoryInSupabase(
  updates: PurchaseItemInventoryLinkPayload[],
  enableSupabaseSync = false
): Promise<SupabaseSyncStatus> {
  if (!enableSupabaseSync || !isSupabaseConfigured || !supabase || updates.length === 0) {
    return { mode: enableSupabaseSync ? 'supabase' : 'local', synced: true };
  }

  try {
    let firstError: string | undefined;

    for (const upd of updates) {
      if (!isUuid(upd.inventoryItemId)) continue;

      if (isUuid(upd.purchaseItemId)) {
        const { error } = await supabase
          .from('purchase_items')
          .update({ inventory_item_id: upd.inventoryItemId })
          .eq('id', upd.purchaseItemId!);
        if (error && !firstError) {
          firstError = error.message;
        }
      } else if (isUuid(upd.purchaseId)) {
        const { error } = await supabase
          .from('purchase_items')
          .update({ inventory_item_id: upd.inventoryItemId })
          .eq('purchase_id', upd.purchaseId)
          .eq('item_name', upd.itemName)
          .is('inventory_item_id', null);
        if (error && !firstError) {
          firstError = error.message;
        }
      }
    }

    if (firstError) {
      return { mode: 'supabase', synced: false, error: firstError };
    }
    return { mode: 'supabase', synced: true };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error:
        err instanceof Error
          ? err.message
          : 'Gagal menautkan rincian item keuangan ke inventori di Supabase.',
    };
  }
}

/**
 * Persists detached (`skip_inventory_sync: true`) purchase metadata into Supabase `purchases.notes`
 * BEFORE deleting an inventory item, so historical purchases remain intact without resurrecting
 * the deleted inventory item on page reload.
 */
export async function persistDetachedPurchaseNotesToSupabase(
  modifiedPurchases: PurchaseRecord[],
  enableSupabaseSync = false
): Promise<SupabaseSyncStatus> {
  if (!enableSupabaseSync || !isSupabaseConfigured || !supabase || modifiedPurchases.length === 0) {
    return { mode: enableSupabaseSync ? 'supabase' : 'local', synced: true };
  }

  try {
    for (const purchase of modifiedPurchases) {
      if (!isUuid(purchase.id)) continue;

      const { data: existingRow, error: readErr } = await supabase
        .from('purchases')
        .select('notes')
        .eq('id', purchase.id)
        .maybeSingle();

      if (readErr) {
        return { mode: 'supabase', synced: false, error: readErr.message };
      }
      if (!existingRow) continue;

      const { meta: existingMeta } = decodePurchaseNotesWithMeta(existingRow.notes);
      const hasLegacyFallbackPaymentMeta = Boolean(
        existingMeta &&
          (existingMeta.payee_type ||
            existingMeta.payment_source ||
            existingMeta.payment_term ||
            existingMeta.payment_status ||
            existingMeta.due_date ||
            existingMeta.paid_at ||
            existingMeta.paid_by_name ||
            existingMeta.settlement_payment_method ||
            existingMeta.settlement_notes)
      );

      const nextNotes = hasLegacyFallbackPaymentMeta
        ? encodePurchaseNotesWithMeta(purchase)
        : encodePurchaseNotesPreservingConversions(purchase);

      const { data: updatedRows, error: updateErr } = await supabase
        .from('purchases')
        .update({ notes: nextNotes })
        .eq('id', purchase.id)
        .select('id');

      if (updateErr) {
        return { mode: 'supabase', synced: false, error: updateErr.message };
      }

      if (!updatedRows || updatedRows.length === 0) {
        const { data: stillExists, error: verifyErr } = await supabase
          .from('purchases')
          .select('id')
          .eq('id', purchase.id)
          .maybeSingle();
        if (verifyErr) {
          return { mode: 'supabase', synced: false, error: verifyErr.message };
        }
        if (stillExists?.id) {
          return {
            mode: 'supabase',
            synced: false,
            error:
              'Gagal memperbarui penanda pembelian di Supabase (periksa hak akses Owner/Manager atau kebijakan RLS).',
          };
        }
      }
    }

    return { mode: 'supabase', synced: true };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error:
        err instanceof Error
          ? err.message
          : 'Gagal menyimpan pelepasan tautan pembelian ke Supabase.',
    };
  }
}

export function isInventoryForeignKeyError(message: string | null | undefined, code?: string): boolean {
  if (code === '23503') return true;
  if (!message) return false;
  const lower = message.toLowerCase();
  return lower.includes('foreign key constraint') || lower.includes('23503');
}

export function formatInventoryDeleteErrorMessage(message: string | null | undefined, code?: string): string {
  if (isInventoryForeignKeyError(message, code)) {
    return 'Item pernah tercatat di riwayat Stock Opname / Pembelian sehingga masih terkunci oleh constraint database lama. Jalankan SQL perbaikan relasi inventori di Supabase SQL Editor lalu coba hapus kembali.';
  }
  return message || 'Gagal menghapus item inventori di Supabase.';
}

async function detachInventoryReferencesInSupabase(targetId: string): Promise<void> {
  if (!supabase || !isUuid(targetId)) return;
  await Promise.allSettled([
    supabase.from('menu_recipes').delete().eq('inventory_item_id', targetId),
    supabase.from('stock_opname_details').update({ inventory_item_id: null }).eq('inventory_item_id', targetId),
    supabase.from('purchase_items').update({ inventory_item_id: null }).eq('inventory_item_id', targetId),
    supabase.from('restock_requests').update({ inventory_item_id: null }).eq('inventory_item_id', targetId),
  ]);
}

/**
 * Deletes an inventory item from Supabase `inventory_items` and verifies the row was actually removed
 * (catching silent 0-row RLS rejections and retrying once after detaching child references on FK errors).
 */
export async function deleteInventoryItemFromSupabase(
  itemId: string,
  enableSupabaseSync = false,
  skuFallback?: string
): Promise<SupabaseSyncStatus> {
  if (!enableSupabaseSync || !isSupabaseConfigured || !supabase) {
    return { mode: 'local', synced: true };
  }

  try {
    let resolvedId: string | null = isUuid(itemId) ? itemId : null;
    if (!resolvedId && skuFallback) {
      const { data: foundBySku, error: findErr } = await supabase
        .from('inventory_items')
        .select('id')
        .eq('sku', skuFallback)
        .maybeSingle();
      if (findErr) {
        return { mode: 'supabase', synced: false, error: findErr.message };
      }
      if (!foundBySku?.id) {
        return { mode: 'supabase', synced: true };
      }
      resolvedId = String(foundBySku.id);
    }

    if (!resolvedId) {
      return { mode: 'supabase', synced: true };
    }

    let { data, error } = await supabase
      .from('inventory_items')
      .delete()
      .eq('id', resolvedId)
      .select('id');

    if (error && isInventoryForeignKeyError(error.message, error.code)) {
      await detachInventoryReferencesInSupabase(resolvedId);
      const retry = await supabase
        .from('inventory_items')
        .delete()
        .eq('id', resolvedId)
        .select('id');
      data = retry.data;
      error = retry.error;
    }

    if (error) {
      return {
        mode: 'supabase',
        synced: false,
        error: formatInventoryDeleteErrorMessage(error.message, error.code),
      };
    }

    if (!data || data.length === 0) {
      const { data: stillExists, error: verifyErr } = await supabase
        .from('inventory_items')
        .select('id')
        .eq('id', resolvedId)
        .maybeSingle();
      if (verifyErr) return { mode: 'supabase', synced: false, error: verifyErr.message };
      if (stillExists?.id) {
        return {
          mode: 'supabase',
          synced: false,
          error:
            'Item tidak terhapus di Supabase (periksa hak akses Owner/Manager atau kebijakan RLS).',
        };
      }
    }

    return { mode: 'supabase', synced: true, id: resolvedId };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error: err instanceof Error ? err.message : 'Gagal menghapus item inventori di Supabase.',
    };
  }
}

/**
 * Persists a supplier purchase / operational expense to Supabase:
 * 1. Inserts header into `purchases`
 * 2. Inserts line items into `purchase_items`
 * 3. Updates `current_stock` and `last_purchase_price` in `inventory_items`
 */
export async function persistPurchaseToSupabase(params: {
  purchase: PurchaseRecord;
  purchasedById: string;
  updatedInventoryItems: InventoryItem[];
  enableSupabaseSync?: boolean;
}): Promise<SupabaseSyncStatus> {
  if (!params.enableSupabaseSync || !isSupabaseConfigured || !supabase) {
    return { mode: 'local', synced: true };
  }

  try {
    const { purchase, purchasedById, updatedInventoryItems } = params;
    const notesWithConversions = encodePurchaseNotesPreservingConversions(purchase);
    const notesWithMeta = encodePurchaseNotesWithMeta(purchase);
    const corePurchasePayload = {
      expense_category: purchase.expense_category,
      supplier_name: purchase.supplier_name,
      invoice_number: purchase.invoice_number,
      total_cost: purchase.total_cost,
      payment_method: purchase.payment_method ?? 'transfer',
      notes: notesWithMeta,
      purchased_by: isUuid(purchasedById) ? purchasedById : null,
      purchased_by_name: purchase.purchased_by_name,
      purchase_date: purchase.purchase_date,
    };
    const tempoPurchasePayload = {
      ...corePurchasePayload,
      payee_type: purchase.payee_type ?? 'supplier',
      payment_term: purchase.payment_term ?? 'cash_immediate',
      payment_status: purchase.payment_status ?? 'paid',
      due_date: purchase.due_date ?? null,
      paid_at: purchase.paid_at ?? null,
      paid_by_name: purchase.paid_by_name ?? null,
      settlement_payment_method: purchase.settlement_payment_method ?? null,
      settlement_notes: purchase.settlement_notes ?? '',
    };
    const fullPurchasePayload = {
      ...tempoPurchasePayload,
      notes: notesWithConversions,
      payment_source: purchase.payment_source ?? 'kas_cafe',
    };

    let usedCoreFallback = false;
    let { data: insertedPurchase, error: purchaseError } = await supabase
      .from('purchases')
      .insert(fullPurchasePayload)
      .select('id')
      .single();

    if (purchaseError && isMissingColumnError(purchaseError.message)) {
      usedCoreFallback = true;
      const tempoRes = await supabase
        .from('purchases')
        .insert(tempoPurchasePayload)
        .select('id')
        .single();
      insertedPurchase = tempoRes.data;
      purchaseError = tempoRes.error;
    }

    if (purchaseError && isMissingColumnError(purchaseError.message)) {
      usedCoreFallback = true;
      const fallbackRes = await supabase
        .from('purchases')
        .insert(corePurchasePayload)
        .select('id')
        .single();
      insertedPurchase = fallbackRes.data;
      purchaseError = fallbackRes.error;
    }

    if (purchaseError || !insertedPurchase) {
      return {
        mode: 'supabase',
        synced: false,
        error: purchaseError?.message || 'Gagal menyimpan header pembelian.',
      };
    }

    const lineRows = purchase.items.map((line) => ({
      purchase_id: insertedPurchase.id,
      inventory_item_id: isUuid(line.inventory_item_id) ? line.inventory_item_id : null,
      item_name: line.item_name,
      unit: line.unit,
      quantity: line.quantity,
      unit_price: line.unit_price,
    }));

    const persistedPurchaseId = insertedPurchase?.id ? String(insertedPurchase.id) : undefined;

    if (lineRows.length > 0 && persistedPurchaseId) {
      const { error: lineError } = await supabase.from('purchase_items').insert(lineRows);
      if (lineError) {
        return {
          mode: 'supabase',
          synced: false,
          id: persistedPurchaseId,
          error: lineError.message,
        };
      }
    }

    const stockUpdateResults = await Promise.all(
      updatedInventoryItems.map((inv) => {
        const patch = {
          current_stock: inv.current_stock,
          last_purchase_price: inv.last_purchase_price,
          updated_at: inv.updated_at,
        };
        if (isUuid(inv.id)) {
          return supabase!.from('inventory_items').update(patch).eq('id', inv.id);
        }
        return supabase!.from('inventory_items').update(patch).eq('sku', inv.sku);
      })
    );

    const failedStock = stockUpdateResults.find((res) => res.error);
    if (failedStock?.error) {
      return {
        mode: 'supabase',
        synced: false,
        id: persistedPurchaseId,
        error: `Pembelian tersimpan, tetapi gagal memperbarui stok inventori: ${failedStock.error.message}`,
      };
    }

    return {
      mode: 'supabase',
      synced: Boolean(persistedPurchaseId),
      usedCoreFallback,
      id: persistedPurchaseId,
    };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error: err instanceof Error ? err.message : 'Gagal menyimpan transaksi pembelian ke Supabase.',
    };
  }
}

/**
 * Updates an existing purchase header + replaces its line items in Supabase,
 * and updates any affected inventory rows.
 */
export async function updatePurchaseInSupabase(params: {
  purchase: PurchaseRecord;
  updatedInventoryItems: InventoryItem[];
  enableSupabaseSync?: boolean;
}): Promise<SupabaseSyncStatus> {
  if (!params.enableSupabaseSync || !isSupabaseConfigured || !supabase) {
    return { mode: 'local', synced: true };
  }

  try {
    const { purchase, updatedInventoryItems } = params;
    let usedCoreFallback = false;
    if (isUuid(purchase.id)) {
      const notesWithConversions = encodePurchaseNotesPreservingConversions(purchase);
      const notesWithMeta = encodePurchaseNotesWithMeta(purchase);
      const coreHeaderPatch = {
        expense_category: purchase.expense_category,
        supplier_name: purchase.supplier_name,
        invoice_number: purchase.invoice_number,
        total_cost: purchase.total_cost,
        payment_method: purchase.payment_method ?? 'transfer',
        notes: notesWithMeta,
        purchase_date: purchase.purchase_date,
      };
      const tempoHeaderPatch = {
        ...coreHeaderPatch,
        payee_type: purchase.payee_type ?? 'supplier',
        payment_term: purchase.payment_term ?? 'cash_immediate',
        payment_status: purchase.payment_status ?? 'paid',
        due_date: purchase.due_date ?? null,
        paid_at: purchase.paid_at ?? null,
        paid_by_name: purchase.paid_by_name ?? null,
        settlement_payment_method: purchase.settlement_payment_method ?? null,
        settlement_notes: purchase.settlement_notes ?? '',
      };
      const fullHeaderPatch = {
        ...tempoHeaderPatch,
        notes: notesWithConversions,
        payment_source: purchase.payment_source ?? 'kas_cafe',
      };

      let { error: hdrError } = await supabase
        .from('purchases')
        .update(fullHeaderPatch)
        .eq('id', purchase.id);

      if (hdrError && isMissingColumnError(hdrError.message)) {
        usedCoreFallback = true;
        const tempoRes = await supabase
          .from('purchases')
          .update(tempoHeaderPatch)
          .eq('id', purchase.id);
        hdrError = tempoRes.error;
      }

      if (hdrError && isMissingColumnError(hdrError.message)) {
        usedCoreFallback = true;
        const fallbackRes = await supabase
          .from('purchases')
          .update(coreHeaderPatch)
          .eq('id', purchase.id);
        hdrError = fallbackRes.error;
      }

      if (hdrError) {
        return { mode: 'supabase', synced: false, error: hdrError.message };
      }

      await supabase.from('purchase_items').delete().eq('purchase_id', purchase.id);
      const lineRows = purchase.items.map((line) => ({
        purchase_id: purchase.id,
        inventory_item_id: isUuid(line.inventory_item_id) ? line.inventory_item_id : null,
        item_name: line.item_name,
        unit: line.unit,
        quantity: line.quantity,
        unit_price: line.unit_price,
      }));
      if (lineRows.length > 0) {
        const { error: lineError } = await supabase.from('purchase_items').insert(lineRows);
        if (lineError) {
          return { mode: 'supabase', synced: false, error: lineError.message };
        }
      }
    }

    if (updatedInventoryItems.length > 0) {
      await Promise.all(
        updatedInventoryItems.map((inv) => {
          const patch = {
            unit: inv.unit,
            current_stock: inv.current_stock,
            min_stock_threshold: inv.min_stock_threshold,
            last_purchase_price: inv.last_purchase_price,
            updated_at: inv.updated_at,
          };
          if (isUuid(inv.id)) {
            return supabase!.from('inventory_items').update(patch).eq('id', inv.id);
          }
          return supabase!.from('inventory_items').update(patch).eq('sku', inv.sku);
        })
      );
    }

    return { mode: 'supabase', synced: true, usedCoreFallback, id: purchase.id };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error: err instanceof Error ? err.message : 'Gagal memperbarui data pembelian di Supabase.',
    };
  }
}

/**
 * Updates only the Tempo payment status & settlement fields on a purchase row in Supabase.
 * Automatically embeds metadata in `notes` if newer columns are not yet migrated.
 */
export async function updatePurchasePaymentStatusInSupabase(
  purchase: PurchaseRecord,
  enableSupabaseSync = false
): Promise<SupabaseSyncStatus> {
  if (!enableSupabaseSync || !isSupabaseConfigured || !supabase) {
    return { mode: 'local', synced: true };
  }
  if (!isUuid(purchase.id)) {
    return { mode: 'local', synced: true };
  }

  try {
    const cleanNotes = encodePurchaseNotesPreservingConversions(purchase);
    const notesWithMeta = encodePurchaseNotesWithMeta(purchase);
    const tempoPatch = {
      payment_term: purchase.payment_term ?? 'tempo',
      payment_status: purchase.payment_status ?? 'unpaid',
      payment_method: purchase.payment_method ?? 'transfer',
      due_date: purchase.due_date ?? null,
      paid_at: purchase.paid_at ?? null,
      paid_by_name: purchase.paid_by_name ?? null,
      settlement_payment_method: purchase.settlement_payment_method ?? null,
      settlement_notes: purchase.settlement_notes ?? '',
      notes: notesWithMeta,
    };
    const fullPatch = {
      ...tempoPatch,
      notes: cleanNotes,
      payment_source: purchase.payment_source ?? 'kas_cafe',
    };

    let usedCoreFallback = false;
    let { error } = await supabase.from('purchases').update(fullPatch).eq('id', purchase.id);
    if (error && isMissingColumnError(error.message)) {
      usedCoreFallback = true;
      const tempoRes = await supabase.from('purchases').update(tempoPatch).eq('id', purchase.id);
      error = tempoRes.error;
    }
    if (error && isMissingColumnError(error.message)) {
      usedCoreFallback = true;
      const { error: fallbackError } = await supabase
        .from('purchases')
        .update({
          payment_method: purchase.payment_method ?? 'transfer',
          notes: notesWithMeta,
        })
        .eq('id', purchase.id);
      if (fallbackError) {
        return { mode: 'supabase', synced: false, error: fallbackError.message };
      }
      return { mode: 'supabase', synced: true, usedCoreFallback: true, id: purchase.id };
    }
    if (error) {
      return { mode: 'supabase', synced: false, error: error.message };
    }
    return { mode: 'supabase', synced: true, usedCoreFallback, id: purchase.id };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error: err instanceof Error ? err.message : 'Gagal memperbarui status pembayaran tempo.',
    };
  }
}

/**
 * Deletes a purchase from Supabase (cascading `purchase_items`) and updates any adjusted inventory rows.
 */
export async function deletePurchaseFromSupabase(params: {
  purchaseId: string;
  invoiceNumber?: string;
  updatedInventoryItems: InventoryItem[];
  enableSupabaseSync?: boolean;
}): Promise<SupabaseSyncStatus> {
  if (!params.enableSupabaseSync || !isSupabaseConfigured || !supabase) {
    return { mode: 'local', synced: true };
  }

  try {
    if (isUuid(params.purchaseId)) {
      const { error } = await supabase.from('purchases').delete().eq('id', params.purchaseId);
      if (error) {
        return { mode: 'supabase', synced: false, error: error.message };
      }
    } else if (params.invoiceNumber) {
      // Legacy records (non-UUID id) fall back to invoice number. `invoice_number` is not a
      // unique key in the database, so only delete when exactly one row matches — otherwise a
      // single delete action could erase several purchases at once.
      const normalizedInvoice = params.invoiceNumber.trim();
      const { data: matches, error: matchError } = await supabase
        .from('purchases')
        .select('id')
        .eq('invoice_number', normalizedInvoice);
      if (matchError) {
        return { mode: 'supabase', synced: false, error: matchError.message };
      }
      const matchedIds = (matches ?? [])
        .map((row) => (row as { id?: string }).id)
        .filter((id): id is string => Boolean(id));
      if (matchedIds.length > 1) {
        return {
          mode: 'supabase',
          synced: false,
          error: `Nomor nota "${normalizedInvoice}" dipakai oleh ${matchedIds.length} pembelian. Hapus manual agar tidak ada data lain yang ikut terhapus.`,
        };
      }
      if (matchedIds.length === 1) {
        const { error } = await supabase.from('purchases').delete().eq('id', matchedIds[0]);
        if (error) {
          return { mode: 'supabase', synced: false, error: error.message };
        }
      }
    }

    if (params.updatedInventoryItems.length > 0) {
      await Promise.all(
        params.updatedInventoryItems.map((inv) => {
          const patch = {
            current_stock: inv.current_stock,
            updated_at: inv.updated_at,
          };
          if (isUuid(inv.id)) {
            return supabase!.from('inventory_items').update(patch).eq('id', inv.id);
          }
          return supabase!.from('inventory_items').update(patch).eq('sku', inv.sku);
        })
      );
    }

    return { mode: 'supabase', synced: true };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error: err instanceof Error ? err.message : 'Gagal menghapus data pembelian di Supabase.',
    };
  }
}

/**
 * Pure helper: checks whether two menu recipe lists differ in effective
 * (inventory_item_id, quantity_needed) pairs so editing a menu's selling_price,
 * name, or photo NEVER triggers unnecessary writes to `menu_recipes`.
 */
export function haveMenuRecipesChanged(
  prevRecipes: MenuRecipeItem[] | undefined,
  nextRecipes: MenuRecipeItem[] | undefined
): boolean {
  const normalize = (list: MenuRecipeItem[] | undefined): Map<string, number> => {
    const map = new Map<string, number>();
    if (!Array.isArray(list)) return map;
    for (const r of list) {
      const itemId = String(r.inventory_item_id ?? '').trim();
      const qty = Math.round((Number(r.quantity_needed) || 0) * 10000) / 10000;
      if (!itemId || qty <= 0) continue;
      map.set(itemId, qty);
    }
    return map;
  };

  const prevMap = normalize(prevRecipes);
  const nextMap = normalize(nextRecipes);
  if (prevMap.size !== nextMap.size) return true;
  for (const [itemId, qty] of prevMap.entries()) {
    if (nextMap.get(itemId) !== qty) return true;
  }
  return false;
}

/**
 * `menus.image_url` must stay small. Legacy rows stored multi-megabyte base64
 * photos, which made `select('*')` hit Postgres' statement timeout (HTTP 500
 * 57014) and made Realtime drop `menus` UPDATE events. Both failures stop price
 * changes from reaching other devices.
 */
export const MAX_DB_INLINE_IMAGE_CHARS = 64_000;

/**
 * Pure helper: true when an inline base64 photo is too large to be stored in
 * `menus.image_url`. Such photos stay on the local device only (the UI already
 * warns the user) so they can never bloat the catalog or break cross-device sync.
 */
export function shouldOmitMenuImageFromDb(imageUrl: string | undefined | null): boolean {
  if (typeof imageUrl !== 'string') return false;
  return imageUrl.startsWith('data:') && imageUrl.length > MAX_DB_INLINE_IMAGE_CHARS;
}

/**
 * Pure helper: builds progressive fallback payloads for `menus` writes.
 * On UPDATE, omits `category_id` if the local value is not a valid UUID so we
 * never wipe a valid remote `category_id` to `null` or violate NOT NULL constraints.
 */
export function buildMenuSupabasePayloads(
  menu: MenuItem,
  isInsert: boolean
): {
  fullPayload: Record<string, unknown>;
  withoutVisualTonePayload: Record<string, unknown>;
  corePayload: Record<string, unknown>;
} {
  const categoryFragment: Record<string, unknown> = isUuid(menu.category_id)
    ? { category_id: menu.category_id }
    : isInsert
      ? { category_id: null }
      : {};

  const corePayload: Record<string, unknown> = {
    ...categoryFragment,
    name: menu.name,
    selling_price: menu.selling_price,
    is_available: menu.is_available,
  };

  // Never write a multi-megabyte base64 photo to the database. Keeping the
  // column untouched is safer than writing `null`, so an already-stored cloud
  // URL is not erased when the local device holds a local-only fallback photo.
  const imageFragment: Record<string, unknown> = shouldOmitMenuImageFromDb(menu.image_url)
    ? {}
    : { image_url: menu.image_url ?? null };

  const withoutVisualTonePayload: Record<string, unknown> = {
    ...corePayload,
    description: menu.description,
    ...imageFragment,
  };

  const fullPayload: Record<string, unknown> = {
    ...withoutVisualTonePayload,
    visual_tone: menu.visual_tone,
  };

  return { fullPayload, withoutVisualTonePayload, corePayload };
}

export interface ExistingMenuRecipeDbRow {
  id: string;
  inventory_item_id: string;
  quantity_needed: number;
}

export interface MenuRecipeSyncDiff {
  toUpdate: Array<{ id: string; inventory_item_id: string; quantity_needed: number }>;
  toInsert: Array<{ menu_id: string; inventory_item_id: string; quantity_needed: number }>;
  toDeleteIds: string[];
}

/**
 * Pure helper: computes a non-destructive diff (UPDATE changed qty, INSERT added,
 * DELETE only removed/duplicate rows) so `menu_recipes` is NEVER blindly wiped before insert.
 */
export function diffMenuRecipesForSync(
  menuId: string,
  existingRows: ExistingMenuRecipeDbRow[],
  targetRecipes: MenuRecipeItem[]
): MenuRecipeSyncDiff {
  const targetByItem = new Map<string, number>();
  for (const r of targetRecipes) {
    const itemId = String(r.inventory_item_id ?? '').trim();
    const qty = Number(r.quantity_needed) || 0;
    if (!itemId || !isUuid(itemId) || qty <= 0) continue;
    targetByItem.set(itemId, qty);
  }

  const keptExistingByItem = new Map<string, ExistingMenuRecipeDbRow>();
  const toDeleteIds: string[] = [];

  for (const row of existingRows) {
    const itemId = String(row.inventory_item_id ?? '').trim();
    if (!targetByItem.has(itemId) || keptExistingByItem.has(itemId)) {
      toDeleteIds.push(String(row.id));
    } else {
      keptExistingByItem.set(itemId, row);
    }
  }

  const toUpdate: MenuRecipeSyncDiff['toUpdate'] = [];
  const toInsert: MenuRecipeSyncDiff['toInsert'] = [];

  for (const [itemId, targetQty] of targetByItem.entries()) {
    const existing = keptExistingByItem.get(itemId);
    if (existing) {
      const existingQty = Math.round((Number(existing.quantity_needed) || 0) * 10000) / 10000;
      const normalizedTarget = Math.round(targetQty * 10000) / 10000;
      if (existingQty !== normalizedTarget) {
        toUpdate.push({
          id: String(existing.id),
          inventory_item_id: itemId,
          quantity_needed: targetQty,
        });
      }
    } else {
      toInsert.push({
        menu_id: menuId,
        inventory_item_id: itemId,
        quantity_needed: targetQty,
      });
    }
  }

  return { toUpdate, toInsert, toDeleteIds };
}

/**
 * Pure helper: verifies that a row returned by Supabase INSERT/UPDATE actually persisted
 * the requested `selling_price` (catches triggers, stale mocks, or mismatched column updates).
 */
export function verifyPersistedMenuPrice(
  row: Record<string, unknown> | null | undefined,
  expectedSellingPrice: number
): boolean {
  if (!row || !row.id) return false;
  if (!('selling_price' in row) || row.selling_price === null || row.selling_price === undefined) {
    // Older mocked/custom responses that only return `id` remain accepted
    return true;
  }
  const returnedPrice = Number(row.selling_price);
  if (!Number.isFinite(returnedPrice)) return false;
  return Math.abs(returnedPrice - Number(expectedSellingPrice)) < 0.01;
}

/**
 * Pure helper: verifies the menu photo URL was actually persisted. Catches
 * outdated schemas (missing `image_url` column) and silent column fallbacks
 * that previously made uploaded photos disappear after a reload.
 */
export function verifyPersistedMenuImage(
  row: Record<string, unknown> | null | undefined,
  expectedImageUrl: string | undefined | null
): boolean {
  const expected = (expectedImageUrl ?? '').trim();
  if (!expected) return true; // No photo expected: nothing to verify
  // Oversized inline photos are intentionally local-only (never written to the
  // database), so there is nothing to verify and the menu save must not fail.
  if (shouldOmitMenuImageFromDb(expected)) return true;
  if (!row) return false;
  if (!('image_url' in row)) return false;
  const actual = typeof row.image_url === 'string' ? row.image_url.trim() : '';
  return actual === expected;
}

/**
 * Persists a menu creation or update to Supabase `menus` with affected-row +
 * persisted-price verification (catching silent 0-row RLS rejections), optional
 * `update_menu_item_atomic` RPC fallback, and progressive fallback if optional
 * columns (`visual_tone`, `description`, `image_url`) are absent.
 */
export async function upsertMenuItemToSupabase(
  menu: MenuItem,
  isNew: boolean,
  enableSupabaseSync = false,
  previousName?: string
): Promise<SupabaseSyncStatus> {
  if (!enableSupabaseSync || !isSupabaseConfigured || !supabase) {
    return { mode: 'local', synced: true };
  }

  try {
    let targetId = isUuid(menu.id) ? menu.id : null;
    let effectiveIsInsert = isNew;
    const lookupNames = Array.from(
      new Set(
        [previousName?.trim(), menu.name.trim()].filter((n): n is string => Boolean(n))
      )
    );

    // On edit of a non-UUID local menu ID, locate the real remote menu row by previousName / name first
    // so we update the existing menu instead of inserting a duplicate.
    if (!isNew && !targetId) {
      for (const candidateName of lookupNames) {
        const { data: matchedByName } = await supabase
          .from('menus')
          .select('id')
          .ilike('name', candidateName)
          .limit(1)
          .maybeSingle();
        if (matchedByName?.id && isUuid(String(matchedByName.id))) {
          targetId = String(matchedByName.id);
          break;
        }
      }
      if (!targetId) {
        effectiveIsInsert = true;
      }
    }

    const { fullPayload, withoutVisualTonePayload, corePayload } = buildMenuSupabasePayloads(
      menu,
      effectiveIsInsert
    );

    const confirmPersistedWithFreshRead = async (
      savedId: string
    ): Promise<SupabaseSyncStatus> => {
      try {
        const { data: readBack, error: readErr } = menu.image_url
          ? await supabase!
              .from('menus')
              .select('id, selling_price, image_url')
              .eq('id', savedId)
              .maybeSingle()
          : await supabase!
              .from('menus')
              .select('id, selling_price')
              .eq('id', savedId)
              .maybeSingle();
        if (readErr) {
          if (menu.image_url && isMissingColumnError(readErr.message)) {
            return {
              mode: 'supabase',
              synced: false,
              error:
                'Kolom image_url belum ada di tabel menus, sehingga foto menu tidak tersimpan. Jalankan supabase/schema_full_brewflow.sql (ALTER TABLE menus ADD COLUMN IF NOT EXISTS image_url text) lalu unggah ulang foto.',
            };
          }
          return {
            mode: 'supabase',
            synced: false,
            error: `Verifikasi baca ulang tabel menus gagal (${readErr.message}). Periksa kebijakan SELECT/RLS di Supabase.`,
          };
        }
        if (!readBack) {
          return {
            mode: 'supabase',
            synced: false,
            error:
              'Verifikasi ulang database gagal: baris menu tidak terbaca kembali setelah disimpan. Periksa kebijakan SELECT/RLS tabel menus di Supabase.',
          };
        }
        if (!verifyPersistedMenuPrice(readBack as Record<string, unknown>, menu.selling_price)) {
          return {
            mode: 'supabase',
            synced: false,
            error: `Verifikasi ulang database gagal: harga di tabel menus masih ${Number(
              (readBack as Record<string, unknown>).selling_price
            )} (bukan ${menu.selling_price}). Periksa trigger/RLS tabel menus di Supabase.`,
          };
        }
        if (
          !verifyPersistedMenuImage(
            readBack as Record<string, unknown>,
            menu.image_url
          )
        ) {
          return {
            mode: 'supabase',
            synced: false,
            error:
              'Foto menu gagal tersimpan permanen (kolom image_url kosong atau berbeda setelah baca ulang). Pastikan bucket menu-images sudah dibuat dan kolom image_url ada di tabel menus.',
          };
        }
      } catch (readEx) {
        return {
          mode: 'supabase',
          synced: false,
          error:
            readEx instanceof Error
              ? `Gagal memverifikasi ulang harga di database: ${readEx.message}`
              : 'Gagal memverifikasi ulang harga di database.',
        };
      }
      return { mode: 'supabase', synced: true, id: savedId };
    };

    const tryAtomicUpdateRpc = async (
      idToUpdate: string,
      payload: Record<string, unknown>
    ): Promise<SupabaseSyncStatus | null> => {
      try {
        const { data, error } = await supabase!.rpc('update_menu_item_atomic', {
          p_id: idToUpdate,
          p_payload: payload,
        });
        if (error) {
          const code = String(error.code ?? '');
          // RPC not deployed yet -> ignore and let caller report exact direct-update error
          if (code === 'PGRST202' || code === '42883') return null;
          return { mode: 'supabase', synced: false, error: error.message };
        }
        if (data && typeof data === 'object') {
          const resObj = data as {
            ok?: boolean;
            id?: string;
            selling_price?: number;
            error?: string;
          };
          if (resObj.ok && resObj.id) {
            if (!verifyPersistedMenuPrice(resObj as Record<string, unknown>, menu.selling_price)) {
              return {
                mode: 'supabase',
                synced: false,
                error:
                  'Database mengembalikan harga berbeda setelah simpan. Periksa trigger/kolom tabel menus di Supabase.',
              };
            }
            return await confirmPersistedWithFreshRead(String(resObj.id));
          }
          if (resObj.error) {
            return { mode: 'supabase', synced: false, error: resObj.error };
          }
        }
        return null;
      } catch {
        return null;
      }
    };

    const attemptWrite = async (payload: Record<string, unknown>): Promise<SupabaseSyncStatus> => {
      if (effectiveIsInsert || !targetId) {
        const { data, error } = await supabase!
          .from('menus')
          .insert(payload)
          .select('id, selling_price')
          .single();
        if (error) return { mode: 'supabase', synced: false, error: error.message };
        if (!data?.id) {
          return {
            mode: 'supabase',
            synced: false,
            error: 'Menu gagal disimpan ke database (tidak ada baris yang dikembalikan).',
          };
        }
        if (!verifyPersistedMenuPrice(data as Record<string, unknown>, menu.selling_price)) {
          return {
            mode: 'supabase',
            synced: false,
            error: 'Harga jual yang tersimpan di database tidak sesuai. Silakan coba lagi.',
          };
        }
        return await confirmPersistedWithFreshRead(String(data.id));
      }

      const { data: updatedRows, error } = await supabase!
        .from('menus')
        .update(payload)
        .eq('id', targetId)
        .select('id, selling_price');

      if (error) {
        if (!isMissingColumnError(error.message)) {
          const rpcFallback = await tryAtomicUpdateRpc(targetId, payload);
          if (rpcFallback) return rpcFallback;
        }
        return { mode: 'supabase', synced: false, error: error.message };
      }
      if (Array.isArray(updatedRows) && updatedRows.length > 0) {
        const savedRow = updatedRows[0] as Record<string, unknown>;
        if (!verifyPersistedMenuPrice(savedRow, menu.selling_price)) {
          return {
            mode: 'supabase',
            synced: false,
            error:
              'Database tidak menyimpan harga baru (harga yang kembali berbeda). Periksa trigger/aturan tabel menus.',
          };
        }
        return await confirmPersistedWithFreshRead(String(savedRow.id));
      }

      // 0 rows affected: first try atomic RPC fallback (handles strict/legacy RLS cleanly)
      const rpcFallback = await tryAtomicUpdateRpc(targetId, payload);
      if (rpcFallback) return rpcFallback;

      // Verify whether row exists (RLS block) or ID was stale
      const { data: existingRow } = await supabase!
        .from('menus')
        .select('id')
        .eq('id', targetId)
        .maybeSingle();

      if (existingRow?.id) {
        return {
          mode: 'supabase',
          synced: false,
          error:
            'Perubahan harga/menu ditolak oleh kebijakan akses database (RLS). Pastikan akun login adalah Owner/Manager aktif dan kebijakan UPDATE tabel menus sudah dijalankan di Supabase.',
        };
      }

      // Stale ID: try finding by previousName / exact name (case-insensitive)
      let matchedId: string | null = null;
      for (const candidateName of lookupNames) {
        const { data: matchedByName } = await supabase!
          .from('menus')
          .select('id')
          .ilike('name', candidateName)
          .limit(1)
          .maybeSingle();
        if (matchedByName?.id) {
          matchedId = String(matchedByName.id);
          break;
        }
      }

      if (matchedId) {
        const { data: retryRows, error: retryErr } = await supabase!
          .from('menus')
          .update(payload)
          .eq('id', matchedId)
          .select('id, selling_price');
        if (retryErr) return { mode: 'supabase', synced: false, error: retryErr.message };
        if (Array.isArray(retryRows) && retryRows.length > 0) {
          const savedRow = retryRows[0] as Record<string, unknown>;
          if (!verifyPersistedMenuPrice(savedRow, menu.selling_price)) {
            return {
              mode: 'supabase',
              synced: false,
              error: 'Database tidak menyimpan harga baru. Silakan muat ulang halaman.',
            };
          }
          return await confirmPersistedWithFreshRead(String(savedRow.id));
        }
        const retryRpc = await tryAtomicUpdateRpc(matchedId, payload);
        if (retryRpc) return retryRpc;
        return {
          mode: 'supabase',
          synced: false,
          error:
            'Perubahan harga/menu ditolak oleh kebijakan akses database (RLS) pada tabel menus.',
        };
      }

      return {
        mode: 'supabase',
        synced: false,
        error: 'Menu tidak ditemukan di database Supabase. Silakan muat ulang halaman lalu coba lagi.',
      };
    };

    const primaryRes = await attemptWrite(fullPayload);
    if (!primaryRes.synced && isMissingColumnError(primaryRes.error)) {
      const secondaryRes = await attemptWrite(withoutVisualTonePayload);
      if (!secondaryRes.synced && isMissingColumnError(secondaryRes.error)) {
        return await attemptWrite(corePayload);
      }
      return secondaryRes;
    }
    return primaryRes;
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error: err instanceof Error ? err.message : 'Gagal menyimpan data menu ke Supabase.',
    };
  }
}

export function isMenuForeignKeyError(message: string | null | undefined, code?: string): boolean {
  if (code === '23503') return true;
  if (!message) return false;
  const lower = message.toLowerCase();
  return lower.includes('foreign key constraint') || lower.includes('23503');
}

export function formatMenuDeleteErrorMessage(
  message: string | null | undefined,
  code?: string
): string {
  if (isMenuForeignKeyError(message, code)) {
    return 'Menu ini sudah dipakai di riwayat transaksi sehingga relasi database menahannya. Jalankan supabase/fix_menu_delete_rls.sql di Supabase SQL Editor lalu hapus lagi. Riwayat order tetap aman.';
  }
  return message || 'Gagal menghapus menu di Supabase.';
}

/**
 * Removes child rows that block deleting a menu.
 *
 * `order_items` keeps its own snapshot (menu_name, unit_price, unit_hpp,
 * subtotal), so nulling `menu_id` preserves sales history. Recipes are deleted
 * because they cascade anyway on a healthy schema.
 */
async function detachMenuReferencesInSupabase(targetId: string): Promise<void> {
  if (!supabase || !isUuid(targetId)) return;
  await Promise.allSettled([
    supabase.from('order_items').update({ menu_id: null }).eq('menu_id', targetId),
    supabase.from('menu_recipes').delete().eq('menu_id', targetId),
  ]);
}

/**
 * Deletes a menu from Supabase `menus`.
 *
 * A plain `.delete()` can silently affect 0 rows when RLS blocks it, which made
 * deleted menus reappear on the next poll. This helper:
 *   - resolves non-UUID local seed ids by menu name,
 *   - detaches order history references on FK errors and retries,
 *   - verifies that a row was really deleted,
 *   - falls back to the `delete_menu_atomic` RPC (SECURITY DEFINER) which
 *     returns an explicit error instead of pretending success.
 */
export async function deleteMenuItemFromSupabase(
  menuId: string,
  enableSupabaseSync = false,
  menuName?: string
): Promise<SupabaseSyncStatus> {
  if (!enableSupabaseSync || !isSupabaseConfigured || !supabase) {
    return { mode: 'local', synced: true };
  }

  try {
    let targetId = isUuid(menuId) ? menuId : null;

    // Demo/seed menus use ids like `menu-80s-espresso`. Deleting them used to
    // be local-only, so the next poll re-added the Supabase row.
    if (!targetId && menuName?.trim()) {
      const { data: matched, error: matchError } = await supabase
        .from('menus')
        .select('id')
        .ilike('name', menuName.trim())
        .limit(1)
        .maybeSingle();
      if (matchError) {
        return { mode: 'supabase', synced: false, error: matchError.message };
      }
      if (matched?.id && isUuid(String(matched.id))) {
        targetId = String(matched.id);
      }
    }

    // Nothing in the cloud: this is a purely local menu, deletion is complete.
    if (!targetId) {
      return { mode: 'local', synced: true };
    }

    const id = targetId;
    const client = supabase;
    const runDelete = async () =>
      client.from('menus').delete().eq('id', id).select('id');

    let deleteResult = await runDelete();

    // Old databases still have `order_items.menu_id ... ON DELETE NO ACTION`.
    // Detach the historical references once, then retry the delete.
    if (deleteResult.error && isMenuForeignKeyError(deleteResult.error.message, deleteResult.error.code)) {
      await detachMenuReferencesInSupabase(id);
      deleteResult = await runDelete();
    }

    if (deleteResult.error) {
      return {
        mode: 'supabase',
        synced: false,
        error: formatMenuDeleteErrorMessage(
          deleteResult.error.message,
          deleteResult.error.code
        ),
      };
    }

    const deletedRows = deleteResult.data;
    if (Array.isArray(deletedRows) && deletedRows.length > 0) {
      return { mode: 'supabase', synced: true };
    }

    // 0 rows affected: either RLS blocked the delete, or the row was already
    // gone. Check once, then use the atomic RPC for a deterministic result.
    const { data: stillThere } = await supabase
      .from('menus')
      .select('id')
      .eq('id', id)
      .maybeSingle();
    if (!stillThere) {
      return { mode: 'supabase', synced: true };
    }

    const { data: rpcData, error: rpcError } = await supabase.rpc('delete_menu_atomic', {
      p_id: id,
    });
    if (rpcError) {
      return {
        mode: 'supabase',
        synced: false,
        error: `Database menolak hapus menu (${rpcError.message}). Jalankan supabase/fix_menu_delete_rls.sql lalu coba lagi.`,
      };
    }

    const result = (rpcData ?? {}) as { ok?: boolean; error?: string };
    if (result.ok) {
      return { mode: 'supabase', synced: true };
    }
    return {
      mode: 'supabase',
      synced: false,
      error:
        result.error ||
        'Menu tidak terhapus di database. Periksa policy RLS tabel menus (lihat supabase/fix_menu_delete_rls.sql).',
    };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error: err instanceof Error ? err.message : 'Gagal menghapus menu di Supabase.',
    };
  }
}

// Per-menu serialization queue so rapid recipe edits never race or wipe `menu_recipes`.
const menuRecipeSyncQueues = new Map<string, Promise<SupabaseSyncStatus>>();

/**
 * Safely synchronizes a menu's BOM recipes to Supabase `menu_recipes` using
 * serialized non-destructive diff updates (UPDATE changed qty -> INSERT new -> DELETE only removed).
 * Never executes a blind `DELETE ALL` before `INSERT`.
 */
export async function syncMenuRecipesToSupabase(
  menuId: string,
  recipes: MenuRecipeItem[],
  enableSupabaseSync = false,
  menuName?: string
): Promise<SupabaseSyncStatus> {
  if (!enableSupabaseSync || !isSupabaseConfigured || !supabase) {
    return { mode: 'local', synced: true };
  }

  let resolvedMenuId = isUuid(menuId) ? menuId : null;
  if (!resolvedMenuId && menuName?.trim()) {
    try {
      const { data: matchedMenu } = await supabase
        .from('menus')
        .select('id')
        .ilike('name', menuName.trim())
        .limit(1)
        .maybeSingle();
      if (matchedMenu?.id && isUuid(String(matchedMenu.id))) {
        resolvedMenuId = String(matchedMenu.id);
      }
    } catch {
      // Handled below as unsynced error
    }
  }

  if (!resolvedMenuId) {
    return {
      mode: 'supabase',
      synced: false,
      error:
        'Resep HPP belum dapat disimpan ke Supabase karena menu ini belum memiliki ID database yang tersinkron. Muat ulang halaman atau simpan data menu terlebih dahulu.',
    };
  }

  const effectiveMenuId = resolvedMenuId;

  const runSync = async (): Promise<SupabaseSyncStatus> => {
    try {
      const validRecipes = recipes.filter(
        (r) => isUuid(r.inventory_item_id) && Number(r.quantity_needed) > 0
      );

      // Guard: never wipe existing DB recipes if caller passed non-UUID local ingredient IDs
      if (recipes.length > 0 && validRecipes.length === 0) {
        return {
          mode: 'supabase',
          synced: false,
          error:
            'Resep HPP tidak dapat disimpan karena ID bahan baku belum tersinkron dengan database. Muat ulang halaman lalu coba lagi.',
        };
      }

      const { data: existingData, error: fetchErr } = await supabase!
        .from('menu_recipes')
        .select('id, inventory_item_id, quantity_needed')
        .eq('menu_id', effectiveMenuId);

      if (fetchErr) {
        return { mode: 'supabase', synced: false, error: fetchErr.message };
      }

      const existingRows: ExistingMenuRecipeDbRow[] = Array.isArray(existingData)
        ? existingData.map((row) => ({
            id: String(row.id),
            inventory_item_id: String(row.inventory_item_id),
            quantity_needed: Number(row.quantity_needed) || 0,
          }))
        : [];

      const diff = diffMenuRecipesForSync(effectiveMenuId, existingRows, validRecipes);

      // 1. UPDATE changed quantities first (verifying affected row)
      for (const upd of diff.toUpdate) {
        const { data: updatedRows, error: updErr } = await supabase!
          .from('menu_recipes')
          .update({ quantity_needed: upd.quantity_needed })
          .eq('id', upd.id)
          .select('id');
        if (updErr) {
          return { mode: 'supabase', synced: false, error: updErr.message };
        }
        if (!Array.isArray(updatedRows) || updatedRows.length === 0) {
          return {
            mode: 'supabase',
            synced: false,
            error:
              'Perubahan takaran resep HPP ditolak database (periksa kebijakan RLS tabel menu_recipes).',
          };
        }
      }

      // 2. INSERT newly added ingredients (before deleting anything)
      if (diff.toInsert.length > 0) {
        const { data: insertedRows, error: insertErr } = await supabase!
          .from('menu_recipes')
          .insert(diff.toInsert)
          .select('id');
        if (insertErr) {
          return { mode: 'supabase', synced: false, error: insertErr.message };
        }
        if (!Array.isArray(insertedRows) || insertedRows.length === 0) {
          return {
            mode: 'supabase',
            synced: false,
            error:
              'Penambahan bahan resep HPP ditolak database (periksa kebijakan RLS tabel menu_recipes).',
          };
        }
      }

      // 3. DELETE only removed or duplicate ingredient rows LAST
      if (diff.toDeleteIds.length > 0) {
        const { error: deleteErr } = await supabase!
          .from('menu_recipes')
          .delete()
          .in('id', diff.toDeleteIds);
        if (deleteErr) {
          return { mode: 'supabase', synced: false, error: deleteErr.message };
        }
      }

      return { mode: 'supabase', synced: true };
    } catch (err) {
      return {
        mode: 'supabase',
        synced: false,
        error: err instanceof Error ? err.message : 'Gagal menyimpan resep HPP ke Supabase.',
      };
    }
  };

  const previous =
    menuRecipeSyncQueues.get(effectiveMenuId) ?? Promise.resolve({ mode: 'supabase', synced: true });
  const next = previous.catch(() => ({ mode: 'supabase' as const, synced: true })).then(runSync);
  menuRecipeSyncQueues.set(effectiveMenuId, next);

  try {
    return await next;
  } finally {
    if (menuRecipeSyncQueues.get(effectiveMenuId) === next) {
      menuRecipeSyncQueues.delete(effectiveMenuId);
    }
  }
}

/**
 * Pure helper: constructs the Supabase `store_settings` upsert payload including
 * all WhatsApp Gateway toggles, provider/URL, printer mode, and login alert fields.
 */
export function buildStoreSettingsSupabasePayload(settings: StoreSettings) {
  const corePayload = {
    id: 'default',
    shop_name: settings.shopName,
    address: settings.address,
    phone: settings.phone,
    customer_service_contact: settings.customerServiceContact,
    shop_logo_url: settings.shopLogoUrl,
    tax_enabled: settings.taxEnabled,
    tax_percent: settings.taxPercent,
    tax_label: settings.taxLabel,
    receipt_paper_width: settings.receiptPaperWidth,
    receipt_header_text: settings.receiptHeaderText,
    receipt_footer_text: settings.receiptFooterText,
    receipt_show_logo: settings.receiptShowLogo,
    receipt_show_cashier_and_table: settings.receiptShowCashierAndTable,
    receipt_show_member_info: settings.receiptShowMemberInfo,
    receipt_show_customer_service: settings.receiptShowCustomerService,
    updated_at: new Date().toISOString(),
  };

  const legacyWhatsAppPayload = {
    ...corePayload,
    printer_connection_type: settings.printerConnectionType,
    whatsapp_gateway_provider: settings.whatsappGatewayProvider,
    whatsapp_gateway_url: settings.whatsappGatewayUrl,
    whatsapp_owner_phone: settings.whatsappOwnerPhone,
    whatsapp_manager_phone: settings.whatsappManagerPhone,
    whatsapp_auto_receipt: settings.whatsappAutoReceipt,
    whatsapp_auto_opname_reminder: settings.whatsappAutoOpnameReminder,
    whatsapp_auto_low_stock: settings.whatsappAutoLowStock,
    owner_login_alert_email: settings.ownerLoginAlertEmail,
  };

  const fullPayload = {
    ...legacyWhatsAppPayload,
    whatsapp_auto_shift_alert: settings.whatsappAutoShiftAlert,
    whatsapp_auto_restock_request: settings.whatsappAutoRestockRequest,
    whatsapp_auto_periodic_recap: settings.whatsappAutoPeriodicRecap,
    whatsapp_periodic_recap_hours: Math.max(
      1,
      Math.round(Number(settings.whatsappPeriodicRecapHours) || 5)
    ),
  };

  return { corePayload, legacyWhatsAppPayload, fullPayload };
}

/**
 * Persists store settings (tax config, logo, receipt, all WA gateway & toggle config,
 * and login alert config) to Supabase `store_settings` with graceful fallback for older schemas.
 */
export async function persistStoreSettingsToSupabase(
  settings: StoreSettings,
  enableSupabaseSync = false
): Promise<SupabaseSyncStatus> {
  if (!enableSupabaseSync || !isSupabaseConfigured || !supabase) {
    return { mode: 'local', synced: true };
  }

  const { corePayload, legacyWhatsAppPayload, fullPayload } =
    buildStoreSettingsSupabasePayload(settings);

  try {
    const { error } = await supabase.from('store_settings').upsert(fullPayload);
    if (!error) {
      return { mode: 'supabase', synced: true };
    }

    // Tier-2 fallback: database has base WA columns but hasn't added newest shift/restock/recap columns yet
    const { error: legacyErr } = await supabase
      .from('store_settings')
      .upsert(legacyWhatsAppPayload);
    if (!legacyErr) {
      return { mode: 'supabase', synced: true };
    }

    // Tier-3 fallback: core columns only
    const { error: fallbackErr } = await supabase.from('store_settings').upsert(corePayload);
    if (fallbackErr) {
      return { mode: 'supabase', synced: false, error: fallbackErr.message };
    }
    return { mode: 'supabase', synced: true };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error: err instanceof Error ? err.message : 'Gagal menyimpan pengaturan toko ke Supabase.',
    };
  }
}

let opnameSchedulesFetchMode: 'ordered' | 'unordered' | 'disabled' = 'ordered';

function mapOpnameScheduleRows(rows: Array<Record<string, unknown>>): StockOpnameSchedule[] {
  return rows.map((row) => ({
    id: String(row.id),
    title: String(row.title),
    frequency: row.frequency as StockOpnameSchedule['frequency'],
    execution_time: String(row.execution_time || '21:00').slice(0, 5),
    day_of_week: row.day_of_week != null ? Number(row.day_of_week) : undefined,
    day_of_month: row.day_of_month != null ? Number(row.day_of_month) : undefined,
    target_category: row.target_category as StockOpnameSchedule['target_category'],
    is_active: Boolean(row.is_active),
    is_due_now: Boolean(row.is_due_now),
    last_completed_at: row.last_completed_at ? String(row.last_completed_at) : undefined,
  }));
}

/**
 * Fetches active Stock Opname schedules from Supabase `stock_opname_schedules`.
 * Automatically falls back to unordered select if an older schema lacks `created_at`,
 * and stops polling if the table is not deployed yet (eliminating repeated HTTP 400 logs).
 */
export async function fetchActiveOpnameSchedulesFromSupabase(
  enableSupabaseSync = false
): Promise<StockOpnameSchedule[] | null> {
  if (!enableSupabaseSync || !isSupabaseConfigured || !supabase) {
    return null;
  }
  if (opnameSchedulesFetchMode === 'disabled') {
    return null;
  }

  try {
    if (opnameSchedulesFetchMode === 'ordered') {
      const { data, error } = await supabase
        .from('stock_opname_schedules')
        .select('*')
        .order('created_at', { ascending: false });

      if (!error && data) {
        return mapOpnameScheduleRows(data as Array<Record<string, unknown>>);
      }

      const msg = (error?.message || '').toLowerCase();
      const code = String(error?.code || '');
      if (
        code === '42703' ||
        msg.includes('created_at') ||
        msg.includes('column')
      ) {
        opnameSchedulesFetchMode = 'unordered';
      } else if (
        code === '42P01' ||
        code === 'PGRST205' ||
        msg.includes('could not find the table') ||
        msg.includes('does not exist')
      ) {
        opnameSchedulesFetchMode = 'disabled';
        return null;
      } else {
        // Fallback once to unordered to handle generic 400 PostgREST order errors
        opnameSchedulesFetchMode = 'unordered';
      }
    }

    if (opnameSchedulesFetchMode === 'unordered') {
      const { data, error } = await supabase.from('stock_opname_schedules').select('*');
      if (!error && data) {
        return mapOpnameScheduleRows(data as Array<Record<string, unknown>>);
      }
      // Persistent failure (e.g. missing table or schema mismatch) — stop spamming every 60s
      opnameSchedulesFetchMode = 'disabled';
      return null;
    }

    return null;
  } catch {
    return null;
  }
}

/**
 * Persists a newly created or toggled schedule to Supabase `stock_opname_schedules`.
 */
export async function upsertOpnameScheduleToSupabase(
  schedule: StockOpnameSchedule,
  isNew: boolean,
  enableSupabaseSync = false
): Promise<SupabaseSyncStatus> {
  if (!enableSupabaseSync || !isSupabaseConfigured || !supabase) {
    return { mode: 'local', synced: true };
  }

  try {
    const payload = {
      title: schedule.title,
      frequency: schedule.frequency,
      execution_time: schedule.execution_time,
      day_of_week: schedule.frequency === 'weekly' ? schedule.day_of_week ?? 0 : null,
      day_of_month: schedule.frequency === 'monthly' ? schedule.day_of_month ?? 1 : null,
      target_category: schedule.target_category,
      is_active: schedule.is_active,
      is_due_now: schedule.is_due_now,
      last_completed_at: schedule.last_completed_at ?? null,
    };

    if (isNew || !isUuid(schedule.id)) {
      const { data, error } = await supabase
        .from('stock_opname_schedules')
        .insert(payload)
        .select('id')
        .single();
      if (error) return { mode: 'supabase', synced: false, error: error.message };
      return { mode: 'supabase', synced: true, id: data?.id ? String(data.id) : undefined };
    }

    const { error } = await supabase
      .from('stock_opname_schedules')
      .update(payload)
      .eq('id', schedule.id);

    if (error) return { mode: 'supabase', synced: false, error: error.message };
    return { mode: 'supabase', synced: true, id: schedule.id };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error: err instanceof Error ? err.message : 'Gagal menyimpan jadwal opname ke Supabase.',
    };
  }
}

/**
 * Deletes a Stock Opname schedule from Supabase `stock_opname_schedules`.
 */
export async function deleteOpnameScheduleFromSupabase(
  scheduleId: string,
  enableSupabaseSync = false
): Promise<SupabaseSyncStatus> {
  if (!enableSupabaseSync || !isSupabaseConfigured || !supabase || !isUuid(scheduleId)) {
    return { mode: 'local', synced: true };
  }

  try {
    const { error } = await supabase
      .from('stock_opname_schedules')
      .delete()
      .eq('id', scheduleId);
    if (error) return { mode: 'supabase', synced: false, error: error.message };
    return { mode: 'supabase', synced: true };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error: err instanceof Error ? err.message : 'Gagal menghapus jadwal opname di Supabase.',
    };
  }
}

/**
 * Persists a completed Stock Opname session to Supabase:
 * 1. Inserts header into `stock_opname_logs`
 * 2. Resolves any non-UUID inventory items by SKU against live `inventory_items`
 * 3. Inserts per-item variance rows into `stock_opname_details`
 * 4. Updates `inventory_items.current_stock` for every checked item & verifies all updates succeeded
 * 5. Updates `stock_opname_schedules.last_completed_at` and clears `is_due_now`
 */
export async function persistStockOpnameToSupabase(params: {
  log: StockOpnameLog;
  performedById: string;
  details: StockOpnameDetailItem[];
  enableSupabaseSync?: boolean;
}): Promise<SupabaseSyncStatus & { updatedCount?: number }> {
  if (!params.enableSupabaseSync || !isSupabaseConfigured || !supabase) {
    return { mode: 'local', synced: true };
  }

  try {
    const { log, performedById, details } = params;

    // 1. Insert header row into `stock_opname_logs`
    const { data: insertedLog, error: logError } = await supabase
      .from('stock_opname_logs')
      .insert({
        schedule_id: isUuid(log.schedule_id) ? log.schedule_id : null,
        schedule_title: log.schedule_title,
        performed_by: isUuid(performedById) ? performedById : null,
        performed_by_name: log.performed_by_name,
        notes: log.notes,
        total_items_checked: log.total_items_checked,
        discrepancy_count: log.discrepancy_count,
        whatsapp_sent: Boolean(log.whatsapp_sent),
        completed_at: log.completed_at,
      })
      .select('id')
      .single();

    if (logError || !insertedLog) {
      return {
        mode: 'supabase',
        synced: false,
        error:
          logError?.message ||
          'Gagal menyimpan header stock_opname_logs. Pastikan schema_full_brewflow.sql sudah dijalankan di Supabase.',
      };
    }

    let updatedCount = 0;

    if (details.length > 0) {
      // Resolve live UUIDs by SKU if any local item still holds a non-UUID ID
      const needsSkuResolution = details.some((d) => !isUuid(d.inventory_item_id));
      const skuToUuid = new Map<string, string>();
      if (needsSkuResolution) {
        const skus = details.map((d) => d.sku).filter(Boolean);
        if (skus.length > 0) {
          const { data: matchedInv } = await supabase
            .from('inventory_items')
            .select('id, sku')
            .in('sku', skus);
          if (Array.isArray(matchedInv)) {
            for (const row of matchedInv) {
              skuToUuid.set(String(row.sku), String(row.id));
            }
          }
        }
      }

      const resolvedDetails = details.map((d) => ({
        ...d,
        resolvedUuid: isUuid(d.inventory_item_id)
          ? d.inventory_item_id
          : skuToUuid.get(d.sku) ?? null,
      }));

      // 2. Insert per-item variance rows into `stock_opname_details`
      // Omit `variance` because PostgreSQL defines it as GENERATED ALWAYS AS (actual_stock - system_stock) STORED
      const { error: detailsErr } = await supabase.from('stock_opname_details').insert(
        resolvedDetails.map((d) => ({
          opname_log_id: insertedLog.id,
          inventory_item_id: d.resolvedUuid,
          item_name: d.item_name,
          sku: d.sku,
          unit: d.unit,
          system_stock: d.system_stock,
          actual_stock: d.actual_stock,
          unit_price: d.unit_price,
          reason: d.reason ?? null,
        }))
      );

      if (detailsErr) {
        return {
          mode: 'supabase',
          synced: false,
          id: String(insertedLog.id),
          error: `Gagal menyimpan detail opname: ${detailsErr.message}`,
        };
      }

      // 3. Update `inventory_items.current_stock` & schedule via SECURITY DEFINER RPC first (supports Head Barista)
      let scheduleUpdatedViaRpc = false;
      const rpcUpdates = resolvedDetails.map((d) => ({
        inventory_item_id: d.resolvedUuid,
        sku: d.sku,
        actual_stock: d.actual_stock,
      }));
      const rpcRes = await supabase.rpc('submit_stock_opname_adjustments', {
        p_schedule_id: isUuid(log.schedule_id) ? log.schedule_id : null,
        p_completed_at: log.completed_at,
        p_updates: rpcUpdates,
      });

      const rpcPayload = rpcRes.data as { ok?: boolean; updated_count?: number; error?: string } | null;
      if (!rpcRes.error && rpcPayload?.ok) {
        updatedCount = Number(rpcPayload.updated_count) || 0;
        scheduleUpdatedViaRpc = true;
      } else {
        const errCode = String(rpcRes.error?.code ?? '');
        const rpcMissing = errCode === 'PGRST202' || errCode === '42883';
        if (!rpcMissing && rpcPayload && rpcPayload.ok === false) {
          return {
            mode: 'supabase',
            synced: false,
            id: String(insertedLog.id),
            error: rpcPayload.error || 'Gagal memperbarui stok opname di Supabase.',
          };
        }

        // Fallback to direct updates if RPC is not yet installed
        const updateResults = await Promise.all(
          resolvedDetails.map(async (d) => {
            const patch = {
              current_stock: d.actual_stock,
              updated_at: log.completed_at,
            };
            if (d.resolvedUuid) {
              return supabase!
                .from('inventory_items')
                .update(patch)
                .eq('id', d.resolvedUuid)
                .select('id');
            }
            if (d.sku) {
              return supabase!
                .from('inventory_items')
                .update(patch)
                .eq('sku', d.sku)
                .select('id');
            }
            return { data: null, error: null };
          })
        );

        const failedUpdate = updateResults.find((res) => res.error);
        if (failedUpdate?.error) {
          return {
            mode: 'supabase',
            synced: false,
            id: String(insertedLog.id),
            error: `Log opname tersimpan, tetapi gagal memperbarui stok di inventory_items: ${failedUpdate.error.message}`,
          };
        }

        updatedCount = updateResults.filter(
          (res) => Array.isArray(res.data) && res.data.length > 0
        ).length;
      }

      if (updatedCount === 0) {
        return {
          mode: 'supabase',
          synced: false,
          id: String(insertedLog.id),
          updatedCount: 0,
          error:
            'Tidak ada baris inventory_items di Supabase yang ter-update (periksa RLS atau jalankan supabase/schema_full_brewflow.sql).',
        };
      }

      // 4. Mark schedule as completed in `stock_opname_schedules` (if not already handled by RPC)
      if (!scheduleUpdatedViaRpc && isUuid(log.schedule_id)) {
        const { error: schedErr } = await supabase
          .from('stock_opname_schedules')
          .update({
            last_completed_at: log.completed_at,
            is_due_now: false,
          })
          .eq('id', log.schedule_id);

        if (schedErr) {
          return {
            mode: 'supabase',
            synced: false,
            id: String(insertedLog.id),
            updatedCount,
            error: `Stok ter-update (${updatedCount} item), tetapi gagal memperbarui jadwal opname: ${schedErr.message}`,
          };
        }
      }
    } else if (isUuid(log.schedule_id)) {
      await supabase
        .from('stock_opname_schedules')
        .update({
          last_completed_at: log.completed_at,
          is_due_now: false,
        })
        .eq('id', log.schedule_id);
    }

    return {
      mode: 'supabase',
      synced: true,
      id: String(insertedLog.id),
      updatedCount,
    };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error: err instanceof Error ? err.message : 'Gagal menyinkronkan Stock Opname ke Supabase.',
    };
  }
}

