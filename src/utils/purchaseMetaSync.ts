import type {
  ExpenseCategoryId,
  ExpenseFundingSource,
  ExpensePayeeType,
  ExpensePaymentMethod,
  ExpensePaymentStatus,
  ExpensePaymentTerm,
  PurchaseItemRecord,
  PurchaseRecord,
} from '../types';
import { parseExpenseFundingSource } from './expenseTempo';

const BFMETA_MARKER = '[BFMETA:';

export interface EmbeddedItemConversionMeta {
  /** Line index in `purchase.items` */
  i: number;
  /** Target stock/HPP unit (e.g. ml, gr, pcs) */
  su: string;
  /** Conversion multiplier per 1 original finance qty */
  cf: number;
  /** Converted stock quantity */
  sq: number;
  /** Converted cost per 1 stock/HPP unit */
  sp: number;
}

export interface EmbeddedPurchaseMeta {
  payee_type?: ExpensePayeeType;
  payment_source?: ExpenseFundingSource;
  payment_term?: ExpensePaymentTerm;
  payment_status?: ExpensePaymentStatus;
  due_date?: string;
  paid_at?: string;
  paid_by_name?: string;
  settlement_payment_method?: ExpensePaymentMethod;
  settlement_notes?: string;
  item_conversions?: EmbeddedItemConversionMeta[];
  /** Line indices entered via "Input Bebas" or detached from deleted inventory */
  free_input_indices?: number[];
  /** Immutable purchase_items.id values detached from inventory (survives DB row reordering) */
  free_input_item_ids?: string[];
  /** Lowercased item names detached from inventory (fallback when line has no DB id) */
  free_input_item_names?: string[];
}

export interface StoredPurchaseMetaEntry
  extends Partial<
    Pick<
      PurchaseRecord,
      | 'purchase_channel'
      | 'marketplace_name'
      | 'subtotal_before_discount'
      | 'total_item_discount'
      | 'marketplace_voucher_discount'
      | 'shipping_cost'
      | 'service_fee'
      | 'total_cost'
      | 'items'
      | 'payee_type'
      | 'payment_source'
      | 'payment_term'
      | 'payment_status'
      | 'due_date'
      | 'paid_at'
      | 'paid_by_name'
      | 'settlement_payment_method'
      | 'settlement_notes'
    >
  > {
  /** True when the last Supabase write had to fall back because dedicated columns were missing */
  fallback_only?: boolean;
}

/**
 * Strips any hidden `[BFMETA:{...}]` metadata suffix from user-visible notes
 * and returns both the clean display notes and parsed metadata (if present).
 */
export function decodePurchaseNotesWithMeta(rawNotes: unknown): {
  cleanNotes: string | undefined;
  meta: EmbeddedPurchaseMeta | null;
} {
  if (typeof rawNotes !== 'string' || rawNotes.length === 0) {
    return { cleanNotes: undefined, meta: null };
  }

  const markerIdx = rawNotes.lastIndexOf(BFMETA_MARKER);
  if (markerIdx === -1) {
    const trimmed = rawNotes.trim();
    return { cleanNotes: trimmed || undefined, meta: null };
  }

  const closeIdx = rawNotes.lastIndexOf(']');
  if (closeIdx <= markerIdx) {
    const trimmed = rawNotes.trim();
    return { cleanNotes: trimmed || undefined, meta: null };
  }

  const jsonStr = rawNotes.slice(markerIdx + BFMETA_MARKER.length, closeIdx);
  const visiblePart = `${rawNotes.slice(0, markerIdx)}${rawNotes.slice(closeIdx + 1)}`.trim();

  try {
    const parsed = JSON.parse(jsonStr) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') {
      return { cleanNotes: visiblePart || undefined, meta: null };
    }
    const meta: EmbeddedPurchaseMeta = {};
    if (parsed.pt === 'individual' || parsed.pt === 'supplier') {
      meta.payee_type = parsed.pt;
    }
    if (typeof parsed.ps === 'string' && parsed.ps.trim()) {
      meta.payment_source = parseExpenseFundingSource(parsed.ps);
    }
    if (parsed.tm === 'tempo' || parsed.tm === 'cash_immediate') {
      meta.payment_term = parsed.tm;
    }
    if (parsed.st === 'unpaid' || parsed.st === 'paid') {
      meta.payment_status = parsed.st;
    }
    if (typeof parsed.dd === 'string' && parsed.dd.trim()) {
      meta.due_date = parsed.dd;
    }
    if (typeof parsed.pa === 'string' && parsed.pa.trim()) {
      meta.paid_at = parsed.pa;
    }
    if (typeof parsed.pb === 'string' && parsed.pb.trim()) {
      meta.paid_by_name = parsed.pb;
    }
    if (parsed.sm === 'cash' || parsed.sm === 'transfer' || parsed.sm === 'qris') {
      meta.settlement_payment_method = parsed.sm;
    }
    if (typeof parsed.sn === 'string' && parsed.sn.trim()) {
      meta.settlement_notes = parsed.sn;
    }
    if (Array.isArray(parsed.ic)) {
      const validConversions: EmbeddedItemConversionMeta[] = [];
      for (const entry of parsed.ic) {
        if (!entry || typeof entry !== 'object') continue;
        const rec = entry as Record<string, unknown>;
        const i = Number(rec.i);
        const su = typeof rec.su === 'string' ? rec.su.trim() : '';
        const cf = Number(rec.cf);
        const sq = Number(rec.sq);
        const sp = Number(rec.sp);
        if (Number.isInteger(i) && i >= 0 && su && Number.isFinite(cf) && cf > 0 && Number.isFinite(sq) && sq > 0) {
          validConversions.push({
            i,
            su,
            cf,
            sq,
            sp: Number.isFinite(sp) && sp >= 0 ? sp : 0,
          });
        }
      }
      if (validConversions.length > 0) {
        meta.item_conversions = validConversions;
      }
    }
    if (Array.isArray(parsed.fi)) {
      const validIndices = Array.from(
        new Set(
          parsed.fi
            .map((v) => Number(v))
            .filter((n) => Number.isInteger(n) && n >= 0)
        )
      ).sort((a, b) => a - b);
      if (validIndices.length > 0) {
        meta.free_input_indices = validIndices;
      }
    }
    if (Array.isArray(parsed.fid)) {
      const validIds = Array.from(
        new Set(
          parsed.fid
            .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
            .map((v) => v.trim())
        )
      );
      if (validIds.length > 0) {
        meta.free_input_item_ids = validIds;
      }
    }
    if (Array.isArray(parsed.fn)) {
      const validNames = Array.from(
        new Set(
          parsed.fn
            .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
            .map((v) => v.trim().toLowerCase())
        )
      );
      if (validNames.length > 0) {
        meta.free_input_item_names = validNames;
      }
    }
    return { cleanNotes: visiblePart || undefined, meta };
  } catch {
    return { cleanNotes: visiblePart || undefined, meta: null };
  }
}

/**
 * Strips any prior `[BFMETA:...]` marker so dedicated-column writes store clean notes.
 */
export function stripPurchaseNotesMeta(rawNotes?: string | null): string {
  const { cleanNotes } = decodePurchaseNotesWithMeta(rawNotes);
  return cleanNotes ?? '';
}

function extractCompactItemConversions(
  items?: PurchaseItemRecord[]
): EmbeddedItemConversionMeta[] {
  if (!Array.isArray(items) || items.length === 0) return [];
  const result: EmbeddedItemConversionMeta[] = [];
  items.forEach((item, idx) => {
    const cf = Number(item.stock_conversion_factor);
    const sq = Number(item.stock_quantity);
    const su = item.stock_unit?.trim();
    if (!su || !Number.isFinite(cf) || cf <= 0 || !Number.isFinite(sq) || sq <= 0) return;
    // Keep identity conversions (factor 1, same unit) too: they mark a line the
    // user explicitly decided to keep in its invoice unit so the HPP scanner
    // stops suggesting a different conversion after reload/hydration.
    result.push({
      i: idx,
      su,
      cf,
      sq,
      sp: Number.isFinite(Number(item.stock_unit_price)) ? Number(item.stock_unit_price) : 0,
    });
  });
  return result;
}

function extractFreeInputLineMeta(items?: PurchaseItemRecord[]): {
  indices: number[];
  ids: string[];
  names: string[];
} {
  if (!Array.isArray(items) || items.length === 0) {
    return { indices: [], ids: [], names: [] };
  }
  const indices: number[] = [];
  const ids = new Set<string>();
  const names = new Set<string>();
  items.forEach((item, idx) => {
    if (item.skip_inventory_sync && !item.inventory_item_id) {
      indices.push(idx);
      if (item.id && item.id.trim()) {
        ids.add(item.id.trim());
      }
      if (item.item_name && item.item_name.trim()) {
        names.add(item.item_name.trim().toLowerCase());
      }
    }
  });
  return {
    indices,
    ids: Array.from(ids),
    names: Array.from(names),
  };
}

/**
 * Preserves clean notes plus compact `[BFMETA:{...}]` ONLY when any purchase line
 * carries non-destructive stock/HPP unit conversion metadata or "Input Bebas" / deleted-inventory skip-sync flags,
 * so Supabase full-column writes retain them across reloads without touching original `purchase_items`.
 */
export function encodePurchaseNotesPreservingConversions(
  purchase: Pick<PurchaseRecord, 'notes' | 'items'>
): string {
  const cleanNotes = stripPurchaseNotesMeta(purchase.notes);
  const ic = extractCompactItemConversions(purchase.items);
  const freeMeta = extractFreeInputLineMeta(purchase.items);
  if (
    ic.length === 0 &&
    freeMeta.indices.length === 0 &&
    freeMeta.ids.length === 0 &&
    freeMeta.names.length === 0
  ) {
    return cleanNotes;
  }
  const compact: Record<string, unknown> = {};
  if (ic.length > 0) compact.ic = ic;
  if (freeMeta.indices.length > 0) compact.fi = freeMeta.indices;
  if (freeMeta.ids.length > 0) compact.fid = freeMeta.ids;
  if (freeMeta.names.length > 0) compact.fn = freeMeta.names;
  const tag = `${BFMETA_MARKER}${JSON.stringify(compact)}]`;
  return cleanNotes ? `${cleanNotes}\n${tag}` : tag;
}

/**
 * Encodes payment status, funding source, payer, tempo, item unit conversion, and free-input metadata
 * into the `notes` column when Supabase falls back to legacy core columns.
 */
export function encodePurchaseNotesWithMeta(
  purchase: Pick<
    PurchaseRecord,
    | 'notes'
    | 'payee_type'
    | 'payment_source'
    | 'payment_term'
    | 'payment_status'
    | 'due_date'
    | 'paid_at'
    | 'paid_by_name'
    | 'settlement_payment_method'
    | 'settlement_notes'
  > & { items?: PurchaseItemRecord[] }
): string {
  const cleanNotes = stripPurchaseNotesMeta(purchase.notes);
  const compact: Record<string, unknown> = {};
  if (purchase.payee_type) compact.pt = purchase.payee_type;
  if (purchase.payment_source) compact.ps = purchase.payment_source;
  if (purchase.payment_term) compact.tm = purchase.payment_term;
  if (purchase.payment_status) compact.st = purchase.payment_status;
  if (purchase.due_date) compact.dd = purchase.due_date;
  if (purchase.paid_at) compact.pa = purchase.paid_at;
  if (purchase.paid_by_name?.trim()) compact.pb = purchase.paid_by_name.trim();
  if (purchase.settlement_payment_method) compact.sm = purchase.settlement_payment_method;
  if (purchase.settlement_notes?.trim()) compact.sn = purchase.settlement_notes.trim();
  const ic = extractCompactItemConversions(purchase.items);
  if (ic.length > 0) compact.ic = ic;
  const freeMeta = extractFreeInputLineMeta(purchase.items);
  if (freeMeta.indices.length > 0) compact.fi = freeMeta.indices;
  if (freeMeta.ids.length > 0) compact.fid = freeMeta.ids;
  if (freeMeta.names.length > 0) compact.fn = freeMeta.names;

  if (Object.keys(compact).length === 0) {
    return cleanNotes;
  }

  const tag = `${BFMETA_MARKER}${JSON.stringify(compact)}]`;
  return cleanNotes ? `${cleanNotes}\n${tag}` : tag;
}

/**
 * Maps a raw Supabase `purchases` row into a `PurchaseRecord` WITHOUT fabricating
 * `'paid'` / `'kas_cafe'` / `'cash_immediate'` / `'supplier'` when those DB columns
 * are null/absent, and restores any `[BFMETA:...]` fallback metadata transparently.
 */
export function hydratePurchaseRowFromDb(
  row: Record<string, unknown>,
  items: PurchaseItemRecord[]
): PurchaseRecord {
  const { cleanNotes, meta: noteMeta } = decodePurchaseNotesWithMeta(row.notes);

  const dbPayeeType: ExpensePayeeType | undefined =
    row.payee_type === 'individual' || row.payee_type === 'supplier'
      ? row.payee_type
      : undefined;

  const dbPaymentSource: ExpenseFundingSource | undefined =
    typeof row.payment_source === 'string' && row.payment_source.trim() !== ''
      ? parseExpenseFundingSource(row.payment_source)
      : undefined;

  const dbPaymentStatus: ExpensePaymentStatus | undefined =
    row.payment_status === 'unpaid' || row.payment_status === 'paid'
      ? row.payment_status
      : undefined;

  const dbDueDate =
    typeof row.due_date === 'string' && row.due_date.trim() !== '' ? row.due_date : undefined;

  const dbPaymentTerm: ExpensePaymentTerm | undefined =
    row.payment_term === 'tempo' || row.payment_term === 'cash_immediate'
      ? row.payment_term
      : dbPaymentStatus === 'unpaid' || Boolean(dbDueDate)
        ? 'tempo'
        : undefined;

  // When a fallback write embedded `[BFMETA:...]` into `notes`, it holds the authoritative
  // user-chosen status/source/payer over any DB column default (such as `DEFAULT 'paid'`).
  const effectiveStatus = noteMeta?.payment_status ?? dbPaymentStatus;
  const effectiveDueDate = noteMeta?.due_date ?? dbDueDate;
  const effectiveTerm =
    noteMeta?.payment_term ??
    dbPaymentTerm ??
    (effectiveStatus === 'unpaid' || Boolean(effectiveDueDate) ? 'tempo' : undefined);
  const effectiveSource = noteMeta?.payment_source ?? dbPaymentSource;
  const effectivePayeeType = noteMeta?.payee_type ?? dbPayeeType;
  const effectivePaidAt =
    effectiveStatus === 'unpaid'
      ? undefined
      : noteMeta?.paid_at ??
        (typeof row.paid_at === 'string' && row.paid_at.trim() !== '' ? row.paid_at : undefined);
  const effectivePaidBy =
    noteMeta?.paid_by_name ??
    (typeof row.paid_by_name === 'string' && row.paid_by_name.trim() !== ''
      ? row.paid_by_name
      : undefined);
  const effectiveSettlementMethod =
    effectiveStatus === 'unpaid'
      ? undefined
      : noteMeta?.settlement_payment_method ??
        (row.settlement_payment_method === 'cash' ||
        row.settlement_payment_method === 'transfer' ||
        row.settlement_payment_method === 'qris'
          ? row.settlement_payment_method
          : undefined);
  const effectiveSettlementNotes =
    effectiveStatus === 'unpaid'
      ? undefined
      : noteMeta?.settlement_notes ??
        (typeof row.settlement_notes === 'string' && row.settlement_notes.trim() !== ''
          ? row.settlement_notes
          : undefined);

  const conversionByIdx = new Map<number, EmbeddedItemConversionMeta>(
    (noteMeta?.item_conversions ?? []).map((entry) => [entry.i, entry])
  );
  const freeInputIdxSet = new Set<number>(noteMeta?.free_input_indices ?? []);
  const freeInputIdSet = new Set<string>(noteMeta?.free_input_item_ids ?? []);
  const freeInputNameSet = new Set<string>(noteMeta?.free_input_item_names ?? []);
  const hasStableFreeInputKeys = freeInputIdSet.size > 0 || freeInputNameSet.size > 0;
  const hydratedItems: PurchaseItemRecord[] =
    conversionByIdx.size === 0 &&
    freeInputIdxSet.size === 0 &&
    freeInputIdSet.size === 0 &&
    freeInputNameSet.size === 0
      ? items
      : items.map((item, idx) => {
          const conv = conversionByIdx.get(idx);
          const itemIdKey = item.id?.trim() ?? '';
          const itemNameKey = item.item_name.trim().toLowerCase();
          const matchedFreeInput = hasStableFreeInputKeys
            ? (itemIdKey !== '' && freeInputIdSet.has(itemIdKey)) ||
              (itemNameKey !== '' && freeInputNameSet.has(itemNameKey))
            : freeInputIdxSet.has(idx);
          const isFreeInput = matchedFreeInput && !item.inventory_item_id;
          if (!conv && !isFreeInput) return item;
          return {
            ...item,
            ...(conv
              ? {
                  stock_unit: conv.su,
                  stock_conversion_factor: conv.cf,
                  stock_quantity: conv.sq,
                  stock_unit_price: conv.sp,
                }
              : {}),
            ...(isFreeInput ? { skip_inventory_sync: true } : {}),
          };
        });

  return {
    id: String(row.id),
    expense_category: (row.expense_category as ExpenseCategoryId) || 'pembelian_bahan_baku',
    supplier_name: String(row.supplier_name || ''),
    payee_type: effectivePayeeType,
    invoice_number: String(row.invoice_number || ''),
    total_cost: Number(row.total_cost) || 0,
    payment_method: (row.payment_method as ExpensePaymentMethod) || 'transfer',
    payment_source: effectiveSource,
    payment_term: effectiveTerm,
    payment_status: effectiveStatus,
    due_date: effectiveDueDate,
    paid_at: effectivePaidAt,
    paid_by_name: effectivePaidBy,
    settlement_payment_method: effectiveSettlementMethod,
    settlement_notes: effectiveSettlementNotes,
    notes: cleanNotes,
    purchased_by_name: String(row.purchased_by_name || 'Staff'),
    purchase_date: String(row.purchase_date || new Date().toISOString()),
    items: hydratedItems,
  };
}

/**
 * Merges a hydrated `PurchaseRecord` with locally cached metadata (`brewflow_purchase_meta_v1`).
 * Never lets a missing DB column or legacy fallback default overwrite a saved `'unpaid'` status.
 */
export function mergePurchaseWithLocalMeta(
  p: PurchaseRecord,
  entry?: StoredPurchaseMetaEntry
): PurchaseRecord {
  if (!entry) return p;

  const preferLocalMeta = Boolean(entry.fallback_only);
  const paymentStatus = preferLocalMeta
    ? entry.payment_status ?? p.payment_status
    : p.payment_status ?? entry.payment_status;

  const mergedItems = (() => {
    if (!entry.items || entry.items.length === 0) return p.items;
    if (!p.items || p.items.length === 0) return entry.items;
    const dbDetachedIds = new Set(
      p.items
        .filter((it) => it.skip_inventory_sync && !it.inventory_item_id && it.id)
        .map((it) => it.id!.trim())
    );
    const dbDetachedNames = new Set(
      p.items
        .filter((it) => it.skip_inventory_sync && !it.inventory_item_id && it.item_name)
        .map((it) => it.item_name.trim().toLowerCase())
    );
    if (dbDetachedIds.size === 0 && dbDetachedNames.size === 0) {
      return entry.items;
    }
    return entry.items.map((it) => {
      const idMatch = Boolean(it.id && dbDetachedIds.has(it.id.trim()));
      const nameMatch = dbDetachedNames.has(it.item_name.trim().toLowerCase());
      if (idMatch || nameMatch) {
        return { ...it, inventory_item_id: null, skip_inventory_sync: true };
      }
      return it;
    });
  })();

  return {
    ...p,
    purchase_channel: entry.purchase_channel ?? p.purchase_channel,
    marketplace_name: entry.marketplace_name ?? p.marketplace_name,
    subtotal_before_discount: entry.subtotal_before_discount ?? p.subtotal_before_discount,
    total_item_discount: entry.total_item_discount ?? p.total_item_discount,
    marketplace_voucher_discount:
      entry.marketplace_voucher_discount ?? p.marketplace_voucher_discount,
    shipping_cost: entry.shipping_cost ?? p.shipping_cost,
    service_fee: entry.service_fee ?? p.service_fee,
    total_cost: entry.total_cost ?? p.total_cost,
    items: mergedItems,
    payee_type: preferLocalMeta ? entry.payee_type ?? p.payee_type : p.payee_type ?? entry.payee_type,
    payment_source: preferLocalMeta
      ? entry.payment_source ?? p.payment_source
      : p.payment_source ?? entry.payment_source,
    payment_term: preferLocalMeta
      ? entry.payment_term ?? p.payment_term
      : p.payment_term ?? entry.payment_term,
    payment_status: paymentStatus,
    due_date: preferLocalMeta ? entry.due_date ?? p.due_date : p.due_date ?? entry.due_date,
    paid_at:
      paymentStatus === 'unpaid'
        ? undefined
        : preferLocalMeta
          ? entry.paid_at ?? p.paid_at
          : p.paid_at ?? entry.paid_at,
    paid_by_name: preferLocalMeta
      ? entry.paid_by_name ?? p.paid_by_name
      : p.paid_by_name ?? entry.paid_by_name,
    settlement_payment_method:
      paymentStatus === 'unpaid'
        ? undefined
        : preferLocalMeta
          ? entry.settlement_payment_method ?? p.settlement_payment_method
          : p.settlement_payment_method ?? entry.settlement_payment_method,
    settlement_notes:
      paymentStatus === 'unpaid'
        ? undefined
        : preferLocalMeta
          ? entry.settlement_notes ?? p.settlement_notes
          : p.settlement_notes ?? entry.settlement_notes,
  };
}
