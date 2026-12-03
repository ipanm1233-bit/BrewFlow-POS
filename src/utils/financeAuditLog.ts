import type {
  FinanceActivityAction,
  FinanceActivityLogEntry,
  FinanceActivityTargetType,
  FinanceAuditActor,
  FinanceIncomeRecord,
  InventoryItem,
  PurchaseRecord,
} from '../types';
import { getExpenseCategoryLabel } from './expenseCategories';
import {
  getFundingSourceLabel,
  getPayeeTypeLabel,
  getPaymentStatusLabel,
  getPaymentTermLabel,
  resolvePurchasePayeeType,
  resolvePurchasePaymentSource,
  resolvePurchasePaymentStatus,
  resolvePurchasePaymentTerm,
} from './expenseTempo';
import { getFinanceIncomeCategoryLabel } from './financeAnalytics';
import { formatRupiah } from './format';
import { getEffectiveStockQuantity, getEffectiveStockUnitPrice } from './purchaseUnitConversion';

/**
 * Pure helper: builds a concise Indonesian audit diff summary for an edited expense/purchase.
 */
export function buildPurchaseEditSummary(before: PurchaseRecord, after: PurchaseRecord): string {
  const changes: string[] = [];

  if (before.invoice_number !== after.invoice_number) {
    changes.push(`No. Invoice ${before.invoice_number} → ${after.invoice_number}`);
  }
  const beforePayee = resolvePurchasePayeeType(before);
  const afterPayee = resolvePurchasePayeeType(after);
  if (before.supplier_name !== after.supplier_name) {
    const label = afterPayee === 'individual' ? 'Perorangan' : 'Supplier';
    changes.push(`${label} "${before.supplier_name}" → "${after.supplier_name}"`);
  }
  if (beforePayee !== afterPayee) {
    changes.push(`Tipe penerima ${getPayeeTypeLabel(beforePayee)} → ${getPayeeTypeLabel(afterPayee)}`);
  }
  if (before.expense_category !== after.expense_category) {
    changes.push(
      `Kategori ${getExpenseCategoryLabel(before.expense_category)} → ${getExpenseCategoryLabel(after.expense_category)}`
    );
  }
  if (before.total_cost !== after.total_cost) {
    changes.push(`Total ${formatRupiah(before.total_cost)} → ${formatRupiah(after.total_cost)}`);
  }
  const beforeTerm = resolvePurchasePaymentTerm(before);
  const afterTerm = resolvePurchasePaymentTerm(after);
  if (beforeTerm !== afterTerm) {
    changes.push(`Sistem bayar ${getPaymentTermLabel(beforeTerm)} → ${getPaymentTermLabel(afterTerm)}`);
  }
  const beforeStatus = resolvePurchasePaymentStatus(before);
  const afterStatus = resolvePurchasePaymentStatus(after);
  if (beforeStatus !== afterStatus) {
    changes.push(`Status bayar ${getPaymentStatusLabel(beforeStatus)} → ${getPaymentStatusLabel(afterStatus)}`);
  }
  const beforeSource = resolvePurchasePaymentSource(before);
  const afterSource = resolvePurchasePaymentSource(after);
  if (beforeSource !== afterSource) {
    changes.push(
      `Sumber dana ${getFundingSourceLabel(beforeSource)} → ${getFundingSourceLabel(afterSource)}`
    );
  }
  const beforePayer = (before.paid_by_name ?? '').trim();
  const afterPayer = (after.paid_by_name ?? '').trim();
  if (beforePayer !== afterPayer) {
    changes.push(`Dibayarkan oleh ${beforePayer || '-'} → ${afterPayer || '-'}`);
  }
  const beforeDue = (before.due_date ?? '').slice(0, 10);
  const afterDue = (after.due_date ?? '').slice(0, 10);
  if (beforeDue !== afterDue) {
    changes.push(`Jatuh tempo ${beforeDue || '-'} → ${afterDue || '-'}`);
  }
  if (before.payment_method !== after.payment_method) {
    changes.push(`Metode bayar ${before.payment_method ?? 'transfer'} → ${after.payment_method ?? 'transfer'}`);
  }
  if (before.purchase_date.slice(0, 10) !== after.purchase_date.slice(0, 10)) {
    changes.push(`Tanggal ${before.purchase_date.slice(0, 10)} → ${after.purchase_date.slice(0, 10)}`);
  }
  if (before.items.length !== after.items.length) {
    changes.push(`Jumlah item ${before.items.length} → ${after.items.length}`);
  } else {
    const itemsChanged = before.items.some((item, idx) => {
      const next = after.items[idx];
      if (!next) return true;
      return (
        item.item_name !== next.item_name ||
        item.quantity !== next.quantity ||
        item.unit !== next.unit ||
        item.unit_price !== next.unit_price
      );
    });
    if (itemsChanged) {
      changes.push('Detail item/qty/harga diperbarui');
    }
  }
  if ((before.notes ?? '').trim() !== (after.notes ?? '').trim()) {
    changes.push('Catatan diperbarui');
  }

  return changes.length > 0 ? changes.join('; ') : 'Data pengeluaran disimpan ulang tanpa perubahan nilai.';
}

/**
 * Pure helper: builds a concise Indonesian audit diff summary for an edited non-sales income record.
 */
export function buildIncomeEditSummary(
  before: FinanceIncomeRecord,
  after: FinanceIncomeRecord
): string {
  const changes: string[] = [];

  if (before.reference_number !== after.reference_number) {
    changes.push(`No. Ref ${before.reference_number} → ${after.reference_number}`);
  }
  if (before.source_name !== after.source_name) {
    changes.push(`Sumber "${before.source_name}" → "${after.source_name}"`);
  }
  if (before.category !== after.category) {
    changes.push(
      `Kategori ${getFinanceIncomeCategoryLabel(before.category)} → ${getFinanceIncomeCategoryLabel(after.category)}`
    );
  }
  if (before.amount !== after.amount) {
    changes.push(`Nominal ${formatRupiah(before.amount)} → ${formatRupiah(after.amount)}`);
  }
  if (before.payment_method !== after.payment_method) {
    changes.push(`Metode terima ${before.payment_method} → ${after.payment_method}`);
  }
  if (before.income_date.slice(0, 10) !== after.income_date.slice(0, 10)) {
    changes.push(`Tanggal ${before.income_date.slice(0, 10)} → ${after.income_date.slice(0, 10)}`);
  }
  if ((before.notes ?? '').trim() !== (after.notes ?? '').trim()) {
    changes.push('Catatan diperbarui');
  }

  return changes.length > 0 ? changes.join('; ') : 'Data pemasukan disimpan ulang tanpa perubahan nilai.';
}

/**
 * Pure helper: creates a normalized finance activity log entry with explicit actor attribution.
 */
export function createFinanceActivityLogEntry(params: {
  action: FinanceActivityAction;
  targetType: FinanceActivityTargetType;
  recordId: string;
  referenceNumber: string;
  recordTitle: string;
  amountBefore: number;
  amountAfter?: number;
  summary: string;
  actor: FinanceAuditActor;
  createdAt?: string;
}): FinanceActivityLogEntry {
  return {
    id: `finlog-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    action: params.action,
    target_type: params.targetType,
    record_id: params.recordId,
    reference_number: params.referenceNumber,
    record_title: params.recordTitle,
    amount_before: Math.max(0, Math.round(params.amountBefore)),
    amount_after:
      params.amountAfter !== undefined ? Math.max(0, Math.round(params.amountAfter)) : undefined,
    summary: params.summary,
    actor_id: params.actor.id,
    actor_name: params.actor.name.trim() || 'Owner',
    actor_role: params.actor.role,
    created_at: params.createdAt ?? new Date().toISOString(),
  };
}

/**
 * Pure helper: adjusts inventory stock & last_purchase_price when an Owner edits a stock-linked purchase.
 */
export function applyPurchaseEditDeltaToInventory(
  inventory: InventoryItem[],
  before: PurchaseRecord,
  after: PurchaseRecord,
  timestampIso = new Date().toISOString()
): { updatedInventory: InventoryItem[]; touchedIds: string[] } {
  const beforeQty = new Map<string, number>();
  for (const item of before.items) {
    if (!item.inventory_item_id) continue;
    beforeQty.set(
      item.inventory_item_id,
      Number(((beforeQty.get(item.inventory_item_id) ?? 0) + getEffectiveStockQuantity(item)).toFixed(2))
    );
  }

  const afterQty = new Map<string, { qty: number; unitPrice: number }>();
  for (const item of after.items) {
    if (!item.inventory_item_id) continue;
    const prev = afterQty.get(item.inventory_item_id);
    afterQty.set(item.inventory_item_id, {
      qty: Number(((prev?.qty ?? 0) + getEffectiveStockQuantity(item)).toFixed(2)),
      unitPrice: getEffectiveStockUnitPrice(item),
    });
  }

  const allLinkedIds = new Set([...beforeQty.keys(), ...afterQty.keys()]);
  if (allLinkedIds.size === 0) {
    return { updatedInventory: inventory, touchedIds: [] };
  }

  const touchedIds: string[] = [];
  const updatedInventory = inventory.map((inv) => {
    if (!allLinkedIds.has(inv.id)) return inv;
    const prevQ = beforeQty.get(inv.id) ?? 0;
    const nextEntry = afterQty.get(inv.id);
    const nextQ = nextEntry?.qty ?? 0;
    const delta = Number((nextQ - prevQ).toFixed(2));
    const nextPrice = nextEntry ? nextEntry.unitPrice : inv.last_purchase_price;

    if (delta === 0 && nextPrice === inv.last_purchase_price) {
      return inv;
    }
    touchedIds.push(inv.id);
    return {
      ...inv,
      current_stock: Math.max(0, Number((inv.current_stock + delta).toFixed(2))),
      last_purchase_price: nextPrice,
      updated_at: timestampIso,
    };
  });

  return { updatedInventory, touchedIds };
}

/**
 * Pure helper: safely reverses stock quantities when an Owner deletes a stock-linked purchase.
 */
export function reversePurchaseFromInventory(
  inventory: InventoryItem[],
  deletedPurchase: PurchaseRecord,
  timestampIso = new Date().toISOString()
): { updatedInventory: InventoryItem[]; touchedIds: string[] } {
  const qtyByItemId = new Map<string, number>();
  for (const item of deletedPurchase.items) {
    if (!item.inventory_item_id) continue;
    qtyByItemId.set(
      item.inventory_item_id,
      Number(((qtyByItemId.get(item.inventory_item_id) ?? 0) + getEffectiveStockQuantity(item)).toFixed(2))
    );
  }

  if (qtyByItemId.size === 0) {
    return { updatedInventory: inventory, touchedIds: [] };
  }

  const touchedIds: string[] = [];
  const updatedInventory = inventory.map((inv) => {
    const qtyToRemove = qtyByItemId.get(inv.id);
    if (!qtyToRemove) return inv;
    touchedIds.push(inv.id);
    return {
      ...inv,
      current_stock: Math.max(0, Number((inv.current_stock - qtyToRemove).toFixed(2))),
      updated_at: timestampIso,
    };
  });

  return { updatedInventory, touchedIds };
}
