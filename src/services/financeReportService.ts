import { isSupabaseConfigured, supabase } from '../lib/supabase';
import type {
  FinanceIncomeRecord,
  OrderItemRecord,
  OrderRecord,
  PettyCashTransaction,
  PurchaseItemRecord,
  PurchaseRecord,
} from '../types';
import { hydratePurchaseRowFromDb } from '../utils/purchaseMetaSync';
import {
  mapFinanceIncomeRow,
  mapOrderRow,
  mapPettyCashTransactionRow,
} from './supabaseHydrationService';

/**
 * Data yang dibutuhkan laporan keuangan untuk SATU rentang tanggal.
 *
 * Hydration aplikasi membatasi jumlah baris (orders 1000, purchases 500). Untuk
 * laporan 3/6/12 bulan batas itu membuat total under-count, jadi laporan memakai
 * query rentang tanggal sendiri dan dipaginasi sampai habis.
 */
export interface FinanceReportRangeData {
  orders: OrderRecord[];
  purchases: PurchaseRecord[];
  financeIncomes: FinanceIncomeRecord[];
  pettyCashTransactions: PettyCashTransaction[];
}

export interface FinanceReportRangeResult {
  data: FinanceReportRangeData | null;
  error?: string;
}

interface PageResult<T> {
  data: T[] | null;
  error: { message: string } | null;
}

interface PageBuilder<T> {
  range: (from: number, to: number) => PromiseLike<PageResult<T>>;
}

const PAGE_SIZE = 1000;
// Batas keras agar satu periode tidak pernah menarik data tanpa henti.
const MAX_ROWS = 50_000;

async function fetchAllPages<T>(
  makeQuery: () => PageBuilder<T>
): Promise<{ rows: T[]; error?: string }> {
  const rows: T[] = [];
  let from = 0;
  while (from < MAX_ROWS) {
    const { data, error } = await makeQuery().range(from, from + PAGE_SIZE - 1);
    if (error) return { rows, error: error.message };
    const page = (data ?? []) as T[];
    rows.push(...page);
    if (page.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }
  return { rows };
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function localDateBounds(startDate: string, endDate: string): { startIso: string; endIso: string } {
  const start = new Date(`${startDate}T00:00:00`);
  const end = new Date(`${endDate}T23:59:59.999`);
  return { startIso: start.toISOString(), endIso: end.toISOString() };
}

/**
 * Ambil order + item, purchase + item, pemasukan manual, dan petty cash untuk
 * rentang tanggal tertentu langsung dari Supabase.
 *
 * `purchases` diambil dari dua sisi:
 * - `purchase_date` di dalam periode (untuk beban akrual Laba Rugi), dan
 * - `paid_at` di dalam periode (untuk kas keluar, termasuk tempo bulan lalu).
 */
export async function fetchFinanceReportRange(params: {
  startDate: string;
  endDate: string;
}): Promise<FinanceReportRangeResult> {
  if (!isSupabaseConfigured || !supabase) {
    return { data: null, error: 'Supabase belum dikonfigurasi.' };
  }

  const client = supabase;
  const { startIso, endIso } = localDateBounds(params.startDate, params.endDate);

  try {
    const ordersRes = await fetchAllPages<Record<string, unknown>>(() =>
      client
        .from('orders')
        .select('*')
        .gte('created_at', startIso)
        .lte('created_at', endIso)
        .order('created_at', { ascending: true })
    );
    if (ordersRes.error) {
      return { data: null, error: `Gagal memuat pesanan: ${ordersRes.error}` };
    }

    const orderIds = ordersRes.rows.map((row) => String(row.id));
    const orderItemsByOrder = new Map<string, OrderItemRecord[]>();
    for (const ids of chunk(orderIds, 100)) {
      const itemsRes = await fetchAllPages<Record<string, unknown>>(() =>
        client.from('order_items').select('*').in('order_id', ids)
      );
      if (itemsRes.error) {
        return { data: null, error: `Gagal memuat item pesanan: ${itemsRes.error}` };
      }
      for (const row of itemsRes.rows) {
        const orderId = String(row.order_id);
        const list = orderItemsByOrder.get(orderId) ?? [];
        list.push({
          id: String(row.id),
          menu_id: String(row.menu_id || ''),
          menu_name: String(row.menu_name || 'Menu'),
          quantity: Number(row.quantity) || 1,
          unit_price: Number(row.unit_price) || 0,
          unit_hpp:
            row.unit_hpp !== null && row.unit_hpp !== undefined ? Number(row.unit_hpp) : undefined,
          subtotal: Number(row.subtotal) || 0,
          notes: row.notes ? String(row.notes) : undefined,
        });
        orderItemsByOrder.set(orderId, list);
      }
    }

    const byPurchaseDate = await fetchAllPages<Record<string, unknown>>(() =>
      client
        .from('purchases')
        .select('*')
        .gte('purchase_date', startIso)
        .lte('purchase_date', endIso)
        .order('purchase_date', { ascending: true })
    );
    if (byPurchaseDate.error) {
      return { data: null, error: `Gagal memuat pembelian: ${byPurchaseDate.error}` };
    }

    const byPaidAt = await fetchAllPages<Record<string, unknown>>(() =>
      client
        .from('purchases')
        .select('*')
        .gte('paid_at', startIso)
        .lte('paid_at', endIso)
        .order('paid_at', { ascending: true })
    );
    if (byPaidAt.error) {
      return { data: null, error: `Gagal memuat pembayaran tempo: ${byPaidAt.error}` };
    }

    const purchaseRowsById = new Map<string, Record<string, unknown>>();
    for (const row of [...byPurchaseDate.rows, ...byPaidAt.rows]) {
      purchaseRowsById.set(String(row.id), row);
    }
    const purchaseRows = Array.from(purchaseRowsById.values());
    const purchaseIds = purchaseRows.map((row) => String(row.id));

    const purchaseItemsByPurchase = new Map<string, PurchaseItemRecord[]>();
    for (const ids of chunk(purchaseIds, 100)) {
      const itemsRes = await fetchAllPages<Record<string, unknown>>(() =>
        client.from('purchase_items').select('*').in('purchase_id', ids)
      );
      if (itemsRes.error) {
        return { data: null, error: `Gagal memuat item pembelian: ${itemsRes.error}` };
      }
      for (const row of itemsRes.rows) {
        const purchaseId = String(row.purchase_id);
        const list = purchaseItemsByPurchase.get(purchaseId) ?? [];
        list.push({
          id: row.id ? String(row.id) : undefined,
          inventory_item_id: row.inventory_item_id ? String(row.inventory_item_id) : null,
          item_name: String(row.item_name || 'Item'),
          unit: String(row.unit || 'pcs'),
          quantity: Number(row.quantity) || 0,
          unit_price: Number(row.unit_price) || 0,
        });
        purchaseItemsByPurchase.set(purchaseId, list);
      }
    }

    // Tabel pemasukan manual & petty cash boleh belum ada (mis. sebelum script
    // SQL dijalankan). Laporan tetap tampil dengan data lain.
    const incomesRes = await fetchAllPages<Record<string, unknown>>(() =>
      client
        .from('finance_incomes')
        .select('*')
        .gte('income_date', startIso)
        .lte('income_date', endIso)
        .order('income_date', { ascending: true })
    );
    const pettyCashRes = await fetchAllPages<Record<string, unknown>>(() =>
      client
        .from('petty_cash_transactions')
        .select('*')
        .gte('transaction_date', startIso)
        .lte('transaction_date', endIso)
        .order('transaction_date', { ascending: true })
    );

    return {
      data: {
        orders: ordersRes.rows.map((row) =>
          mapOrderRow(row, orderItemsByOrder.get(String(row.id)) ?? [])
        ),
        purchases: purchaseRows.map((row) =>
          hydratePurchaseRowFromDb(
            row,
            purchaseItemsByPurchase.get(String(row.id)) ?? []
          )
        ),
        financeIncomes: incomesRes.error ? [] : incomesRes.rows.map(mapFinanceIncomeRow),
        pettyCashTransactions: pettyCashRes.error
          ? []
          : pettyCashRes.rows.map(mapPettyCashTransactionRow),
      },
    };
  } catch (err) {
    return {
      data: null,
      error: err instanceof Error ? err.message : 'Gagal memuat data laporan periode.',
    };
  }
}
