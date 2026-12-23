import { isSupabaseConfigured, supabase } from '../lib/supabase';
import type {
  EmployeeAllowanceLog,
  FinanceIncomeRecord,
  InventoryItem,
  OrderItemRecord,
  OrderRecord,
  PettyCashTransaction,
  PettyCashWeeklyBudget,
  PurchaseItemRecord,
  PurchaseRecord,
  StockOpnameDetailItem,
  StockOpnameLog,
} from '../types';
import { hydratePurchaseRowFromDb } from '../utils/purchaseMetaSync';
import {
  mapEmployeeAllowanceLogRow,
  mapFinanceIncomeRow,
  mapOrderRow,
  mapPettyCashTransactionRow,
  mapPettyCashWeeklyBudgetRow,
  mapStockOpnameDetailRow,
  mapStockOpnameLogRow,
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
  pettyCashWeeklyBudgets: PettyCashWeeklyBudget[];
  employeeAllowances: EmployeeAllowanceLog[];
  opnameLogs: StockOpnameLog[];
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
    if (page.length === 0) break;
    rows.push(...page);
    // Maju sesuai jumlah baris yang diterima: server bisa membatasi hasil per
    // request (max_rows) lebih kecil dari PAGE_SIZE, jadi halaman pendek belum
    // tentu halaman terakhir.
    from += page.length;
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

function shiftYmd(ymd: string, days: number): string {
  const d = new Date(`${ymd}T00:00:00`);
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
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
  inventory?: InventoryItem[];
}): Promise<FinanceReportRangeResult> {
  if (!isSupabaseConfigured || !supabase) {
    return { data: null, error: 'Supabase belum dikonfigurasi.' };
  }

  const client = supabase;
  const { startIso, endIso } = localDateBounds(params.startDate, params.endDate);
  const inventoryMap = new Map((params.inventory ?? []).map((item) => [item.id, item]));

  try {
    const ordersRes = await fetchAllPages<Record<string, unknown>>(() =>
      client
        .from('orders')
        .select('*')
        .gte('created_at', startIso)
        .lte('created_at', endIso)
        .order('created_at', { ascending: true })
        .order('id', { ascending: true })
    );
    if (ordersRes.error) {
      return { data: null, error: `Gagal memuat pesanan: ${ordersRes.error}` };
    }

    const orderIds = ordersRes.rows.map((row) => String(row.id));
    const orderItemsByOrder = new Map<string, OrderItemRecord[]>();
    for (const ids of chunk(orderIds, 100)) {
      const itemsRes = await fetchAllPages<Record<string, unknown>>(() =>
        client.from('order_items').select('*').in('order_id', ids).order('id', { ascending: true })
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
        .order('id', { ascending: true })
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
        .order('id', { ascending: true })
    );
    if (byPaidAt.error && !/does not exist/i.test(byPaidAt.error)) {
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
        client
          .from('purchase_items')
          .select('*')
          .in('purchase_id', ids)
          .order('id', { ascending: true })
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
        .order('id', { ascending: true })
    );
    const pettyCashRes = await fetchAllPages<Record<string, unknown>>(() =>
      client
        .from('petty_cash_transactions')
        .select('*')
        .gte('transaction_date', startIso)
        .lte('transaction_date', endIso)
        .order('transaction_date', { ascending: true })
        .order('id', { ascending: true })
    );

    // Anggaran minimal mencakup minggu yang menyeberang dari bulan sebelumnya
    // (minggu pertama bisa mulai hingga 6 hari sebelum tanggal 1).
    const budgetsRes = await fetchAllPages<Record<string, unknown>>(() =>
      client
        .from('petty_cash_weekly_budgets')
        .select('*')
        .gte('week_start', shiftYmd(params.startDate, -7))
        .lte('week_start', params.endDate)
        .order('week_start', { ascending: true })
    );

    const allowancesRes = await fetchAllPages<Record<string, unknown>>(() =>
      client
        .from('employee_allowance_logs')
        .select('*')
        .gte('consumed_at', startIso)
        .lte('consumed_at', endIso)
        .order('consumed_at', { ascending: true })
        .order('id', { ascending: true })
    );

    const opnameRes = await fetchAllPages<Record<string, unknown>>(() =>
      client
        .from('stock_opname_logs')
        .select('*')
        .gte('completed_at', startIso)
        .lte('completed_at', endIso)
        .order('completed_at', { ascending: true })
        .order('id', { ascending: true })
    );

    let scheduleTitleById = new Map<string, string>();
    if (opnameRes.rows.length > 0) {
      const { data: scheduleRows } = await client
        .from('stock_opname_schedules')
        .select('id,title');
      if (Array.isArray(scheduleRows)) {
        scheduleTitleById = new Map(
          (scheduleRows as Array<Record<string, unknown>>).map((row) => [
            String(row.id),
            String(row.title || 'Stock Opname'),
          ])
        );
      }
    }

    const opnameIds = opnameRes.rows.map((row) => String(row.id));
    const detailsByLog = new Map<string, StockOpnameDetailItem[]>();
    for (const ids of chunk(opnameIds, 100)) {
      const detailsRes = await fetchAllPages<Record<string, unknown>>(() =>
        client
          .from('stock_opname_details')
          .select('*')
          .in('opname_log_id', ids)
          .order('id', { ascending: true })
      );
      if (detailsRes.error) continue;
      for (const row of detailsRes.rows) {
        const logId = String(row.opname_log_id);
        const list = detailsByLog.get(logId) ?? [];
        list.push(mapStockOpnameDetailRow(row, inventoryMap));
        detailsByLog.set(logId, list);
      }
    }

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
        pettyCashWeeklyBudgets: budgetsRes.error
          ? []
          : budgetsRes.rows.map(mapPettyCashWeeklyBudgetRow),
        employeeAllowances: allowancesRes.error
          ? []
          : allowancesRes.rows.map(mapEmployeeAllowanceLogRow),
        opnameLogs: opnameRes.error
          ? []
          : opnameRes.rows.map((row) =>
              mapStockOpnameLogRow(
                row,
                detailsByLog.get(String(row.id)) ?? [],
                {
                  scheduleTitle: row.schedule_id
                    ? scheduleTitleById.get(String(row.schedule_id))
                    : undefined,
                }
              )
            ),
      },
    };
  } catch (err) {
    return {
      data: null,
      error: err instanceof Error ? err.message : 'Gagal memuat data laporan periode.',
    };
  }
}
