import { isSupabaseConfigured, supabase } from '../lib/supabase';
import type {
  AllowanceCategoryKind,
  AppNotification,
  AssetCondition,
  CalibrationTasteResult,
  CashDenominationCount,
  CashReconciliationStatus,
  CashierShiftRecord,
  CashierShiftStatus,
  Category,
  Customer,
  EmployeeAllowanceLog,
  EmployeeAllowanceQuota,
  EmployeeShiftSchedule,
  ExpenseCategoryId,
  ExpensePaymentMethod,
  FinanceIncomeCategoryId,
  FinanceIncomeRecord,
  InventoryItem,
  InventoryPrepComponent,
  ItemCategoryType,
  MemberRedemptionLog,
  MemberTier,
  MembershipProgramConfig,
  MenuItem,
  MenuRecipeItem,
  OperationalNotificationType,
  OrderItemRecord,
  OrderRecord,
  OrderStatus,
  OrderType,
  PageId,
  PaymentMethod,
  PettyCashCategoryId,
  PettyCashEntryType,
  PettyCashTransaction,
  PettyCashWeeklyBudget,
  PurchaseItemRecord,
  PurchaseRecord,
  RestockRequestRecord,
  RestockRequestStatus,
  ShiftCalibrationRecord,
  ShiftFinancialSnapshot,
  ShiftScheduleType,
  ShiftStation,
  StockOpnameDetailItem,
  StockOpnameLog,
  StockOpnameSchedule,
  StoreSettings,
  StoreVideoItem,
  ThermalPrinterConnectionType,
  UserRole,
  UsernameLoginAuditLog,
  VendorRecord,
  VoucherRecord,
  VoucherSchemeType,
  WhatsAppEventType,
  WhatsAppLogEntry,
} from '../types';
import type { SupabaseSyncStatus } from './posService';
import { fetchInventoryPrepComponents } from './inventoryPrepService';
import { normalizeOrderStatus } from '../utils/financeAnalytics';
import { normalizeEmployeeRole } from '../utils/googleAuth';
import { hydratePurchaseRowFromDb } from '../utils/purchaseMetaSync';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Supabase PostgREST membatasi jumlah baris per request (default max_rows = 1000).
 * `.limit(5000)` TIDAK mengembalikan 5000 baris — server tetap memotong di 1000,
 * sehingga item pesanan/pembelian bisa hilang diam-diam (struk kosong, HPP 0).
 * Helper ini memaginasi dengan `.range()` sampai habis.
 */
export const HYDRATION_PAGE_SIZE = 1000;
export const HYDRATION_MAX_ROWS = 50_000;

interface RangePageResult<T> {
  data: T[] | null;
  error: { message: string } | null;
}

interface RangeQuery<T> {
  range: (
    from: number,
    to: number
  ) => PromiseLike<RangePageResult<T>>;
}

export async function fetchAllRows<T>(
  makeQuery: () => RangeQuery<T>,
  maxRows = HYDRATION_MAX_ROWS
): Promise<{ data: T[]; error: { message: string } | null }> {
  const rows: T[] = [];
  let from = 0;
  while (from < maxRows) {
    const { data, error } = await makeQuery().range(from, from + HYDRATION_PAGE_SIZE - 1);
    if (error) return { data: rows, error };
    const page = data ?? [];
    if (page.length === 0) break;
    rows.push(...page);
    // Maju sesuai jumlah baris yang benar-benar diterima. Jika PostgREST
    // dikonfigurasi dengan max_rows lebih kecil dari HYDRATION_PAGE_SIZE,
    // halaman pendek BUKAN berarti data habis; loop baru berhenti saat
    // halaman kosong atau batas maxRows tercapai.
    from += page.length;
  }
  return { data: rows, error: null };
}

export function chunkIds(ids: string[], size = 100): string[][] {
  const safeSize = Math.max(1, Math.floor(size));
  const out: string[][] = [];
  for (let i = 0; i < ids.length; i += safeSize) {
    out.push(ids.slice(i, i + safeSize));
  }
  return out;
}

/**
 * Saat hydration ulang, jangan hapus item pesanan yang sudah ada di state lokal
 * hanya karena respons remote datang dengan daftar item kosong (mis. query
 * order_items gagal sementara / terpotong). Data remote dengan item lengkap
 * tetap menang.
 */
export function mergeHydratedOrders(
  prev: OrderRecord[],
  remoteOrders: OrderRecord[]
): OrderRecord[] {
  const prevById = new Map(prev.map((o) => [o.id, o]));
  const prevByNumber = new Map(prev.map((o) => [o.order_number, o]));

  const mergedRemote = remoteOrders.map((remote) => {
    if (remote.items.length > 0) return remote;
    const local = prevById.get(remote.id) ?? prevByNumber.get(remote.order_number);
    if (!local || local.items.length === 0) return remote;
    return { ...remote, items: local.items };
  });

  const remoteIds = new Set(mergedRemote.map((o) => o.id));
  const remoteNumbers = new Set(mergedRemote.map((o) => o.order_number));
  const unsyncedLocal = prev.filter(
    (o) =>
      (o.sync_status === 'pending_sync' || o.sync_status === 'local') &&
      !remoteIds.has(o.id) &&
      !remoteNumbers.has(o.order_number)
  );
  return unsyncedLocal.length > 0 ? [...unsyncedLocal, ...mergedRemote] : mergedRemote;
}

/**
 * Padanan `mergeHydratedOrders` untuk pembelian: jika query `purchase_items`
 * gagal sementara, jangan kosongkan daftar item pembelian yang sudah ada di lokal.
 */
export function mergeHydratedPurchases(
  prev: PurchaseRecord[],
  remotePurchases: PurchaseRecord[]
): PurchaseRecord[] {
  const prevById = new Map(prev.map((p) => [p.id, p]));
  const prevByInvoice = new Map(
    prev.map((p) => [p.invoice_number.trim().toLowerCase(), p])
  );
  return remotePurchases.map((remote) => {
    if (remote.items.length > 0) return remote;
    const local =
      prevById.get(remote.id) ??
      prevByInvoice.get(remote.invoice_number.trim().toLowerCase());
    if (!local || local.items.length === 0) return remote;
    return { ...remote, items: local.items };
  });
}

export function isUuid(value: string | null | undefined): boolean {
  return typeof value === 'string' && UUID_REGEX.test(value.trim());
}

export interface HydratedSupabaseData {
  categories?: Category[];
  inventory?: InventoryItem[];
  inventoryCostAccessBlocked?: boolean;
  inventoryPrepComponents?: InventoryPrepComponent[];
  menus?: MenuItem[];
  recipesHydrated?: boolean;
  customers?: Customer[];
  orders?: OrderRecord[];
  purchases?: PurchaseRecord[];
  opnameSchedules?: StockOpnameSchedule[];
  opnameLogs?: StockOpnameLog[];
  settings?: Partial<StoreSettings>;
  membershipProgram?: MembershipProgramConfig;
  redemptionLogs?: MemberRedemptionLog[];
  storeVideos?: StoreVideoItem[];
  vouchers?: VoucherRecord[];
  vendors?: VendorRecord[];
  restockRequests?: RestockRequestRecord[];
  customNotifications?: AppNotification[];
  whatsappLogs?: WhatsAppLogEntry[];
  loginAuditLogs?: UsernameLoginAuditLog[];
  cashierShifts?: CashierShiftRecord[];
  pettyCashTransactions?: PettyCashTransaction[];
  pettyCashWeeklyBudgets?: PettyCashWeeklyBudget[];
  employeeShiftSchedules?: EmployeeShiftSchedule[];
  employeeAllowanceQuotas?: Record<string, EmployeeAllowanceQuota>;
  employeeAllowances?: EmployeeAllowanceLog[];
  shiftCalibrations?: ShiftCalibrationRecord[];
  financeIncomes?: FinanceIncomeRecord[];
}

export function mapStoreSettingsRow(
  s: Record<string, unknown>,
  defaultSettings: StoreSettings
): Partial<StoreSettings> {
  const parsedRecapHours = Number(s.whatsapp_periodic_recap_hours);
  const validPrinterModes: ThermalPrinterConnectionType[] = [
    'browser',
    'bluetooth',
    'rawbt',
    'usb_serial',
    'network',
  ];
  const mappedPrinterType =
    typeof s.printer_connection_type === 'string' &&
    validPrinterModes.includes(s.printer_connection_type as ThermalPrinterConnectionType)
      ? (s.printer_connection_type as ThermalPrinterConnectionType)
      : undefined;

  return {
    shopName: typeof s.shop_name === 'string' ? s.shop_name : defaultSettings.shopName,
    address: typeof s.address === 'string' ? s.address : defaultSettings.address,
    phone: typeof s.phone === 'string' ? s.phone : defaultSettings.phone,
    customerServiceContact:
      typeof s.customer_service_contact === 'string'
        ? s.customer_service_contact
        : defaultSettings.customerServiceContact,
    shopLogoUrl: typeof s.shop_logo_url === 'string' ? s.shop_logo_url : null,
    taxEnabled: typeof s.tax_enabled === 'boolean' ? s.tax_enabled : defaultSettings.taxEnabled,
    taxPercent:
      typeof s.tax_percent === 'number'
        ? s.tax_percent
        : Number(s.tax_percent) || defaultSettings.taxPercent,
    taxLabel: typeof s.tax_label === 'string' ? s.tax_label : defaultSettings.taxLabel,
    receiptPaperWidth: s.receipt_paper_width === '80mm' ? '80mm' : '58mm',
    receiptHeaderText:
      typeof s.receipt_header_text === 'string'
        ? s.receipt_header_text
        : defaultSettings.receiptHeaderText,
    receiptFooterText:
      typeof s.receipt_footer_text === 'string'
        ? s.receipt_footer_text
        : defaultSettings.receiptFooterText,
    receiptShowLogo:
      typeof s.receipt_show_logo === 'boolean'
        ? s.receipt_show_logo
        : defaultSettings.receiptShowLogo,
    receiptShowCashierAndTable:
      typeof s.receipt_show_cashier_and_table === 'boolean'
        ? s.receipt_show_cashier_and_table
        : defaultSettings.receiptShowCashierAndTable,
    receiptShowMemberInfo:
      typeof s.receipt_show_member_info === 'boolean'
        ? s.receipt_show_member_info
        : defaultSettings.receiptShowMemberInfo,
    receiptShowCustomerService:
      typeof s.receipt_show_customer_service === 'boolean'
        ? s.receipt_show_customer_service
        : defaultSettings.receiptShowCustomerService,
    ...(mappedPrinterType ? { printerConnectionType: mappedPrinterType } : {}),
    whatsappGatewayProvider:
      s.whatsapp_gateway_provider === 'wablas'
        ? 'wablas'
        : s.whatsapp_gateway_provider === 'fonnte'
          ? 'fonnte'
          : defaultSettings.whatsappGatewayProvider,
    whatsappGatewayUrl:
      typeof s.whatsapp_gateway_url === 'string' && s.whatsapp_gateway_url.trim()
        ? s.whatsapp_gateway_url.trim()
        : defaultSettings.whatsappGatewayUrl,
    whatsappOwnerPhone:
      typeof s.whatsapp_owner_phone === 'string'
        ? s.whatsapp_owner_phone
        : defaultSettings.whatsappOwnerPhone,
    whatsappManagerPhone:
      typeof s.whatsapp_manager_phone === 'string'
        ? s.whatsapp_manager_phone
        : defaultSettings.whatsappManagerPhone,
    whatsappAutoReceipt:
      typeof s.whatsapp_auto_receipt === 'boolean'
        ? s.whatsapp_auto_receipt
        : defaultSettings.whatsappAutoReceipt,
    whatsappAutoOpnameReminder:
      typeof s.whatsapp_auto_opname_reminder === 'boolean'
        ? s.whatsapp_auto_opname_reminder
        : defaultSettings.whatsappAutoOpnameReminder,
    whatsappAutoLowStock:
      typeof s.whatsapp_auto_low_stock === 'boolean'
        ? s.whatsapp_auto_low_stock
        : defaultSettings.whatsappAutoLowStock,
    whatsappAutoShiftAlert:
      typeof s.whatsapp_auto_shift_alert === 'boolean'
        ? s.whatsapp_auto_shift_alert
        : defaultSettings.whatsappAutoShiftAlert,
    whatsappAutoRestockRequest:
      typeof s.whatsapp_auto_restock_request === 'boolean'
        ? s.whatsapp_auto_restock_request
        : defaultSettings.whatsappAutoRestockRequest,
    whatsappAutoPeriodicRecap:
      typeof s.whatsapp_auto_periodic_recap === 'boolean'
        ? s.whatsapp_auto_periodic_recap
        : defaultSettings.whatsappAutoPeriodicRecap,
    whatsappPeriodicRecapHours:
      Number.isFinite(parsedRecapHours) && parsedRecapHours >= 1
        ? Math.round(parsedRecapHours)
        : defaultSettings.whatsappPeriodicRecapHours,
    ownerLoginAlertEmail:
      typeof s.owner_login_alert_email === 'string' && s.owner_login_alert_email.trim()
        ? s.owner_login_alert_email
        : defaultSettings.ownerLoginAlertEmail,
  };
}

/**
 * Reads `menus` without ever downloading legacy multi-megabyte base64 photos.
 *
 * Why: old rows stored base64 photos directly in `menus.image_url`. A plain
 * `select('*')` then returned tens of megabytes, hit Postgres' statement timeout
 * (HTTP 500 / SQLSTATE 57014) and the 15-second poll failed silently, so price
 * changes never reached other devices. Realtime also drops UPDATE payloads that
 * are too large for the same reason.
 *
 * The catalog columns are fetched first (small), then cloud photo URLs are
 * fetched in a second cheap query. `data:` photos are skipped on purpose; they
 * stay local-only and the owner is expected to re-upload them to Storage.
 */
async function fetchMenuRowsWithSafePhotos(): Promise<{
  data: Array<Record<string, unknown> & { image_url?: string | null }> | null;
  error: { code?: string; message?: string } | null;
}> {
  if (!supabase) return { data: null, error: { message: 'Supabase belum dikonfigurasi' } };

  const baseColumns = 'id, category_id, name, description, selling_price, is_available';

  let menuRows: Array<Record<string, unknown>> | null = null;
  let menuError: { code?: string; message?: string } | null = null;

  const withToneRes = await supabase
    .from('menus')
    .select(`${baseColumns}, visual_tone`)
    .order('name', { ascending: true })
    .limit(1000);

  menuRows = Array.isArray(withToneRes.data) ? withToneRes.data : null;
  menuError = withToneRes.error;

  // Older schemas may not have `visual_tone` yet; keep the catalog readable.
  if (menuError && isMissingColumnError(menuError)) {
    const withoutToneRes = await supabase
      .from('menus')
      .select(baseColumns)
      .order('name', { ascending: true })
      .limit(1000);
    menuRows = Array.isArray(withoutToneRes.data) ? withoutToneRes.data : null;
    menuError = withoutToneRes.error;
  }
  if (menuError) {
    return { data: null, error: menuError };
  }

  const rows = menuRows ?? [];

  // Cloud URLs are short. Excluding `data:` keeps the request tiny even while
  // legacy base64 photos are still present in the table.
  const photoById = new Map<string, string>();
  const photoRes = await supabase
    .from('menus')
    .select('id, image_url')
    .not('image_url', 'like', 'data:%')
    .limit(1000);
  if (!photoRes.error && Array.isArray(photoRes.data)) {
    for (const row of photoRes.data) {
      const url = typeof row.image_url === 'string' ? row.image_url.trim() : '';
      if (url) photoById.set(String(row.id), url);
    }
  }

  return {
    data: rows.map((row) => ({
      ...row,
      image_url: photoById.get(String(row.id)) ?? null,
    })),
    error: null,
  };
}

export function mapOrderRow(
  row: Record<string, unknown>,
  items: OrderItemRecord[]
): OrderRecord {
  return {
    id: String(row.id),
    order_number: String(row.order_number),
    cashier_id: String(row.cashier_id || ''),
    cashier_name: String(row.cashier_name || 'Kasir'),
    customer_id: row.customer_id ? String(row.customer_id) : null,
    customer_name: row.customer_name ? String(row.customer_name) : null,
    order_type: (row.order_type as OrderType) || 'dine_in',
    table_number: String(row.table_number || ''),
    subtotal: Number(row.subtotal) || 0,
    discount_amount: Number(row.discount_amount) || 0,
    voucher_code: row.voucher_code ? String(row.voucher_code) : null,
    voucher_discount_amount: Number(row.voucher_discount_amount) || 0,
    tax_amount: Number(row.tax_amount) || 0,
    total_amount: Number(row.total_amount) || 0,
    points_earned:
      row.points_earned !== null && row.points_earned !== undefined
        ? Number(row.points_earned)
        : undefined,
    payment_method: (row.payment_method as PaymentMethod) || 'cash',
    status: normalizeOrderStatus(
      typeof row.status === 'string' ? row.status : null,
      typeof row.notes === 'string' ? row.notes : null
    ),
    sync_status: 'synced',
    notes: String(row.notes || ''),
    items,
    created_at: String(row.created_at || new Date().toISOString()),
  };
}

export function mapStockOpnameDetailRow(
  row: Record<string, unknown>,
  inventoryMap?: Map<string, InventoryItem>
): StockOpnameDetailItem {
  const inv = row.inventory_item_id ? inventoryMap?.get(String(row.inventory_item_id)) : undefined;
  const systemStock = Number(row.system_stock) || 0;
  const actualStock = Number(row.actual_stock) || 0;
  const computedVariance = Number((actualStock - systemStock).toFixed(2));
  return {
    inventory_item_id: String(row.inventory_item_id || ''),
    item_name: String(row.item_name || inv?.name || 'Item'),
    sku: String(row.sku || inv?.sku || ''),
    unit: String(row.unit || inv?.unit || 'pcs'),
    system_stock: systemStock,
    actual_stock: actualStock,
    variance:
      row.variance !== null && row.variance !== undefined && Number(row.variance) !== 0
        ? Number(row.variance)
        : computedVariance,
    unit_price: Number(row.unit_price) || inv?.last_purchase_price || 0,
    reason: row.reason ? String(row.reason) : undefined,
  };
}

export function mapStockOpnameLogRow(
  row: Record<string, unknown>,
  details: StockOpnameDetailItem[],
  options?: { scheduleTitle?: string }
): StockOpnameLog {
  const schedId = row.schedule_id ? String(row.schedule_id) : null;
  return {
    id: String(row.id),
    schedule_id: schedId,
    schedule_title: String(row.schedule_title || options?.scheduleTitle || 'Stock Opname'),
    performed_by_name: String(row.performed_by_name || 'Staff'),
    notes: String(row.notes || ''),
    total_items_checked: Number(row.total_items_checked) || details.length,
    discrepancy_count:
      Number(row.discrepancy_count) || details.filter((d) => d.variance !== 0).length,
    completed_at: String(row.completed_at || new Date().toISOString()),
    whatsapp_sent: Boolean(row.whatsapp_sent),
    details,
  };
}

/**
 * Hydrates all operational BrewFlow POS tables from Supabase in parallel.
 * - Returns `[]` for tables whose query succeeded with 0 rows (prevents demo seed data leakage!).
 * - Falls back to safe RPCs (`get_pos_stock_levels`, `get_pos_store_settings`) for Cashier role
 *   where strict RLS restricts direct access to cost/secret columns.
 */
export async function hydrateAllTablesFromSupabase(
  defaultSettings: StoreSettings
): Promise<HydratedSupabaseData | null> {
  if (!isSupabaseConfigured || !supabase) return null;

  // Paged fetch that mimics the `{ data, error }` shape of a regular Supabase response.
  // Every table below may exceed PostgREST's per-request row cap (default 1000) over time,
  // so completeness-critical tables are paginated instead of using `.limit(5000)`.
  const paged = <T,>(makeQuery: () => RangeQuery<T>) =>
    fetchAllRows<T>(makeQuery).then((res) => ({
      data: res.error ? null : res.data,
      error: res.error,
    }));

  const client = supabase;
  const [
    catRes,
    invRes,
    menuRes,
    recipeRes,
    custRes,
    orderRes,
    purchaseRes,
    scheduleRes,
    opnameLogRes,
    opnameDetailRes,
    settingsRes,
    membershipRes,
    redemptionRes,
    videoRes,
    voucherRes,
    vendorRes,
    restockRes,
    notifRes,
    waLogRes,
    loginAuditRes,
    cashierShiftRes,
    pettyCashTxRes,
    pettyCashBudgetRes,
    employeeShiftRes,
    allowanceQuotaRes,
    allowanceLogRes,
    shiftCalibrationRes,
    financeIncomeRes,
  ] = await Promise.allSettled([
    client.from('categories').select('*').order('sort_order', { ascending: true }),
    paged<Record<string, unknown>>(() =>
      client
        .from('inventory_items')
        .select('*')
        .order('name', { ascending: true })
        .order('id', { ascending: true })
    ),
    fetchMenuRowsWithSafePhotos(),
    paged<Record<string, unknown>>(() =>
      client.from('menu_recipes').select('*').order('id', { ascending: true })
    ),
    paged<Record<string, unknown>>(() =>
      client
        .from('customers')
        .select('*')
        .order('created_at', { ascending: false })
        .order('id', { ascending: true })
    ),
    client.from('orders').select('*').order('created_at', { ascending: false }).limit(1000),
    client.from('purchases').select('*').order('purchase_date', { ascending: false }).limit(500),
    client.from('stock_opname_schedules').select('*'),
    client
      .from('stock_opname_logs')
      .select('*')
      .order('completed_at', { ascending: false })
      .limit(200),
    paged<Record<string, unknown>>(() =>
      client.from('stock_opname_details').select('*').order('id', { ascending: true })
    ),
    client.from('store_settings').select('*').eq('id', 'default').maybeSingle(),
    client.from('membership_program_settings').select('*').eq('id', 'default').maybeSingle(),
    client
      .from('member_redemption_logs')
      .select('*')
      .order('redeemed_at', { ascending: false })
      .limit(300),
    client.from('store_videos').select('*').order('sort_order', { ascending: true }),
    client.from('vouchers').select('*').order('created_at', { ascending: false }),
    client.from('vendors').select('*').order('created_at', { ascending: false }),
    client.from('restock_requests').select('*').limit(200),
    client.from('operational_notifications').select('*').limit(100),
    client.from('whatsapp_logs').select('*').order('sent_at', { ascending: false }).limit(200),
    client.from('login_audit_logs').select('*').order('logged_in_at', { ascending: false }).limit(100),
    client.from('cashier_shifts').select('*').order('started_at', { ascending: false }).limit(120),
    client
      .from('petty_cash_transactions')
      .select('*')
      .order('transaction_date', { ascending: false })
      .limit(500),
    client
      .from('petty_cash_weekly_budgets')
      .select('*')
      .order('week_start', { ascending: false })
      .limit(52),
    client
      .from('employee_shift_schedules')
      .select('*')
      .order('date', { ascending: false })
      .limit(1000),
    client.from('employee_allowance_quotas').select('*').limit(300),
    client
      .from('employee_allowance_logs')
      .select('*')
      .order('consumed_at', { ascending: false })
      .limit(500),
    client
      .from('shift_calibrations')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(300),
    paged<Record<string, unknown>>(() =>
      client
        .from('finance_incomes')
        .select('*')
        .order('income_date', { ascending: false })
        .order('id', { ascending: true })
    ),
  ]);

  // Item pesanan & item pembelian diambil HANYA untuk ID yang benar-benar ter-hydrate,
  // dipecah per 100 ID + dipaginasi, supaya tidak terpotong batas baris PostgREST.
  const fetchChildRowsForIds = async (
    table: 'order_items' | 'purchase_items',
    parentColumn: 'order_id' | 'purchase_id',
    parentRows: Array<Record<string, unknown>> | null
  ): Promise<{ rows: Record<string, unknown>[]; failed: boolean }> => {
    if (!parentRows || parentRows.length === 0) return { rows: [], failed: false };
    const ids = parentRows.map((row) => String(row.id));
    const rows: Record<string, unknown>[] = [];
    for (const chunk of chunkIds(ids, 100)) {
      const res = await fetchAllRows<Record<string, unknown>>(() =>
        client
          .from(table)
          .select('*')
          .in(parentColumn, chunk)
          .order('id', { ascending: true })
      );
      if (res.error) return { rows, failed: true };
      rows.push(...res.data);
    }
    return { rows, failed: false };
  };

  const orderItemFetch = await fetchChildRowsForIds(
    'order_items',
    'order_id',
    orderRes.status === 'fulfilled' && !orderRes.value.error && Array.isArray(orderRes.value.data)
      ? (orderRes.value.data as Array<Record<string, unknown>>)
      : null
  );
  const purchaseItemFetch = await fetchChildRowsForIds(
    'purchase_items',
    'purchase_id',
    purchaseRes.status === 'fulfilled' &&
      !purchaseRes.value.error &&
      Array.isArray(purchaseRes.value.data)
      ? (purchaseRes.value.data as Array<Record<string, unknown>>)
      : null
  );
  const orderItemRes = {
    status: orderItemFetch.failed ? ('rejected' as const) : ('fulfilled' as const),
    value: { data: orderItemFetch.rows, error: orderItemFetch.failed ? { message: 'gagal' } : null },
  };
  const purchaseItemRes = {
    status: purchaseItemFetch.failed ? ('rejected' as const) : ('fulfilled' as const),
    value: {
      data: purchaseItemFetch.rows,
      error: purchaseItemFetch.failed ? { message: 'gagal' } : null,
    },
  };

  const result: HydratedSupabaseData = {};

  if (catRes.status === 'fulfilled' && !catRes.value.error && Array.isArray(catRes.value.data)) {
    result.categories = catRes.value.data.map((row) => ({
      id: String(row.id),
      name: String(row.name),
      icon_name: (row.icon_name as Category['icon_name']) || 'coffee',
      sort_order: Number(row.sort_order) || 0,
    }));
  }

  let inventoryMap = new Map<string, InventoryItem>();
  if (
    invRes.status === 'fulfilled' &&
    !invRes.value.error &&
    Array.isArray(invRes.value.data) &&
    invRes.value.data.length > 0
  ) {
    const mappedInv: InventoryItem[] = invRes.value.data.map((row) => ({
      id: String(row.id),
      name: String(row.name),
      sku: String(row.sku || ''),
      category_type: (row.category_type as ItemCategoryType) || 'raw_material',
      expense_category: (row.expense_category as ExpenseCategoryId) || undefined,
      unit: String(row.unit || 'pcs'),
      current_stock: Number(row.current_stock) || 0,
      min_stock_threshold: Number(row.min_stock_threshold) || 0,
      last_purchase_price: Number(row.last_purchase_price) || 0,
      asset_condition: (row.asset_condition as AssetCondition) || undefined,
      updated_at: String(row.updated_at || new Date().toISOString()),
    }));
    result.inventory = mappedInv;
    result.inventoryCostAccessBlocked = false;
    inventoryMap = new Map(mappedInv.map((item) => [item.id, item]));
  } else {
    // Fallback for Cashier role blocked by strict RLS on `inventory_items` (no cost/HPP exposed)
    try {
      const { data: safeStockRows, error: rpcErr } = await supabase.rpc('get_pos_stock_levels');
      if (!rpcErr && Array.isArray(safeStockRows)) {
        const mappedInv: InventoryItem[] = safeStockRows.map((row: Record<string, unknown>) => ({
          id: String(row.id),
          name: String(row.name),
          sku: String(row.sku || ''),
          category_type: (row.category_type as ItemCategoryType) || 'raw_material',
          expense_category: (row.expense_category as ExpenseCategoryId) || undefined,
          unit: String(row.unit || 'pcs'),
          current_stock: Number(row.current_stock) || 0,
          min_stock_threshold: Number(row.min_stock_threshold) || 0,
          last_purchase_price: 0,
          asset_condition: (row.asset_condition as AssetCondition) || undefined,
          updated_at: String(row.updated_at || new Date().toISOString()),
        }));
        result.inventory = mappedInv;
        result.inventoryCostAccessBlocked = safeStockRows.length > 0;
        inventoryMap = new Map(mappedInv.map((item) => [item.id, item]));
      } else if (
        invRes.status === 'fulfilled' &&
        !invRes.value.error &&
        Array.isArray(invRes.value.data)
      ) {
        result.inventory = [];
        result.inventoryCostAccessBlocked = false;
      }
    } catch {
      if (invRes.status === 'fulfilled' && !invRes.value.error && Array.isArray(invRes.value.data)) {
        result.inventory = [];
        result.inventoryCostAccessBlocked = false;
      }
    }
  }

  // Relasi prep -> bahan induk (opsional; [] jika SQL P3 belum dijalankan).
  result.inventoryPrepComponents = await fetchInventoryPrepComponents();

  if (menuRes.status === 'fulfilled' && !menuRes.value.error && Array.isArray(menuRes.value.data)) {
    const rawRecipeRows =
      recipeRes.status === 'fulfilled' &&
      !recipeRes.value.error &&
      Array.isArray(recipeRes.value.data)
        ? recipeRes.value.data
        : null;
    result.recipesHydrated = rawRecipeRows !== null;
    const recipeList: MenuRecipeItem[] = rawRecipeRows
      ? rawRecipeRows.map((r) => ({
          id: String(r.id),
          menu_id: String(r.menu_id),
          inventory_item_id: String(r.inventory_item_id),
          quantity_needed: Number(r.quantity_needed) || 0,
        }))
      : [];

    const recipesByMenu = new Map<string, MenuRecipeItem[]>();
    for (const r of recipeList) {
      const list = recipesByMenu.get(r.menu_id) ?? [];
      list.push(r);
      recipesByMenu.set(r.menu_id, list);
    }

    result.menus = menuRes.value.data.map((row) => ({
      id: String(row.id),
      category_id: String(row.category_id || ''),
      name: String(row.name),
      description: String(row.description || ''),
      image_url: row.image_url ? String(row.image_url) : undefined,
      selling_price: Number(row.selling_price) || 0,
      is_available: row.is_available !== false,
      visual_tone: (row.visual_tone as MenuItem['visual_tone']) || 'espresso',
      recipes: recipesByMenu.get(String(row.id)) ?? [],
    }));
  }

  if (custRes.status === 'fulfilled' && !custRes.value.error && Array.isArray(custRes.value.data)) {
    result.customers = custRes.value.data.map((row) => ({
      id: String(row.id),
      name: String(row.name),
      phone_number: String(row.phone_number || ''),
      email: String(row.email || ''),
      points: Number(row.points) || 0,
      tier: (row.tier as MemberTier) || 'Silver',
      total_spent: Number(row.total_spent) || 0,
      created_at: String(row.created_at || new Date().toISOString()),
    }));
  }

  if (orderRes.status === 'fulfilled' && !orderRes.value.error && Array.isArray(orderRes.value.data)) {
    const itemsByOrder = new Map<string, OrderItemRecord[]>();
    if (orderItemRes.status === 'fulfilled' && !orderItemRes.value.error && Array.isArray(orderItemRes.value.data)) {
      for (const row of orderItemRes.value.data) {
        const orderId = String(row.order_id);
        const list = itemsByOrder.get(orderId) ?? [];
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
        itemsByOrder.set(orderId, list);
      }
    }

    result.orders = orderRes.value.data.map((row) =>
      mapOrderRow(row as Record<string, unknown>, itemsByOrder.get(String(row.id)) ?? [])
    );
  }

  if (purchaseRes.status === 'fulfilled' && !purchaseRes.value.error && Array.isArray(purchaseRes.value.data)) {
    const itemsByPurchase = new Map<string, PurchaseItemRecord[]>();
    if (purchaseItemRes.status === 'fulfilled' && !purchaseItemRes.value.error && Array.isArray(purchaseItemRes.value.data)) {
      for (const row of purchaseItemRes.value.data) {
        const pid = String(row.purchase_id);
        const inv = row.inventory_item_id ? inventoryMap.get(String(row.inventory_item_id)) : undefined;
        const list = itemsByPurchase.get(pid) ?? [];
        list.push({
          id: row.id ? String(row.id) : undefined,
          inventory_item_id: row.inventory_item_id ? String(row.inventory_item_id) : null,
          item_name: String(row.item_name || inv?.name || 'Item'),
          unit: String(row.unit || inv?.unit || 'pcs'),
          quantity: Number(row.quantity) || 0,
          unit_price: Number(row.unit_price) || 0,
        });
        itemsByPurchase.set(pid, list);
      }
    }

    result.purchases = purchaseRes.value.data.map((row) =>
      hydratePurchaseRowFromDb(
        row as Record<string, unknown>,
        itemsByPurchase.get(String(row.id)) ?? []
      )
    );
  }

  let scheduleTitleMap = new Map<string, string>();
  if (scheduleRes.status === 'fulfilled' && !scheduleRes.value.error && Array.isArray(scheduleRes.value.data)) {
    const mappedSchedules: StockOpnameSchedule[] = scheduleRes.value.data.map((row) => ({
      id: String(row.id),
      title: String(row.title),
      frequency: row.frequency,
      execution_time: String(row.execution_time || '21:00').slice(0, 5),
      day_of_week: row.day_of_week ?? undefined,
      day_of_month: row.day_of_month ?? undefined,
      target_category: row.target_category,
      is_active: row.is_active !== false,
      is_due_now: Boolean(row.is_due_now),
      last_completed_at: row.last_completed_at ? String(row.last_completed_at) : undefined,
    }));
    result.opnameSchedules = mappedSchedules;
    scheduleTitleMap = new Map(mappedSchedules.map((s) => [s.id, s.title]));
  }

  if (opnameLogRes.status === 'fulfilled' && !opnameLogRes.value.error && Array.isArray(opnameLogRes.value.data)) {
    const detailsByLog = new Map<string, StockOpnameDetailItem[]>();
    if (opnameDetailRes.status === 'fulfilled' && !opnameDetailRes.value.error && Array.isArray(opnameDetailRes.value.data)) {
      for (const row of opnameDetailRes.value.data) {
        const logId = String(row.opname_log_id);
        const list = detailsByLog.get(logId) ?? [];
        list.push(mapStockOpnameDetailRow(row as Record<string, unknown>, inventoryMap));
        detailsByLog.set(logId, list);
      }
    }

    result.opnameLogs = opnameLogRes.value.data.map((row) => {
      const logId = String(row.id);
      const details = detailsByLog.get(logId) ?? [];
      const schedId = row.schedule_id ? String(row.schedule_id) : null;
      return mapStockOpnameLogRow(row as Record<string, unknown>, details, {
        scheduleTitle: schedId ? scheduleTitleMap.get(schedId) : undefined,
      });
    });
  }

  if (settingsRes.status === 'fulfilled' && !settingsRes.value.error && settingsRes.value.data) {
    result.settings = mapStoreSettingsRow(
      settingsRes.value.data as Record<string, unknown>,
      defaultSettings
    );
  } else {
    // Fallback for Cashier role blocked by strict RLS on `store_settings`
    try {
      const { data: safeSettings, error: safeErr } = await supabase.rpc('get_pos_store_settings');
      if (!safeErr && safeSettings && typeof safeSettings === 'object') {
        result.settings = mapStoreSettingsRow(
          safeSettings as Record<string, unknown>,
          defaultSettings
        );
      }
    } catch {
      // Ignore if RPC not yet deployed
    }
  }

  if (
    membershipRes.status === 'fulfilled' &&
    !membershipRes.value.error &&
    membershipRes.value.data &&
    typeof membershipRes.value.data.config === 'object'
  ) {
    result.membershipProgram = membershipRes.value.data.config as MembershipProgramConfig;
  }

  if (
    redemptionRes.status === 'fulfilled' &&
    !redemptionRes.value.error &&
    Array.isArray(redemptionRes.value.data)
  ) {
    result.redemptionLogs = redemptionRes.value.data.map((row) => ({
      id: String(row.id),
      customer_id: String(row.customer_id || ''),
      customer_name: String(row.customer_name || ''),
      reward_id: row.reward_id ? String(row.reward_id) : undefined,
      promo_id: row.promo_id ? String(row.promo_id) : undefined,
      label: String(row.label || ''),
      points_spent: Number(row.points_spent) || 0,
      redeemed_at: String(row.redeemed_at || new Date().toISOString()),
    }));
  }

  if (videoRes.status === 'fulfilled' && !videoRes.value.error && Array.isArray(videoRes.value.data)) {
    result.storeVideos = videoRes.value.data.map((row) => ({
      id: String(row.id),
      title: String(row.title),
      subtitle: row.subtitle ? String(row.subtitle) : undefined,
      source_type: (row.source_type as StoreVideoItem['source_type']) || 'mp4',
      url: String(row.url),
      embed_url: row.embed_url ? String(row.embed_url) : undefined,
      is_active: row.is_active !== false,
      show_promo_ticker: row.show_promo_ticker !== false,
      created_by_name: String(row.created_by_name || 'BrewFlow Staff'),
      created_at: String(row.created_at || new Date().toISOString()),
    }));
  }

  if (voucherRes.status === 'fulfilled' && !voucherRes.value.error && Array.isArray(voucherRes.value.data)) {
    result.vouchers = voucherRes.value.data.map((row) => ({
      id: String(row.id),
      code: String(row.code || '').toUpperCase(),
      title: String(row.title || 'Voucher Promo'),
      description: String(row.description || ''),
      scheme_type: (row.scheme_type as VoucherSchemeType) || 'percentage_discount',
      discount_percent: Number(row.discount_percent) || 0,
      max_discount_amount: Number(row.max_discount_amount) || 0,
      discount_amount: Number(row.discount_amount) || 0,
      special_price: Number(row.special_price) || 0,
      buy_quantity: Number(row.buy_quantity) || 1,
      free_quantity: Number(row.free_quantity) || 1,
      bundle_quantity: Number(row.bundle_quantity) || 2,
      bundle_price: Number(row.bundle_price) || 0,
      target_menu_ids: Array.isArray(row.target_menu_ids)
        ? row.target_menu_ids.map((id: unknown) => String(id))
        : [],
      min_purchase_amount: Number(row.min_purchase_amount) || 0,
      valid_from_date: String(row.valid_from_date || '').slice(0, 10),
      valid_until_date: String(row.valid_until_date || '').slice(0, 10),
      start_time: String(row.start_time || '00:00').slice(0, 5),
      end_time: String(row.end_time || '23:59').slice(0, 5),
      active_days: Array.isArray(row.active_days)
        ? row.active_days.map((d: unknown) => Number(d)).filter((d: number) => d >= 0 && d <= 6)
        : [0, 1, 2, 3, 4, 5, 6],
      max_usage_quota: Number(row.max_usage_quota) || 0,
      used_count: Number(row.used_count) || 0,
      stackable_with_member_discount: row.stackable_with_member_discount === true,
      is_rush_hour: row.is_rush_hour !== false,
      is_active: row.is_active !== false,
      created_by_name: row.created_by_name ? String(row.created_by_name) : undefined,
      created_at: String(row.created_at || new Date().toISOString()),
    }));
  }

  // Multi-device operational tables (P1-1)
  if (vendorRes.status === 'fulfilled' && !vendorRes.value.error && Array.isArray(vendorRes.value.data)) {
    result.vendors = vendorRes.value.data.map((row) => ({
      id: String(row.id),
      name: String(row.name),
      contact_person: String(row.contact_person || ''),
      phone: String(row.phone || row.phone_number || ''),
      email: row.email ? String(row.email) : undefined,
      category_type: (row.category_type as ItemCategoryType) || 'raw_material',
      supplied_items: Array.isArray(row.supplied_items)
        ? row.supplied_items.map((item: unknown) => String(item))
        : typeof row.supplied_items === 'string' && row.supplied_items.trim()
          ? row.supplied_items.split(',').map((s: string) => s.trim()).filter(Boolean)
          : [],
      address: row.address ? String(row.address) : undefined,
      payment_terms: row.payment_terms ? String(row.payment_terms) : undefined,
      notes: row.notes ? String(row.notes) : undefined,
      is_active: row.is_active !== false,
      created_at: String(row.created_at || new Date().toISOString()),
    }));
  }

  if (restockRes.status === 'fulfilled' && !restockRes.value.error && Array.isArray(restockRes.value.data)) {
    restockTableUnavailable = false;
    result.restockRequests = (restockRes.value.data as Array<Record<string, unknown>>)
      .map(mapRestockRequestRow)
      .sort((a, b) => (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0));
  } else if (restockRes.status === 'fulfilled' && restockRes.value.error) {
    if (isMissingTableOrSchemaError(restockRes.value.error)) {
      restockTableUnavailable = true;
    }
  }

  if (notifRes.status === 'fulfilled' && !notifRes.value.error && Array.isArray(notifRes.value.data)) {
    opsNotificationsTableUnavailable = false;
    result.customNotifications = (notifRes.value.data as Array<Record<string, unknown>>)
      .map(mapOperationalNotificationRow)
      .sort((a, b) => (Date.parse(b.createdAt || '') || 0) - (Date.parse(a.createdAt || '') || 0));
  } else if (notifRes.status === 'fulfilled' && notifRes.value.error) {
    if (isMissingTableOrSchemaError(notifRes.value.error)) {
      opsNotificationsTableUnavailable = true;
    }
  }

  if (waLogRes.status === 'fulfilled' && !waLogRes.value.error && Array.isArray(waLogRes.value.data)) {
    result.whatsappLogs = waLogRes.value.data.map((row) => ({
      id: String(row.id),
      event_type: (row.event_type as WhatsAppEventType) || 'pos_receipt',
      targets: Array.isArray(row.targets) ? row.targets.map((t: unknown) => String(t)) : [],
      preview: String(row.preview || ''),
      mode: row.mode === 'local' ? 'local' : 'edge_function',
      status: row.status === 'failed' ? 'failed' : 'sent',
      error: row.error ? String(row.error) : undefined,
      sent_at: String(row.sent_at || new Date().toISOString()),
    }));
  }

  if (
    loginAuditRes.status === 'fulfilled' &&
    !loginAuditRes.value.error &&
    Array.isArray(loginAuditRes.value.data)
  ) {
    result.loginAuditLogs = loginAuditRes.value.data.map((row) => ({
      id: String(row.id),
      employee_id: String(row.employee_id || ''),
      employee_name: String(row.employee_name || ''),
      username: String(row.username || ''),
      role: (row.role as UserRole) || 'cashier',
      owner_email: String(row.owner_email || ''),
      email_status: 'sent',
      email_provider: 'Supabase Auth Audit',
      device_info: String(row.device_info || 'Perangkat Terverifikasi'),
      logged_in_at: String(row.logged_in_at || new Date().toISOString()),
    }));
  }

  if (
    cashierShiftRes.status === 'fulfilled' &&
    !cashierShiftRes.value.error &&
    Array.isArray(cashierShiftRes.value.data)
  ) {
    cashierShiftsTableUnavailable = false;
    result.cashierShifts = (cashierShiftRes.value.data as Array<Record<string, unknown>>).map(
      mapCashierShiftRow
    );
  } else if (cashierShiftRes.status === 'fulfilled' && cashierShiftRes.value.error) {
    if (isMissingTableOrSchemaError(cashierShiftRes.value.error)) {
      cashierShiftsTableUnavailable = true;
    }
  }

  if (
    pettyCashTxRes.status === 'fulfilled' &&
    !pettyCashTxRes.value.error &&
    Array.isArray(pettyCashTxRes.value.data)
  ) {
    pettyCashTxTableUnavailable = false;
    result.pettyCashTransactions = (
      pettyCashTxRes.value.data as Array<Record<string, unknown>>
    ).map(mapPettyCashTransactionRow);
  } else if (pettyCashTxRes.status === 'fulfilled' && pettyCashTxRes.value.error) {
    if (isMissingTableOrSchemaError(pettyCashTxRes.value.error)) {
      pettyCashTxTableUnavailable = true;
    }
  }

  if (
    pettyCashBudgetRes.status === 'fulfilled' &&
    !pettyCashBudgetRes.value.error &&
    Array.isArray(pettyCashBudgetRes.value.data)
  ) {
    pettyCashBudgetsTableUnavailable = false;
    result.pettyCashWeeklyBudgets = (
      pettyCashBudgetRes.value.data as Array<Record<string, unknown>>
    ).map(mapPettyCashWeeklyBudgetRow);
  } else if (pettyCashBudgetRes.status === 'fulfilled' && pettyCashBudgetRes.value.error) {
    if (isMissingTableOrSchemaError(pettyCashBudgetRes.value.error)) {
      pettyCashBudgetsTableUnavailable = true;
    }
  }

  if (
    employeeShiftRes.status === 'fulfilled' &&
    !employeeShiftRes.value.error &&
    Array.isArray(employeeShiftRes.value.data)
  ) {
    employeeShiftsTableUnavailable = false;
    result.employeeShiftSchedules = (
      employeeShiftRes.value.data as Array<Record<string, unknown>>
    ).map(mapEmployeeShiftScheduleRow);
  } else if (employeeShiftRes.status === 'fulfilled' && employeeShiftRes.value.error) {
    if (isMissingTableOrSchemaError(employeeShiftRes.value.error)) {
      employeeShiftsTableUnavailable = true;
    }
  }

  if (
    allowanceQuotaRes.status === 'fulfilled' &&
    !allowanceQuotaRes.value.error &&
    Array.isArray(allowanceQuotaRes.value.data)
  ) {
    allowanceQuotasTableUnavailable = false;
    const quotaMap: Record<string, EmployeeAllowanceQuota> = {};
    for (const row of allowanceQuotaRes.value.data as Array<Record<string, unknown>>) {
      const mapped = mapEmployeeAllowanceQuotaRow(row);
      if (mapped.employee_id) quotaMap[mapped.employee_id] = mapped;
    }
    result.employeeAllowanceQuotas = quotaMap;
  } else if (allowanceQuotaRes.status === 'fulfilled' && allowanceQuotaRes.value.error) {
    if (isMissingTableOrSchemaError(allowanceQuotaRes.value.error)) {
      allowanceQuotasTableUnavailable = true;
    }
  }

  if (
    allowanceLogRes.status === 'fulfilled' &&
    !allowanceLogRes.value.error &&
    Array.isArray(allowanceLogRes.value.data)
  ) {
    allowanceLogsTableUnavailable = false;
    result.employeeAllowances = (
      allowanceLogRes.value.data as Array<Record<string, unknown>>
    ).map(mapEmployeeAllowanceLogRow);
  } else if (allowanceLogRes.status === 'fulfilled' && allowanceLogRes.value.error) {
    if (isMissingTableOrSchemaError(allowanceLogRes.value.error)) {
      allowanceLogsTableUnavailable = true;
    }
  }

  if (
    shiftCalibrationRes.status === 'fulfilled' &&
    !shiftCalibrationRes.value.error &&
    Array.isArray(shiftCalibrationRes.value.data)
  ) {
    shiftCalibrationsTableUnavailable = false;
    result.shiftCalibrations = (
      shiftCalibrationRes.value.data as Array<Record<string, unknown>>
    ).map(mapShiftCalibrationRow);
  } else if (shiftCalibrationRes.status === 'fulfilled' && shiftCalibrationRes.value.error) {
    if (isMissingTableOrSchemaError(shiftCalibrationRes.value.error)) {
      shiftCalibrationsTableUnavailable = true;
    }
  }

  if (
    financeIncomeRes.status === 'fulfilled' &&
    !financeIncomeRes.value.error &&
    Array.isArray(financeIncomeRes.value.data)
  ) {
    financeIncomesTableUnavailable = false;
    result.financeIncomes = (
      financeIncomeRes.value.data as Array<Record<string, unknown>>
    ).map(mapFinanceIncomeRow);
  } else if (financeIncomeRes.status === 'fulfilled' && financeIncomeRes.value.error) {
    if (isMissingTableOrSchemaError(financeIncomeRes.value.error)) {
      financeIncomesTableUnavailable = true;
    }
  }

  return result;
}

export async function persistMembershipProgramToSupabase(
  config: MembershipProgramConfig
): Promise<SupabaseSyncStatus> {
  if (!isSupabaseConfigured || !supabase) return { mode: 'local', synced: true };
  try {
    const { error } = await supabase.from('membership_program_settings').upsert({
      id: 'default',
      config,
      updated_at: new Date().toISOString(),
    });
    if (error) return { mode: 'supabase', synced: false, error: error.message };
    return { mode: 'supabase', synced: true };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error: err instanceof Error ? err.message : 'Gagal menyimpan pengaturan membership.',
    };
  }
}

export async function persistMemberRedemptionToSupabase(
  log: MemberRedemptionLog,
  updatedCustomer?: Customer
): Promise<SupabaseSyncStatus> {
  if (!isSupabaseConfigured || !supabase) return { mode: 'local', synced: true };
  try {
    const { error } = await supabase.from('member_redemption_logs').insert({
      customer_id: isUuid(log.customer_id) ? log.customer_id : null,
      customer_name: log.customer_name,
      reward_id: log.reward_id ?? null,
      promo_id: log.promo_id ?? null,
      label: log.label,
      points_spent: log.points_spent,
      redeemed_at: log.redeemed_at,
    });
    if (error) return { mode: 'supabase', synced: false, error: error.message };

    if (updatedCustomer && isUuid(updatedCustomer.id)) {
      await supabase
        .from('customers')
        .update({ points: updatedCustomer.points, tier: updatedCustomer.tier })
        .eq('id', updatedCustomer.id);
    }
    return { mode: 'supabase', synced: true };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error: err instanceof Error ? err.message : 'Gagal menyimpan log penukaran poin.',
    };
  }
}

export async function updateCustomerPointsInSupabase(
  customer: Customer
): Promise<SupabaseSyncStatus> {
  if (!isSupabaseConfigured || !supabase || !isUuid(customer.id)) {
    return { mode: 'local', synced: true };
  }
  try {
    const { error } = await supabase
      .from('customers')
      .update({
        points: customer.points,
        tier: customer.tier,
        total_spent: customer.total_spent,
      })
      .eq('id', customer.id);
    if (error) return { mode: 'supabase', synced: false, error: error.message };
    return { mode: 'supabase', synced: true };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error: err instanceof Error ? err.message : 'Gagal memperbarui poin member.',
    };
  }
}

export async function upsertStoreVideoToSupabase(
  video: StoreVideoItem,
  sortOrder: number
): Promise<SupabaseSyncStatus & { id?: string }> {
  if (!isSupabaseConfigured || !supabase) return { mode: 'local', synced: true };
  if (video.url.startsWith('blob:')) return { mode: 'local', synced: true };
  try {
    const payload = {
      title: video.title,
      subtitle: video.subtitle ?? '',
      source_type: video.source_type,
      url: video.url,
      embed_url: video.embed_url ?? null,
      is_active: video.is_active,
      show_promo_ticker: video.show_promo_ticker,
      sort_order: sortOrder,
      created_by_name: video.created_by_name,
    };

    if (isUuid(video.id)) {
      const { error } = await supabase.from('store_videos').update(payload).eq('id', video.id);
      if (error) return { mode: 'supabase', synced: false, error: error.message };
      return { mode: 'supabase', synced: true, id: video.id };
    }

    const { data, error } = await supabase
      .from('store_videos')
      .insert(payload)
      .select('id')
      .single();
    if (error) return { mode: 'supabase', synced: false, error: error.message };
    return { mode: 'supabase', synced: true, id: data?.id ? String(data.id) : undefined };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error: err instanceof Error ? err.message : 'Gagal menyimpan video TV Store.',
    };
  }
}

export async function deleteStoreVideoFromSupabase(videoId: string): Promise<SupabaseSyncStatus> {
  if (!isSupabaseConfigured || !supabase || !isUuid(videoId)) {
    return { mode: 'local', synced: true };
  }
  try {
    const { error } = await supabase.from('store_videos').delete().eq('id', videoId);
    if (error) return { mode: 'supabase', synced: false, error: error.message };
    return { mode: 'supabase', synced: true };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error: err instanceof Error ? err.message : 'Gagal menghapus video TV Store.',
    };
  }
}

export async function deleteOrderFromSupabase(orderId: string): Promise<SupabaseSyncStatus> {
  if (!isSupabaseConfigured || !supabase || !isUuid(orderId)) {
    return { mode: 'local', synced: true };
  }
  try {
    // Only temporary unpaid POS drafts may be removed; completed/cancelled orders are immutable.
    const { error } = await supabase
      .from('orders')
      .delete()
      .eq('id', orderId)
      .eq('status', 'draft');
    if (error) return { mode: 'supabase', synced: false, error: error.message };
    return { mode: 'supabase', synced: true };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error: err instanceof Error ? err.message : 'Gagal menghapus draft pesanan di Supabase.',
    };
  }
}

export async function upsertVoucherToSupabase(
  voucher: VoucherRecord
): Promise<SupabaseSyncStatus & { id?: string }> {
  if (!isSupabaseConfigured || !supabase) {
    return { mode: 'local', synced: true };
  }
  try {
    const payload = {
      code: voucher.code,
      title: voucher.title,
      description: voucher.description ?? '',
      scheme_type: voucher.scheme_type,
      discount_percent: voucher.discount_percent ?? 0,
      max_discount_amount: voucher.max_discount_amount ?? 0,
      discount_amount: voucher.discount_amount ?? 0,
      special_price: voucher.special_price ?? 0,
      buy_quantity: voucher.buy_quantity ?? 1,
      free_quantity: voucher.free_quantity ?? 1,
      bundle_quantity: voucher.bundle_quantity ?? 2,
      bundle_price: voucher.bundle_price ?? 0,
      target_menu_ids: voucher.target_menu_ids ?? [],
      min_purchase_amount: voucher.min_purchase_amount ?? 0,
      valid_from_date: voucher.valid_from_date,
      valid_until_date: voucher.valid_until_date,
      start_time: voucher.start_time,
      end_time: voucher.end_time,
      active_days: voucher.active_days ?? [0, 1, 2, 3, 4, 5, 6],
      max_usage_quota: voucher.max_usage_quota ?? 0,
      used_count: voucher.used_count ?? 0,
      stackable_with_member_discount: voucher.stackable_with_member_discount ?? false,
      is_rush_hour: voucher.is_rush_hour ?? true,
      is_active: voucher.is_active !== false,
      created_by_name: voucher.created_by_name ?? 'Owner',
    };

    if (isUuid(voucher.id)) {
      const { error } = await supabase.from('vouchers').update(payload).eq('id', voucher.id);
      if (error) return { mode: 'supabase', synced: false, error: error.message };
      return { mode: 'supabase', synced: true, id: voucher.id };
    }

    const { data, error } = await supabase
      .from('vouchers')
      .upsert(payload, { onConflict: 'code' })
      .select('id')
      .single();
    if (error) return { mode: 'supabase', synced: false, error: error.message };
    return { mode: 'supabase', synced: true, id: data?.id ? String(data.id) : undefined };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error: err instanceof Error ? err.message : 'Gagal menyimpan voucher ke Supabase.',
    };
  }
}

export async function deleteVoucherFromSupabase(voucherId: string, code?: string): Promise<SupabaseSyncStatus> {
  if (!isSupabaseConfigured || !supabase) {
    return { mode: 'local', synced: true };
  }
  try {
    const query = isUuid(voucherId)
      ? supabase.from('vouchers').delete().eq('id', voucherId)
      : code
        ? supabase.from('vouchers').delete().eq('code', code)
        : null;
    if (!query) return { mode: 'local', synced: true };
    const { error } = await query;
    if (error) return { mode: 'supabase', synced: false, error: error.message };
    return { mode: 'supabase', synced: true };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error: err instanceof Error ? err.message : 'Gagal menghapus voucher dari Supabase.',
    };
  }
}

export async function incrementVoucherUsageInSupabase(
  voucherId: string,
  code: string,
  nextUsedCount: number
): Promise<SupabaseSyncStatus> {
  if (!isSupabaseConfigured || !supabase) {
    return { mode: 'local', synced: true };
  }
  try {
    const query = isUuid(voucherId)
      ? supabase.from('vouchers').update({ used_count: nextUsedCount }).eq('id', voucherId)
      : supabase.from('vouchers').update({ used_count: nextUsedCount }).eq('code', code);
    const { error } = await query;
    if (error) return { mode: 'supabase', synced: false, error: error.message };
    return { mode: 'supabase', synced: true };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error: err instanceof Error ? err.message : 'Gagal memperbarui kuota voucher di Supabase.',
    };
  }
}

/**
 * Cancels an order atomically in Supabase strictly via `cancel_order_atomic` RPC
 * (enforcing Manager/Owner RBAC and restoring full stock snapshot, member points/spent, and voucher quota).
 * Direct `orders` table UPDATE fallback is intentionally removed to honor RLS policies.
 * Non-UUID / offline-only orders are handled locally without calling the server RPC.
 */
export async function cancelOrderInSupabase(
  orderId: string,
  _orderNumber: string,
  notes?: string
): Promise<SupabaseSyncStatus> {
  if (!isSupabaseConfigured || !supabase || !isUuid(orderId)) {
    return { mode: 'local', synced: true };
  }
  try {
    const { data: rpcData, error: rpcError } = await supabase.rpc('cancel_order_atomic', {
      p_order_id: orderId,
      p_reason: notes ?? null,
    });

    if (!rpcError && rpcData && typeof rpcData === 'object') {
      const record = rpcData as { ok?: boolean; error?: string };
      if (record.ok === true) {
        return { mode: 'supabase', synced: true, id: orderId };
      }
      if (record.ok === false) {
        return {
          mode: 'supabase',
          synced: false,
          error: record.error || 'Pembatalan pesanan ditolak oleh server Supabase.',
        };
      }
    }

    return {
      mode: 'supabase',
      synced: false,
      error:
        rpcError?.message ||
        'Gagal menjalankan fungsi pembatalan atomik (cancel_order_atomic). Pastikan skema SQL terbaru telah dijalankan.',
    };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error: err instanceof Error ? err.message : 'Gagal membatalkan pesanan di Supabase.',
    };
  }
}

// -----------------------------------------------------------------------------
// Multi-Device Write Helpers (P1-1): Vendors, Restock Requests, Notifications, WA Logs
// -----------------------------------------------------------------------------
export async function upsertVendorToSupabase(
  vendor: VendorRecord
): Promise<SupabaseSyncStatus & { id?: string }> {
  if (!isSupabaseConfigured || !supabase) return { mode: 'local', synced: true };
  try {
    const payload = {
      name: vendor.name,
      contact_person: vendor.contact_person,
      phone: vendor.phone,
      email: vendor.email ?? '',
      category_type: vendor.category_type,
      supplied_items: vendor.supplied_items ?? [],
      address: vendor.address ?? '',
      payment_terms: vendor.payment_terms ?? 'Cash / Transfer',
      notes: vendor.notes ?? '',
      is_active: vendor.is_active !== false,
    };

    if (isUuid(vendor.id)) {
      const { error } = await supabase.from('vendors').update(payload).eq('id', vendor.id);
      if (error) return { mode: 'supabase', synced: false, error: error.message };
      return { mode: 'supabase', synced: true, id: vendor.id };
    }

    const { data, error } = await supabase.from('vendors').insert(payload).select('id').single();
    if (error) return { mode: 'supabase', synced: false, error: error.message };
    return { mode: 'supabase', synced: true, id: data?.id ? String(data.id) : undefined };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error: err instanceof Error ? err.message : 'Gagal menyimpan data vendor ke Supabase.',
    };
  }
}

export async function deleteVendorFromSupabase(vendorId: string): Promise<SupabaseSyncStatus> {
  if (!isSupabaseConfigured || !supabase || !isUuid(vendorId)) {
    return { mode: 'local', synced: true };
  }
  try {
    const { error } = await supabase.from('vendors').delete().eq('id', vendorId);
    if (error) return { mode: 'supabase', synced: false, error: error.message };
    return { mode: 'supabase', synced: true };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error: err instanceof Error ? err.message : 'Gagal menghapus vendor dari Supabase.',
    };
  }
}

let restockTableUnavailable = false;
let opsNotificationsTableUnavailable = false;
let whatsappLogsTableUnavailable = false;
let cashierShiftsTableUnavailable = false;
let pettyCashTxTableUnavailable = false;
let pettyCashBudgetsTableUnavailable = false;
let employeeShiftsTableUnavailable = false;
let allowanceQuotasTableUnavailable = false;
let allowanceLogsTableUnavailable = false;
let shiftCalibrationsTableUnavailable = false;
let financeIncomesTableUnavailable = false;

function isMissingTableOrSchemaError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  const code = String(err.code || '');
  const msg = String(err.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('could not find the table') ||
    msg.includes('relation') && msg.includes('does not exist')
  );
}

function isMissingColumnError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  const code = String(err.code || '');
  const msg = String(err.message || '').toLowerCase();
  return code === '42703' || code === 'PGRST204' || msg.includes('column') && msg.includes('does not exist');
}

export function mapRestockRequestRow(row: Record<string, unknown>): RestockRequestRecord {
  return {
    id: String(row.id),
    inventory_item_id: String(row.inventory_item_id || ''),
    item_name: String(row.item_name || ''),
    unit: String(row.unit || 'pcs'),
    current_stock: Number(row.current_stock) || 0,
    requested_quantity: Number(row.requested_quantity) || 1,
    urgency: row.urgency === 'urgent' ? 'urgent' : 'normal',
    notes: row.notes ? String(row.notes) : undefined,
    requested_by_id: String(row.requested_by_id || ''),
    requested_by_name: String(row.requested_by_name || 'Kasir'),
    requested_by_role: (row.requested_by_role as UserRole) || 'cashier',
    status: (row.status as RestockRequestStatus) || 'pending',
    handled_by_name: row.handled_by_name ? String(row.handled_by_name) : undefined,
    created_at: String(row.created_at || new Date().toISOString()),
    updated_at: String(row.updated_at || row.created_at || new Date().toISOString()),
  };
}

export function mapOperationalNotificationRow(row: Record<string, unknown>): AppNotification {
  const createdAt = String(row.created_at || new Date().toISOString());
  const parsedTime = Date.parse(createdAt);
  const formattedTime = Number.isFinite(parsedTime)
    ? new Date(parsedTime).toLocaleTimeString('id-ID', {
        hour: '2-digit',
        minute: '2-digit',
      })
    : 'Baru saja';

  return {
    id: String(row.id),
    type: (row.type as OperationalNotificationType) || 'info',
    title: String(row.title || ''),
    message: String(row.message || ''),
    targetPage: (row.target_page as PageId) || 'dashboard',
    targetRoles: Array.isArray(row.target_roles)
      ? (row.target_roles.filter((r: unknown) =>
          ['owner', 'manager', 'cashier'].includes(String(r))
        ) as UserRole[])
      : undefined,
    senderName: row.sender_name ? String(row.sender_name) : undefined,
    senderRole: row.sender_role ? (row.sender_role as UserRole) : undefined,
    restockRequestId: row.restock_request_id ? String(row.restock_request_id) : undefined,
    timestamp: formattedTime,
    createdAt,
    unread: row.unread !== false,
  };
}

export function isOperationalSyncTableAvailable(): boolean {
  return (
    !opsNotificationsTableUnavailable ||
    !restockTableUnavailable ||
    !cashierShiftsTableUnavailable ||
    !pettyCashTxTableUnavailable ||
    !pettyCashBudgetsTableUnavailable
  );
}

/**
/**
 * Pure helper: merges a Supabase Realtime `postgres_changes` event for `public.menus`
 * into the active local menu list while strictly preserving each menu's existing BOM `recipes`
 * and bundle metadata.
 */
export function mergeRealtimeMenuRowIntoMenus(
  prevMenus: MenuItem[],
  row: Record<string, unknown> | null | undefined,
  eventType: string
): MenuItem[] {
  if (!row || !row.id) return prevMenus;
  const menuId = String(row.id);

  if (eventType === 'DELETE') {
    return prevMenus.filter((m) => m.id !== menuId);
  }

  const existing = prevMenus.find((m) => m.id === menuId);

  // Legacy rows can carry multi-megabyte base64 photos. Never let such a blob
  // overwrite a good cloud URL (or bloat localStorage) if a Realtime event
  // still makes it through before the database is cleaned up.
  const MAX_REALTIME_INLINE_IMAGE_CHARS = 64_000;
  const rawImageUrl =
    'image_url' in row
      ? row.image_url
        ? String(row.image_url)
        : undefined
      : existing?.image_url;
  const safeImageUrl =
    rawImageUrl &&
    rawImageUrl.startsWith('data:') &&
    rawImageUrl.length > MAX_REALTIME_INLINE_IMAGE_CHARS
      ? existing?.image_url
      : rawImageUrl;

  const mapped: MenuItem = {
    id: menuId,
    category_id: String(row.category_id ?? existing?.category_id ?? ''),
    name: String(row.name ?? existing?.name ?? ''),
    description: String(row.description ?? existing?.description ?? ''),
    image_url: safeImageUrl,
    selling_price:
      row.selling_price !== undefined && row.selling_price !== null
        ? Number(row.selling_price) || 0
        : existing?.selling_price ?? 0,
    is_available:
      row.is_available !== undefined ? row.is_available !== false : existing?.is_available ?? true,
    visual_tone:
      (row.visual_tone as MenuItem['visual_tone']) || existing?.visual_tone || 'espresso',
    recipes: existing?.recipes ?? [],
    is_bundle: existing?.is_bundle,
    bundle_items: existing?.bundle_items,
  };

  if (existing) {
    return prevMenus.map((m) => (m.id === menuId ? mapped : m));
  }
  return [...prevMenus, mapped].sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Snapshot returned by the cross-device poll. All fields are optional so a
 * catalog-only fetch (anonymous/public read) and the full operational fetch
 * share the same shape.
 */
export interface OperationalSyncSnapshot {
  notifications?: AppNotification[];
  restockRequests?: RestockRequestRecord[];
  cashierShifts?: CashierShiftRecord[];
  pettyCashTransactions?: PettyCashTransaction[];
  pettyCashWeeklyBudgets?: PettyCashWeeklyBudget[];
  financeIncomes?: FinanceIncomeRecord[];
  categories?: Category[];
  menus?: MenuItem[];
  recipesHydrated?: boolean;
}

/**
 * Fetches ONLY the public catalog (menus + categories + recipe availability).
 * Used when no Supabase JWT / username session is present, so cashier devices
 * still receive price, availability, and photo updates instead of the poll
 * aborting silently. `menus`/`categories` must be publicly readable (see
 * supabase/menu_images_storage.sql).
 */
export async function fetchMenuCatalogFromSupabase(): Promise<OperationalSyncSnapshot | null> {
  if (!isSupabaseConfigured || !supabase) return null;

  const out: OperationalSyncSnapshot = {};
  const [catRes, menuRes, recipeRes] = await Promise.allSettled([
    supabase.from('categories').select('*').order('sort_order', { ascending: true }),
    fetchMenuRowsWithSafePhotos(),
    supabase.from('menu_recipes').select('*').limit(5000),
  ]);

  if (catRes.status === 'fulfilled' && !catRes.value.error && Array.isArray(catRes.value.data)) {
    out.categories = catRes.value.data.map((row) => ({
      id: String(row.id),
      name: String(row.name),
      icon_name: (row.icon_name as Category['icon_name']) || 'coffee',
      sort_order: Number(row.sort_order) || 0,
    }));
  }

  if (menuRes.status === 'fulfilled' && !menuRes.value.error && Array.isArray(menuRes.value.data)) {
    const rawRecipeRows =
      recipeRes.status === 'fulfilled' &&
      !recipeRes.value.error &&
      Array.isArray(recipeRes.value.data)
        ? recipeRes.value.data
        : null;
    // Treat empty/denied recipe reads as "not hydrated" so the caller keeps the
    // recipes it already has instead of wiping HPP data on anonymous sessions.
    out.recipesHydrated = Boolean(rawRecipeRows && rawRecipeRows.length > 0);
    const recipesByMenu = new Map<string, MenuRecipeItem[]>();
    if (rawRecipeRows) {
      for (const r of rawRecipeRows) {
        const mId = String(r.menu_id);
        const list = recipesByMenu.get(mId) ?? [];
        list.push({
          id: String(r.id),
          menu_id: mId,
          inventory_item_id: String(r.inventory_item_id),
          quantity_needed: Number(r.quantity_needed) || 0,
        });
        recipesByMenu.set(mId, list);
      }
    }
    out.menus = menuRes.value.data.map((row) => ({
      id: String(row.id),
      category_id: String(row.category_id || ''),
      name: String(row.name),
      description: String(row.description || ''),
      image_url: row.image_url ? String(row.image_url) : undefined,
      selling_price: Number(row.selling_price) || 0,
      is_available: row.is_available !== false,
      visual_tone: (row.visual_tone as MenuItem['visual_tone']) || 'espresso',
      recipes: recipesByMenu.get(String(row.id)) ?? [],
    }));
  }

  return out;
}

/**
 * Lightweight cross-device polling fetch for operational notifications, restock requests,
 * cashier shifts, petty cash records, AND live menu catalog/prices + HPP recipes.
 * Works alongside Supabase Realtime so Kasir <-> Owner devices stay synchronized even if
 * WebSocket Realtime drops or is not yet enabled on the Supabase publication.
 */
export async function fetchLatestOperationalSyncFromSupabase(): Promise<OperationalSyncSnapshot | null> {
  if (!isSupabaseConfigured || !supabase) return null;

  const out: OperationalSyncSnapshot = {};

  const tasks: Array<Promise<void>> = [];

  // Always keep live menu catalog (prices, availability, photos) & HPP recipes synced across devices
  tasks.push(
    (async () => {
      const [catRes, menuRes, recipeRes] = await Promise.allSettled([
        supabase.from('categories').select('*').order('sort_order', { ascending: true }),
        fetchMenuRowsWithSafePhotos(),
        supabase.from('menu_recipes').select('*').limit(5000),
      ]);

      if (catRes.status === 'fulfilled' && !catRes.value.error && Array.isArray(catRes.value.data)) {
        out.categories = catRes.value.data.map((row) => ({
          id: String(row.id),
          name: String(row.name),
          icon_name: (row.icon_name as Category['icon_name']) || 'coffee',
          sort_order: Number(row.sort_order) || 0,
        }));
      }

      if (menuRes.status === 'fulfilled' && !menuRes.value.error && Array.isArray(menuRes.value.data)) {
        const rawRecipeRows =
          recipeRes.status === 'fulfilled' &&
          !recipeRes.value.error &&
          Array.isArray(recipeRes.value.data)
            ? recipeRes.value.data
            : null;
        out.recipesHydrated = rawRecipeRows !== null;
        const recipesByMenu = new Map<string, MenuRecipeItem[]>();
        if (rawRecipeRows) {
          for (const r of rawRecipeRows) {
            const mId = String(r.menu_id);
            const list = recipesByMenu.get(mId) ?? [];
            list.push({
              id: String(r.id),
              menu_id: mId,
              inventory_item_id: String(r.inventory_item_id),
              quantity_needed: Number(r.quantity_needed) || 0,
            });
            recipesByMenu.set(mId, list);
          }
        }
        out.menus = menuRes.value.data.map((row) => ({
          id: String(row.id),
          category_id: String(row.category_id || ''),
          name: String(row.name),
          description: String(row.description || ''),
          image_url: row.image_url ? String(row.image_url) : undefined,
          selling_price: Number(row.selling_price) || 0,
          is_available: row.is_available !== false,
          visual_tone: (row.visual_tone as MenuItem['visual_tone']) || 'espresso',
          recipes: recipesByMenu.get(String(row.id)) ?? [],
        }));
      }
    })()
  );

  if (!opsNotificationsTableUnavailable) {
    tasks.push(
      (async () => {
        const { data, error } = await supabase
          .from('operational_notifications')
          .select('*')
          .limit(60);
        if (error) {
          if (isMissingTableOrSchemaError(error)) {
            opsNotificationsTableUnavailable = true;
          }
          return;
        }
        if (Array.isArray(data)) {
          out.notifications = (data as Array<Record<string, unknown>>)
            .map(mapOperationalNotificationRow)
            .sort(
              (a, b) => (Date.parse(b.createdAt || '') || 0) - (Date.parse(a.createdAt || '') || 0)
            );
        }
      })()
    );
  }

  if (!restockTableUnavailable) {
    tasks.push(
      (async () => {
        const { data, error } = await supabase.from('restock_requests').select('*').limit(60);
        if (error) {
          if (isMissingTableOrSchemaError(error)) {
            restockTableUnavailable = true;
          }
          return;
        }
        if (Array.isArray(data)) {
          out.restockRequests = (data as Array<Record<string, unknown>>)
            .map(mapRestockRequestRow)
            .sort((a, b) => (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0));
        }
      })()
    );
  }

  if (!cashierShiftsTableUnavailable) {
    tasks.push(
      (async () => {
        const { data, error } = await supabase
          .from('cashier_shifts')
          .select('*')
          .order('started_at', { ascending: false })
          .limit(80);
        if (error) {
          if (isMissingTableOrSchemaError(error)) {
            cashierShiftsTableUnavailable = true;
          }
          return;
        }
        if (Array.isArray(data)) {
          out.cashierShifts = (data as Array<Record<string, unknown>>).map(mapCashierShiftRow);
        }
      })()
    );
  }

  if (!pettyCashTxTableUnavailable) {
    tasks.push(
      (async () => {
        const { data, error } = await supabase
          .from('petty_cash_transactions')
          .select('*')
          .order('transaction_date', { ascending: false })
          .limit(200);
        if (error) {
          if (isMissingTableOrSchemaError(error)) {
            pettyCashTxTableUnavailable = true;
          }
          return;
        }
        if (Array.isArray(data)) {
          out.pettyCashTransactions = (data as Array<Record<string, unknown>>).map(
            mapPettyCashTransactionRow
          );
        }
      })()
    );
  }

  if (!pettyCashBudgetsTableUnavailable) {
    tasks.push(
      (async () => {
        const { data, error } = await supabase
          .from('petty_cash_weekly_budgets')
          .select('*')
          .order('week_start', { ascending: false })
          .limit(52);
        if (error) {
          if (isMissingTableOrSchemaError(error)) {
            pettyCashBudgetsTableUnavailable = true;
          }
          return;
        }
        if (Array.isArray(data)) {
          out.pettyCashWeeklyBudgets = (data as Array<Record<string, unknown>>).map(
            mapPettyCashWeeklyBudgetRow
          );
        }
      })()
    );
  }

  if (!financeIncomesTableUnavailable) {
    tasks.push(
      (async () => {
        const { data, error } = await supabase
          .from('finance_incomes')
          .select('*')
          .order('income_date', { ascending: false })
          .limit(500);
        if (error) {
          if (isMissingTableOrSchemaError(error)) {
            financeIncomesTableUnavailable = true;
          }
          return;
        }
        if (Array.isArray(data)) {
          out.financeIncomes = (data as Array<Record<string, unknown>>).map(mapFinanceIncomeRow);
        }
      })()
    );
  }

  try {
    await Promise.allSettled(tasks);
    return out;
  } catch {
    return null;
  }
}

export async function insertRestockRequestToSupabase(
  request: RestockRequestRecord
): Promise<SupabaseSyncStatus & { id?: string }> {
  if (!isSupabaseConfigured || !supabase || restockTableUnavailable) {
    return { mode: 'local', synced: true };
  }
  try {
    const { data, error } = await supabase
      .from('restock_requests')
      .insert({
        inventory_item_id: isUuid(request.inventory_item_id) ? request.inventory_item_id : null,
        item_name: request.item_name,
        unit: request.unit,
        current_stock: request.current_stock,
        requested_quantity: request.requested_quantity,
        urgency: request.urgency,
        notes: request.notes ?? '',
        requested_by_id: request.requested_by_id,
        requested_by_name: request.requested_by_name,
        requested_by_role: request.requested_by_role,
        status: request.status,
        handled_by_name: request.handled_by_name ?? null,
      })
      .select('id')
      .single();

    if (error) {
      if (isMissingTableOrSchemaError(error)) {
        restockTableUnavailable = true;
      }
      return { mode: 'supabase', synced: false, error: error.message };
    }
    return { mode: 'supabase', synced: true, id: data?.id ? String(data.id) : undefined };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error: err instanceof Error ? err.message : 'Gagal mengirim permintaan restock ke Supabase.',
    };
  }
}

export async function updateRestockRequestStatusInSupabase(
  requestId: string,
  status: RestockRequestStatus,
  handledByName: string
): Promise<SupabaseSyncStatus> {
  if (!isSupabaseConfigured || !supabase || !isUuid(requestId) || restockTableUnavailable) {
    return { mode: 'local', synced: true };
  }
  try {
    const { error } = await supabase
      .from('restock_requests')
      .update({
        status,
        handled_by_name: handledByName,
        updated_at: new Date().toISOString(),
      })
      .eq('id', requestId);
    if (error) {
      if (isMissingTableOrSchemaError(error)) {
        restockTableUnavailable = true;
      }
      return { mode: 'supabase', synced: false, error: error.message };
    }
    return { mode: 'supabase', synced: true };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error: err instanceof Error ? err.message : 'Gagal memperbarui status restock di Supabase.',
    };
  }
}

export async function insertOperationalNotificationToSupabase(
  notif: AppNotification
): Promise<SupabaseSyncStatus & { id?: string }> {
  if (!isSupabaseConfigured || !supabase || opsNotificationsTableUnavailable) {
    return { mode: 'local', synced: true };
  }
  try {
    const fullPayload = {
      type: notif.type,
      title: notif.title,
      message: notif.message,
      target_page: notif.targetPage,
      target_roles: notif.targetRoles ?? ['owner', 'manager', 'cashier'],
      sender_name: notif.senderName ?? 'BrewFlow System',
      sender_role: notif.senderRole ?? 'owner',
      restock_request_id: notif.restockRequestId ?? null,
      unread: notif.unread,
    };

    const { data, error } = await supabase
      .from('operational_notifications')
      .insert(fullPayload)
      .select('id')
      .single();

    if (!error) {
      return { mode: 'supabase', synced: true, id: data?.id ? String(data.id) : undefined };
    }

    if (isMissingTableOrSchemaError(error)) {
      opsNotificationsTableUnavailable = true;
      return { mode: 'supabase', synced: false, error: error.message };
    }

    // Fallback for older table schemas missing newer optional columns
    if (isMissingColumnError(error)) {
      const { data: fallbackData, error: fallbackError } = await supabase
        .from('operational_notifications')
        .insert({
          type: notif.type,
          title: notif.title,
          message: notif.message,
          target_page: notif.targetPage,
          target_roles: notif.targetRoles ?? ['owner', 'manager', 'cashier'],
          unread: notif.unread,
        })
        .select('id')
        .single();
      if (!fallbackError) {
        return {
          mode: 'supabase',
          synced: true,
          id: fallbackData?.id ? String(fallbackData.id) : undefined,
        };
      }
      if (isMissingTableOrSchemaError(fallbackError)) {
        opsNotificationsTableUnavailable = true;
      }
      return { mode: 'supabase', synced: false, error: fallbackError.message };
    }

    return { mode: 'supabase', synced: false, error: error.message };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error: err instanceof Error ? err.message : 'Gagal menyimpan notifikasi ke Supabase.',
    };
  }
}

export async function deleteRestockRequestFromSupabase(
  requestId: string
): Promise<SupabaseSyncStatus> {
  if (!isSupabaseConfigured || !supabase || !isUuid(requestId) || restockTableUnavailable) {
    return { mode: 'local', synced: true };
  }
  try {
    const { data, error } = await supabase
      .from('restock_requests')
      .delete()
      .eq('id', requestId)
      .select('id');
    if (error) {
      if (isMissingTableOrSchemaError(error)) {
        restockTableUnavailable = true;
      }
      return { mode: 'supabase', synced: false, error: error.message };
    }
    // Verify row wasn't silently blocked by missing DELETE RLS policy
    if (Array.isArray(data) && data.length === 0) {
      const { data: stillExists } = await supabase
        .from('restock_requests')
        .select('id')
        .eq('id', requestId)
        .limit(1);
      if (Array.isArray(stillExists) && stillExists.length > 0) {
        return {
          mode: 'supabase',
          synced: false,
          error:
            'Izin hapus permintaan restock (RLS policy DELETE) ditolak oleh Supabase. Pastikan akun Owner/Manager aktif dan policy DELETE sudah terpasang.',
        };
      }
    }
    return { mode: 'supabase', synced: true };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error: err instanceof Error ? err.message : 'Gagal menghapus permintaan restock di Supabase.',
    };
  }
}

export async function deleteRestockRequestsBulkFromSupabase(
  requestIds: string[]
): Promise<SupabaseSyncStatus> {
  const uuidIds = Array.from(new Set(requestIds.filter((id) => isUuid(id))));
  if (!isSupabaseConfigured || !supabase || uuidIds.length === 0 || restockTableUnavailable) {
    return { mode: 'local', synced: true };
  }
  try {
    const { data, error } = await supabase
      .from('restock_requests')
      .delete()
      .in('id', uuidIds)
      .select('id');
    if (error) {
      if (isMissingTableOrSchemaError(error)) {
        restockTableUnavailable = true;
      }
      return { mode: 'supabase', synced: false, error: error.message };
    }
    if (Array.isArray(data) && data.length < uuidIds.length) {
      const { data: remaining } = await supabase
        .from('restock_requests')
        .select('id')
        .in('id', uuidIds)
        .limit(1);
      if (Array.isArray(remaining) && remaining.length > 0) {
        return {
          mode: 'supabase',
          synced: false,
          error:
            'Sebagian permintaan restock gagal dihapus dari Supabase karena izin DELETE (RLS) belum aktif.',
        };
      }
    }
    return { mode: 'supabase', synced: true };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error:
        err instanceof Error ? err.message : 'Gagal menghapus daftar permintaan restock di Supabase.',
    };
  }
}

export async function markOperationalNotificationReadInSupabase(
  notificationId: string
): Promise<SupabaseSyncStatus> {
  if (!isSupabaseConfigured || !supabase || !isUuid(notificationId) || opsNotificationsTableUnavailable) {
    return { mode: 'local', synced: true };
  }
  try {
    const { error } = await supabase
      .from('operational_notifications')
      .update({ unread: false })
      .eq('id', notificationId);
    if (error) {
      if (isMissingTableOrSchemaError(error)) {
        opsNotificationsTableUnavailable = true;
      }
      return { mode: 'supabase', synced: false, error: error.message };
    }
    return { mode: 'supabase', synced: true };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error: err instanceof Error ? err.message : 'Gagal menandai notifikasi telah dibaca.',
    };
  }
}

export async function deleteOperationalNotificationFromSupabase(
  notificationId: string
): Promise<SupabaseSyncStatus> {
  if (
    !isSupabaseConfigured ||
    !supabase ||
    !isUuid(notificationId) ||
    opsNotificationsTableUnavailable
  ) {
    return { mode: 'local', synced: true };
  }
  try {
    const { data, error } = await supabase
      .from('operational_notifications')
      .delete()
      .eq('id', notificationId)
      .select('id');
    if (error) {
      if (isMissingTableOrSchemaError(error)) {
        opsNotificationsTableUnavailable = true;
      }
      return { mode: 'supabase', synced: false, error: error.message };
    }
    if (Array.isArray(data) && data.length === 0) {
      const { data: stillExists } = await supabase
        .from('operational_notifications')
        .select('id')
        .eq('id', notificationId)
        .limit(1);
      if (Array.isArray(stillExists) && stillExists.length > 0) {
        return {
          mode: 'supabase',
          synced: false,
          error:
            'Izin hapus notifikasi (RLS policy DELETE) ditolak oleh Supabase. Jalankan ulang SQL enable_realtime_notifications.sql.',
        };
      }
    }
    return { mode: 'supabase', synced: true };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error: err instanceof Error ? err.message : 'Gagal menghapus notifikasi di Supabase.',
    };
  }
}

export async function deleteOperationalNotificationsBulkFromSupabase(
  notificationIds: string[]
): Promise<SupabaseSyncStatus> {
  const uuidIds = Array.from(new Set(notificationIds.filter((id) => isUuid(id))));
  if (!isSupabaseConfigured || !supabase || uuidIds.length === 0 || opsNotificationsTableUnavailable) {
    return { mode: 'local', synced: true };
  }
  try {
    const { data, error } = await supabase
      .from('operational_notifications')
      .delete()
      .in('id', uuidIds)
      .select('id');
    if (error) {
      if (isMissingTableOrSchemaError(error)) {
        opsNotificationsTableUnavailable = true;
      }
      return { mode: 'supabase', synced: false, error: error.message };
    }
    if (Array.isArray(data) && data.length < uuidIds.length) {
      const { data: remaining } = await supabase
        .from('operational_notifications')
        .select('id')
        .in('id', uuidIds)
        .limit(1);
      if (Array.isArray(remaining) && remaining.length > 0) {
        return {
          mode: 'supabase',
          synced: false,
          error:
            'Sebagian notifikasi gagal dihapus dari Supabase karena izin DELETE (RLS) belum aktif.',
        };
      }
    }
    return { mode: 'supabase', synced: true };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error: err instanceof Error ? err.message : 'Gagal menghapus kumpulan notifikasi di Supabase.',
    };
  }
}

export async function insertWhatsAppLogToSupabase(
  log: WhatsAppLogEntry
): Promise<SupabaseSyncStatus> {
  if (!isSupabaseConfigured || !supabase || whatsappLogsTableUnavailable) {
    return { mode: 'local', synced: true };
  }
  try {
    const { error } = await supabase.from('whatsapp_logs').insert({
      event_type: log.event_type,
      targets: log.targets,
      preview: log.preview,
      mode: log.mode,
      status: log.status,
      error: log.error ?? null,
      sent_at: log.sent_at,
    });
    if (error) {
      if (isMissingTableOrSchemaError(error)) {
        whatsappLogsTableUnavailable = true;
      }
      return { mode: 'supabase', synced: false, error: error.message };
    }
    return { mode: 'supabase', synced: true };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error: err instanceof Error ? err.message : 'Gagal menyimpan log WhatsApp ke Supabase.',
    };
  }
}

// -----------------------------------------------------------------------------
// Multi-Device Shift Kasir & Petty Cash Mappers, Merge Helpers, & Write Helpers
// -----------------------------------------------------------------------------

const VALID_PETTY_CASH_CATEGORIES: PettyCashCategoryId[] = [
  'es_batu_air',
  'bahan_darurat',
  'kebersihan_operasional',
  'transport_parkir_kurir',
  'utilitas_darurat',
  'atk_perlengkapan',
  'lainnya',
];

export function mapCashierShiftRow(row: Record<string, unknown>): CashierShiftRecord {
  const status: CashierShiftStatus = row.status === 'closed' ? 'closed' : 'open';
  const reconRaw = typeof row.cash_reconciliation_status === 'string' ? row.cash_reconciliation_status : undefined;
  const validRecon: CashReconciliationStatus[] = ['matched', 'short', 'over', 'not_required'];
  const cash_reconciliation_status =
    reconRaw && validRecon.includes(reconRaw as CashReconciliationStatus)
      ? (reconRaw as CashReconciliationStatus)
      : undefined;

  return {
    id: String(row.id),
    shift_number: String(row.shift_number || ''),
    status,
    cashier_id: String(row.cashier_id || ''),
    cashier_name: String(row.cashier_name || 'Kasir'),
    cashier_role: (row.cashier_role as UserRole) || 'cashier',
    shift_label: String(row.shift_label || 'Shift'),
    started_at: String(row.started_at || new Date().toISOString()),
    ended_at: row.ended_at ? String(row.ended_at) : undefined,
    opening_cash: Number(row.opening_cash) || 0,
    has_cash_sales: Boolean(row.has_cash_sales),
    expected_cash_total: Number(row.expected_cash_total) || 0,
    counted_cash_total:
      row.counted_cash_total !== null && row.counted_cash_total !== undefined
        ? Number(row.counted_cash_total)
        : undefined,
    cash_discrepancy:
      row.cash_discrepancy !== null && row.cash_discrepancy !== undefined
        ? Number(row.cash_discrepancy)
        : undefined,
    cash_reconciliation_status,
    denominations: Array.isArray(row.denominations)
      ? (row.denominations as CashDenominationCount[])
      : undefined,
    notes: row.notes ? String(row.notes) : undefined,
    summary:
      row.summary && typeof row.summary === 'object'
        ? (row.summary as ShiftFinancialSnapshot)
        : undefined,
  };
}

export function mapPettyCashTransactionRow(row: Record<string, unknown>): PettyCashTransaction {
  const entryType: PettyCashEntryType = row.entry_type === 'topup' ? 'topup' : 'expense';
  const rawCategory = String(row.category || 'lainnya');
  const category: PettyCashCategoryId = VALID_PETTY_CASH_CATEGORIES.includes(
    rawCategory as PettyCashCategoryId
  )
    ? (rawCategory as PettyCashCategoryId)
    : 'lainnya';

  const rawApproval = String(row.finance_approval_status || '').trim().toLowerCase();
  const financeApprovalStatus: PettyCashTransaction['finance_approval_status'] =
    rawApproval === 'pending' || rawApproval === 'confirmed' || rawApproval === 'rejected'
      ? rawApproval
      : undefined;

  return {
    id: String(row.id),
    reference_number: String(row.reference_number || ''),
    entry_type: entryType,
    category,
    title: String(row.title || 'Transaksi Petty Cash'),
    recipient: row.recipient ? String(row.recipient) : undefined,
    amount: Number(row.amount) || 0,
    transaction_date: String(row.transaction_date || new Date().toISOString()),
    recorded_by_id: String(row.recorded_by_id || ''),
    recorded_by_name: String(row.recorded_by_name || 'Kasir'),
    recorded_by_role: (row.recorded_by_role as UserRole) || 'cashier',
    receipt_note: row.receipt_note ? String(row.receipt_note) : undefined,
    notes: row.notes ? String(row.notes) : undefined,
    finance_approval_status: financeApprovalStatus,
    finance_confirmed_by_name: row.finance_confirmed_by_name
      ? String(row.finance_confirmed_by_name)
      : undefined,
    finance_confirmed_at: row.finance_confirmed_at ? String(row.finance_confirmed_at) : undefined,
    finance_confirmation_note: row.finance_confirmation_note
      ? String(row.finance_confirmation_note)
      : undefined,
    linked_finance_record_id: row.linked_finance_record_id
      ? String(row.linked_finance_record_id)
      : undefined,
  };
}

export function mapPettyCashWeeklyBudgetRow(row: Record<string, unknown>): PettyCashWeeklyBudget {
  return {
    week_start: String(row.week_start || '').slice(0, 10),
    week_end: String(row.week_end || '').slice(0, 10),
    allocated_amount: Number(row.allocated_amount) || 0,
    opening_balance: Number(row.opening_balance) || 0,
    set_by_id: String(row.set_by_id || ''),
    set_by_name: String(row.set_by_name || 'Kasir'),
    set_by_role: (row.set_by_role as UserRole) || 'cashier',
    notes: row.notes ? String(row.notes) : undefined,
    updated_at: String(row.updated_at || new Date().toISOString()),
  };
}

const VALID_FINANCE_INCOME_CATEGORIES: FinanceIncomeCategoryId[] = [
  'investor',
  'tambahan_modal',
  'catering_event',
  'penjualan_biji_merch',
  'sewa_tempat_kolaborasi',
  'pendapatan_lainnya',
];

export function mapFinanceIncomeRow(row: Record<string, unknown>): FinanceIncomeRecord {
  const rawCategory = String(row.category || 'pendapatan_lainnya');
  const category = VALID_FINANCE_INCOME_CATEGORIES.includes(rawCategory as FinanceIncomeCategoryId)
    ? (rawCategory as FinanceIncomeCategoryId)
    : 'pendapatan_lainnya';

  return {
    id: String(row.id),
    category,
    source_name: String(row.source_name || 'Pemasukan Non-Penjualan'),
    reference_number: String(row.reference_number || ''),
    amount: Number(row.amount) || 0,
    payment_method: (row.payment_method as ExpensePaymentMethod) || 'transfer',
    notes: row.notes ? String(row.notes) : undefined,
    recorded_by_name: String(row.recorded_by_name || ''),
    income_date: String(row.income_date || new Date().toISOString()),
  };
}

export async function insertFinanceIncomeToSupabase(
  record: FinanceIncomeRecord
): Promise<SupabaseSyncStatus> {
  if (!isSupabaseConfigured || !supabase) {
    return { mode: 'local', synced: true, id: record.id };
  }
  try {
    const { data, error } = await supabase
      .from('finance_incomes')
      .insert({
        category: record.category,
        source_name: record.source_name,
        reference_number: record.reference_number,
        amount: record.amount,
        payment_method: record.payment_method,
        notes: record.notes ?? null,
        recorded_by_name: record.recorded_by_name,
        income_date: record.income_date,
      })
      .select('id')
      .single();
    if (error) return { mode: 'supabase', synced: false, error: error.message, id: record.id };
    return { mode: 'supabase', synced: true, id: String(data.id) };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error: err instanceof Error ? err.message : 'Gagal menyimpan pemasukan ke Supabase.',
      id: record.id,
    };
  }
}

export async function updateFinanceIncomeInSupabase(
  record: FinanceIncomeRecord
): Promise<SupabaseSyncStatus> {
  if (!isSupabaseConfigured || !supabase) return { mode: 'local', synced: true };
  if (!isUuid(record.id)) return { mode: 'local', synced: false, error: 'ID lokal belum tersinkron.' };
  try {
    const { error } = await supabase
      .from('finance_incomes')
      .update({
        category: record.category,
        source_name: record.source_name,
        reference_number: record.reference_number,
        amount: record.amount,
        payment_method: record.payment_method,
        notes: record.notes ?? null,
        income_date: record.income_date,
      })
      .eq('id', record.id);
    if (error) return { mode: 'supabase', synced: false, error: error.message };
    return { mode: 'supabase', synced: true };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error: err instanceof Error ? err.message : 'Gagal memperbarui pemasukan di Supabase.',
    };
  }
}

export async function deleteFinanceIncomeFromSupabase(
  incomeId: string
): Promise<SupabaseSyncStatus> {
  if (!isSupabaseConfigured || !supabase) return { mode: 'local', synced: true };
  if (!isUuid(incomeId)) return { mode: 'local', synced: true };
  try {
    const { error } = await supabase.from('finance_incomes').delete().eq('id', incomeId);
    if (error) return { mode: 'supabase', synced: false, error: error.message };
    return { mode: 'supabase', synced: true };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error: err instanceof Error ? err.message : 'Gagal menghapus pemasukan di Supabase.',
    };
  }
}

/**
 * Pure merge helper: reconciles incoming remote shifts with local list using `shift_number`
 * or `id` as key, keeping the latest status (closed wins over open for same shift_number).
 */
export function mergeIncomingCashierShifts(
  existing: CashierShiftRecord[],
  incoming: CashierShiftRecord[],
  maxItems = 120
): CashierShiftRecord[] {
  const byKey = new Map<string, CashierShiftRecord>();
  for (const s of existing) {
    byKey.set(s.shift_number || s.id, s);
  }
  for (const s of incoming) {
    const key = s.shift_number || s.id;
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, s);
    } else if (s.status === 'closed' || prev.status !== 'closed' || isUuid(s.id)) {
      byKey.set(key, { ...prev, ...s });
    }
  }
  return Array.from(byKey.values())
    .sort((a, b) => (Date.parse(b.started_at) || 0) - (Date.parse(a.started_at) || 0))
    .slice(0, maxItems);
}

/**
 * Pure merge helper: reconciles incoming remote petty cash transactions by `reference_number` or `id`.
 */
export function mergeIncomingPettyCashTransactions(
  existing: PettyCashTransaction[],
  incoming: PettyCashTransaction[],
  maxItems = 500
): PettyCashTransaction[] {
  const byKey = new Map<string, PettyCashTransaction>();
  for (const tx of existing) {
    byKey.set(tx.reference_number || tx.id, tx);
  }
  for (const tx of incoming) {
    const key = tx.reference_number || tx.id;
    const prev = byKey.get(key);
    byKey.set(key, prev ? { ...prev, ...tx } : tx);
  }
  return Array.from(byKey.values())
    .sort((a, b) => (Date.parse(b.transaction_date) || 0) - (Date.parse(a.transaction_date) || 0))
    .slice(0, maxItems);
}

/**
 * Pure merge helper: reconciles incoming weekly petty cash budgets by `week_start` (latest `updated_at` wins).
 */
export function mergeIncomingPettyCashWeeklyBudgets(
  existing: PettyCashWeeklyBudget[],
  incoming: PettyCashWeeklyBudget[]
): PettyCashWeeklyBudget[] {
  const byWeek = new Map<string, PettyCashWeeklyBudget>();
  for (const b of existing) {
    byWeek.set(b.week_start, b);
  }
  for (const b of incoming) {
    const prev = byWeek.get(b.week_start);
    if (!prev || (Date.parse(b.updated_at) || 0) >= (Date.parse(prev.updated_at) || 0)) {
      byWeek.set(b.week_start, b);
    }
  }
  return Array.from(byWeek.values()).sort((a, b) => b.week_start.localeCompare(a.week_start));
}

export async function upsertCashierShiftToSupabase(
  shift: CashierShiftRecord
): Promise<SupabaseSyncStatus & { id?: string }> {
  if (!isSupabaseConfigured || !supabase || cashierShiftsTableUnavailable) {
    return { mode: 'local', synced: true };
  }
  try {
    const payload = {
      shift_number: shift.shift_number,
      status: shift.status,
      cashier_id: shift.cashier_id,
      cashier_name: shift.cashier_name,
      cashier_role: shift.cashier_role,
      shift_label: shift.shift_label,
      started_at: shift.started_at,
      ended_at: shift.ended_at ?? null,
      opening_cash: shift.opening_cash,
      has_cash_sales: shift.has_cash_sales,
      expected_cash_total: shift.expected_cash_total,
      counted_cash_total:
        shift.counted_cash_total !== undefined ? shift.counted_cash_total : null,
      cash_discrepancy: shift.cash_discrepancy !== undefined ? shift.cash_discrepancy : null,
      cash_reconciliation_status: shift.cash_reconciliation_status ?? null,
      denominations: shift.denominations ?? null,
      notes: shift.notes ?? '',
      summary: shift.summary ?? null,
      updated_at: new Date().toISOString(),
    };

    const { data, error } = await supabase
      .from('cashier_shifts')
      .upsert(payload, { onConflict: 'shift_number' })
      .select('id')
      .single();

    if (error) {
      if (isMissingTableOrSchemaError(error)) {
        cashierShiftsTableUnavailable = true;
      }
      return { mode: 'supabase', synced: false, error: error.message };
    }
    return { mode: 'supabase', synced: true, id: data?.id ? String(data.id) : undefined };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error: err instanceof Error ? err.message : 'Gagal menyimpan shift kasir ke Supabase.',
    };
  }
}

export async function insertPettyCashTransactionToSupabase(
  tx: PettyCashTransaction
): Promise<SupabaseSyncStatus & { id?: string }> {
  if (!isSupabaseConfigured || !supabase || pettyCashTxTableUnavailable) {
    return { mode: 'local', synced: true };
  }
  try {
    const corePayload = {
      reference_number: tx.reference_number,
      entry_type: tx.entry_type,
      category: tx.category,
      title: tx.title,
      recipient: tx.recipient ?? '',
      amount: tx.amount,
      transaction_date: tx.transaction_date,
      recorded_by_id: tx.recorded_by_id,
      recorded_by_name: tx.recorded_by_name,
      recorded_by_role: tx.recorded_by_role,
      receipt_note: tx.receipt_note ?? '',
      notes: tx.notes ?? '',
    };

    const extendedPayload = {
      ...corePayload,
      finance_approval_status: tx.finance_approval_status ?? 'confirmed',
      finance_confirmed_by_name: tx.finance_confirmed_by_name ?? '',
      finance_confirmed_at: tx.finance_confirmed_at ?? null,
      finance_confirmation_note: tx.finance_confirmation_note ?? '',
      linked_finance_record_id: tx.linked_finance_record_id ?? null,
    };

    const { data, error } = await supabase
      .from('petty_cash_transactions')
      .upsert(extendedPayload, { onConflict: 'reference_number' })
      .select('id')
      .single();

    if (error) {
      // Fallback to core columns if the new approval columns haven't been added in Supabase yet
      const errMsg = String(error.message || '').toLowerCase();
      if (errMsg.includes('finance_approval_status') || errMsg.includes('column')) {
        const retry = await supabase
          .from('petty_cash_transactions')
          .upsert(corePayload, { onConflict: 'reference_number' })
          .select('id')
          .single();
        if (!retry.error) {
          return {
            mode: 'supabase',
            synced: true,
            id: retry.data?.id ? String(retry.data.id) : undefined,
          };
        }
      }
      if (isMissingTableOrSchemaError(error)) {
        pettyCashTxTableUnavailable = true;
      }
      return { mode: 'supabase', synced: false, error: error.message };
    }
    return { mode: 'supabase', synced: true, id: data?.id ? String(data.id) : undefined };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error:
        err instanceof Error ? err.message : 'Gagal menyimpan transaksi petty cash ke Supabase.',
    };
  }
}

export async function updatePettyCashConfirmationInSupabase(
  tx: PettyCashTransaction
): Promise<SupabaseSyncStatus> {
  if (!isSupabaseConfigured || !supabase || pettyCashTxTableUnavailable) {
    return { mode: 'local', synced: true };
  }
  try {
    const patch = {
      finance_approval_status: tx.finance_approval_status ?? 'confirmed',
      finance_confirmed_by_name: tx.finance_confirmed_by_name ?? '',
      finance_confirmed_at: tx.finance_confirmed_at ?? new Date().toISOString(),
      finance_confirmation_note: tx.finance_confirmation_note ?? '',
      linked_finance_record_id: tx.linked_finance_record_id ?? null,
    };
    const query = isUuid(tx.id)
      ? supabase.from('petty_cash_transactions').update(patch).eq('id', tx.id)
      : supabase
          .from('petty_cash_transactions')
          .update(patch)
          .eq('reference_number', tx.reference_number);
    const { error } = await query;
    if (error) {
      return { mode: 'supabase', synced: false, error: error.message };
    }
    return { mode: 'supabase', synced: true };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error:
        err instanceof Error
          ? err.message
          : 'Gagal memperbarui status konfirmasi petty cash di Supabase.',
    };
  }
}

export async function deletePettyCashTransactionFromSupabase(
  txId: string,
  referenceNumber?: string
): Promise<SupabaseSyncStatus> {
  if (!isSupabaseConfigured || !supabase || pettyCashTxTableUnavailable) {
    return { mode: 'local', synced: true };
  }
  try {
    const query = isUuid(txId)
      ? supabase.from('petty_cash_transactions').delete().eq('id', txId)
      : referenceNumber
        ? supabase.from('petty_cash_transactions').delete().eq('reference_number', referenceNumber)
        : null;
    if (!query) return { mode: 'local', synced: true };
    const { error } = await query;
    if (error) {
      if (isMissingTableOrSchemaError(error)) {
        pettyCashTxTableUnavailable = true;
      }
      return { mode: 'supabase', synced: false, error: error.message };
    }
    return { mode: 'supabase', synced: true };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error:
        err instanceof Error ? err.message : 'Gagal menghapus transaksi petty cash di Supabase.',
    };
  }
}

export async function upsertPettyCashWeeklyBudgetToSupabase(
  budget: PettyCashWeeklyBudget
): Promise<SupabaseSyncStatus> {
  if (!isSupabaseConfigured || !supabase || pettyCashBudgetsTableUnavailable) {
    return { mode: 'local', synced: true };
  }
  try {
    const { error } = await supabase.from('petty_cash_weekly_budgets').upsert(
      {
        week_start: budget.week_start,
        week_end: budget.week_end,
        allocated_amount: budget.allocated_amount,
        opening_balance: budget.opening_balance,
        set_by_id: budget.set_by_id,
        set_by_name: budget.set_by_name,
        set_by_role: budget.set_by_role,
        notes: budget.notes ?? '',
        updated_at: budget.updated_at,
      },
      { onConflict: 'week_start' }
    );
    if (error) {
      if (isMissingTableOrSchemaError(error)) {
        pettyCashBudgetsTableUnavailable = true;
      }
      return { mode: 'supabase', synced: false, error: error.message };
    }
    return { mode: 'supabase', synced: true };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error:
        err instanceof Error
          ? err.message
          : 'Gagal menyimpan anggaran petty cash mingguan ke Supabase.',
    };
  }
}

export function mapEmployeeShiftScheduleRow(row: Record<string, unknown>): EmployeeShiftSchedule {
  const rawType = String(row.type || 'work');
  const type: ShiftScheduleType =
    rawType === 'off' || rawType === 'sick' ? rawType : 'work';
  return {
    id: String(row.id || `shf-${Date.now()}`),
    employee_id: String(row.employee_id || ''),
    employee_name: String(row.employee_name || 'Karyawan'),
    date: String(row.date || '').slice(0, 10),
    shift_label: String(row.shift_label || 'Shift Pagi'),
    start_time: String(row.start_time || '07:00'),
    end_time: String(row.end_time || '15:00'),
    station: (String(row.station || 'Barista & Kasir') as ShiftStation),
    type,
    notes: typeof row.notes === 'string' && row.notes.trim() ? row.notes : undefined,
    created_by: String(row.created_by || 'Owner'),
    created_at: String(row.created_at || new Date().toISOString()),
    updated_at: String(row.updated_at || row.created_at || new Date().toISOString()),
  };
}

export function mapEmployeeAllowanceQuotaRow(
  row: Record<string, unknown>
): EmployeeAllowanceQuota {
  return {
    employee_id: String(row.employee_id || ''),
    daily_drink_quota: Math.max(0, Number(row.daily_drink_quota ?? 1)),
    daily_food_quota: Math.max(0, Number(row.daily_food_quota ?? 1)),
    monthly_budget_limit: Math.max(0, Number(row.monthly_budget_limit ?? 0)),
    is_active: row.is_active !== false,
    updated_at: String(row.updated_at || new Date().toISOString()),
  };
}

export function mapEmployeeAllowanceLogRow(row: Record<string, unknown>): EmployeeAllowanceLog {
  const rawKind = String(row.category_kind || row.kind || 'drink');
  const category_kind: AllowanceCategoryKind = rawKind === 'food' ? 'food' : 'drink';
  return {
    id: String(row.id || `alw-${Date.now()}`),
    employee_id: String(row.employee_id || ''),
    employee_name: String(row.employee_name || 'Karyawan'),
    menu_id: String(row.menu_id || ''),
    menu_name: String(row.menu_name || 'Menu'),
    category_kind,
    quantity: Math.max(1, Number(row.quantity ?? 1)),
    unit_hpp: Number(row.unit_hpp ?? 0),
    total_hpp: Number(row.total_hpp ?? 0),
    selling_price_value: Number(row.selling_price_value ?? 0),
    notes: typeof row.notes === 'string' && row.notes.trim() ? row.notes : undefined,
    recorded_by_name: String(row.recorded_by_name || row.recorded_by || 'Owner'),
    consumed_at: String(row.consumed_at || row.created_at || new Date().toISOString()),
  };
}

export function mapShiftCalibrationRow(row: Record<string, unknown>): ShiftCalibrationRecord {
  const rawTaste = String(row.taste_result || 'balanced');
  const taste: CalibrationTasteResult =
    rawTaste === 'under' || rawTaste === 'over' ? rawTaste : 'balanced';
  return {
    id: String(row.id || `cal-${Date.now()}`),
    shift_id: String(row.shift_id || ''),
    shift_number: String(row.shift_number || ''),
    menu_id: String(row.menu_id || ''),
    menu_name: String(row.menu_name || 'Menu Kopi'),
    inventory_item_id: String(row.inventory_item_id || ''),
    inventory_item_name: String(row.inventory_item_name || 'Biji Kopi'),
    inventory_unit: String(row.inventory_unit || 'gram'),
    dose_grams: Number(row.dose_grams ?? 18),
    shots_count: Math.max(1, Number(row.shots_count ?? 1)),
    total_grams: Number(row.total_grams ?? 18),
    deducted_stock_qty: Number(row.deducted_stock_qty ?? row.total_grams ?? 18),
    yield_ml: row.yield_ml != null && row.yield_ml !== '' ? Number(row.yield_ml) : undefined,
    extraction_seconds:
      row.extraction_seconds != null && row.extraction_seconds !== ''
        ? Number(row.extraction_seconds)
        : undefined,
    grind_setting:
      typeof row.grind_setting === 'string' && row.grind_setting.trim()
        ? row.grind_setting
        : undefined,
    taste_result: taste,
    notes: typeof row.notes === 'string' && row.notes.trim() ? row.notes : undefined,
    barista_id: typeof row.barista_id === 'string' ? row.barista_id : undefined,
    barista_name: String(row.barista_name || 'Barista'),
    barista_role: normalizeEmployeeRole(row.barista_role),
    stock_before: row.stock_before != null ? Number(row.stock_before) : undefined,
    stock_after: row.stock_after != null ? Number(row.stock_after) : undefined,
    created_at: String(row.created_at || new Date().toISOString()),
  };
}

export async function upsertEmployeeShiftScheduleToSupabase(
  schedule: EmployeeShiftSchedule
): Promise<SupabaseSyncStatus> {
  if (!isSupabaseConfigured || !supabase || employeeShiftsTableUnavailable) {
    return { mode: 'local', synced: true };
  }
  try {
    const { error } = await supabase.from('employee_shift_schedules').upsert(
      {
        id: schedule.id,
        employee_id: schedule.employee_id,
        employee_name: schedule.employee_name,
        date: schedule.date,
        shift_label: schedule.shift_label,
        start_time: schedule.start_time,
        end_time: schedule.end_time,
        station: schedule.station,
        type: schedule.type,
        notes: schedule.notes ?? '',
        created_by: schedule.created_by,
        created_at: schedule.created_at,
        updated_at: schedule.updated_at,
      },
      { onConflict: 'id' }
    );
    if (error) {
      if (isMissingTableOrSchemaError(error)) {
        employeeShiftsTableUnavailable = true;
      }
      return { mode: 'supabase', synced: false, error: error.message };
    }
    return { mode: 'supabase', synced: true };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error: err instanceof Error ? err.message : 'Gagal menyimpan jadwal shift ke Supabase.',
    };
  }
}

export async function upsertEmployeeShiftSchedulesBulkToSupabase(
  schedules: EmployeeShiftSchedule[]
): Promise<SupabaseSyncStatus> {
  if (!isSupabaseConfigured || !supabase || employeeShiftsTableUnavailable || schedules.length === 0) {
    return { mode: 'local', synced: true };
  }
  try {
    const payload = schedules.map((s) => ({
      id: s.id,
      employee_id: s.employee_id,
      employee_name: s.employee_name,
      date: s.date,
      shift_label: s.shift_label,
      start_time: s.start_time,
      end_time: s.end_time,
      station: s.station,
      type: s.type,
      notes: s.notes ?? '',
      created_by: s.created_by,
      created_at: s.created_at,
      updated_at: s.updated_at,
    }));
    const { error } = await supabase
      .from('employee_shift_schedules')
      .upsert(payload, { onConflict: 'id' });
    if (error) {
      if (isMissingTableOrSchemaError(error)) {
        employeeShiftsTableUnavailable = true;
      }
      return { mode: 'supabase', synced: false, error: error.message };
    }
    return { mode: 'supabase', synced: true };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error: err instanceof Error ? err.message : 'Gagal menyinkronkan jadwal shift ke Supabase.',
    };
  }
}

export async function deleteEmployeeShiftScheduleFromSupabase(
  shiftId: string
): Promise<SupabaseSyncStatus> {
  if (!isSupabaseConfigured || !supabase || employeeShiftsTableUnavailable) {
    return { mode: 'local', synced: true };
  }
  try {
    const { error } = await supabase
      .from('employee_shift_schedules')
      .delete()
      .eq('id', shiftId);
    if (error) {
      if (isMissingTableOrSchemaError(error)) {
        employeeShiftsTableUnavailable = true;
      }
      return { mode: 'supabase', synced: false, error: error.message };
    }
    return { mode: 'supabase', synced: true };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error: err instanceof Error ? err.message : 'Gagal menghapus jadwal shift di Supabase.',
    };
  }
}

export async function upsertEmployeeAllowanceQuotaToSupabase(
  quota: EmployeeAllowanceQuota
): Promise<SupabaseSyncStatus> {
  if (!isSupabaseConfigured || !supabase || allowanceQuotasTableUnavailable) {
    return { mode: 'local', synced: true };
  }
  try {
    const { error } = await supabase.from('employee_allowance_quotas').upsert(
      {
        employee_id: quota.employee_id,
        daily_drink_quota: quota.daily_drink_quota,
        daily_food_quota: quota.daily_food_quota,
        monthly_budget_limit: quota.monthly_budget_limit ?? 0,
        is_active: quota.is_active,
        updated_at: quota.updated_at,
      },
      { onConflict: 'employee_id' }
    );
    if (error) {
      if (isMissingTableOrSchemaError(error)) {
        allowanceQuotasTableUnavailable = true;
      }
      return { mode: 'supabase', synced: false, error: error.message };
    }
    return { mode: 'supabase', synced: true };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error: err instanceof Error ? err.message : 'Gagal menyimpan kuota jatah karyawan ke Supabase.',
    };
  }
}

export async function insertEmployeeAllowanceLogToSupabase(
  log: EmployeeAllowanceLog
): Promise<SupabaseSyncStatus> {
  if (!isSupabaseConfigured || !supabase || allowanceLogsTableUnavailable) {
    return { mode: 'local', synced: true };
  }
  try {
    const { error } = await supabase.from('employee_allowance_logs').upsert(
      {
        id: log.id,
        employee_id: log.employee_id,
        employee_name: log.employee_name,
        menu_id: log.menu_id,
        menu_name: log.menu_name,
        category_kind: log.category_kind,
        quantity: log.quantity,
        unit_hpp: log.unit_hpp,
        total_hpp: log.total_hpp,
        selling_price_value: log.selling_price_value,
        notes: log.notes ?? '',
        recorded_by_name: log.recorded_by_name,
        consumed_at: log.consumed_at,
      },
      { onConflict: 'id' }
    );
    if (error) {
      if (isMissingTableOrSchemaError(error)) {
        allowanceLogsTableUnavailable = true;
      }
      return { mode: 'supabase', synced: false, error: error.message };
    }
    return { mode: 'supabase', synced: true };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error: err instanceof Error ? err.message : 'Gagal menyimpan log jatah karyawan ke Supabase.',
    };
  }
}

export async function deleteEmployeeAllowanceLogFromSupabase(
  logId: string
): Promise<SupabaseSyncStatus> {
  if (!isSupabaseConfigured || !supabase || allowanceLogsTableUnavailable) {
    return { mode: 'local', synced: true };
  }
  try {
    const { error } = await supabase
      .from('employee_allowance_logs')
      .delete()
      .eq('id', logId);
    if (error) {
      if (isMissingTableOrSchemaError(error)) {
        allowanceLogsTableUnavailable = true;
      }
      return { mode: 'supabase', synced: false, error: error.message };
    }
    return { mode: 'supabase', synced: true };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error: err instanceof Error ? err.message : 'Gagal menghapus log jatah karyawan di Supabase.',
    };
  }
}

export async function recordShiftCalibrationInSupabase(
  record: ShiftCalibrationRecord
): Promise<SupabaseSyncStatus & { stockAfter?: number }> {
  if (!isSupabaseConfigured || !supabase) {
    return { mode: 'local', synced: true };
  }

  // 1. Prefer SECURITY DEFINER atomic RPC (handles stock deduction + log insert atomically for all active roles)
  try {
    const { data, error } = await supabase.rpc('record_shift_calibration_atomic', {
      p_payload: {
        id: record.id,
        shift_id: record.shift_id,
        shift_number: record.shift_number,
        menu_id: record.menu_id,
        menu_name: record.menu_name,
        inventory_item_id: record.inventory_item_id,
        inventory_item_name: record.inventory_item_name,
        inventory_unit: record.inventory_unit,
        dose_grams: record.dose_grams,
        shots_count: record.shots_count,
        total_grams: record.total_grams,
        deducted_stock_qty: record.deducted_stock_qty,
        yield_ml: record.yield_ml ?? null,
        extraction_seconds: record.extraction_seconds ?? null,
        grind_setting: record.grind_setting ?? '',
        taste_result: record.taste_result,
        notes: record.notes ?? '',
        barista_id: record.barista_id ?? '',
        barista_name: record.barista_name,
        barista_role: record.barista_role,
        created_at: record.created_at,
      },
    });

    if (!error && data && typeof data === 'object') {
      const payload = data as { ok?: boolean; error?: string; stock_after?: number };
      if (payload.ok) {
        shiftCalibrationsTableUnavailable = false;
        return {
          mode: 'supabase',
          synced: true,
          stockAfter: typeof payload.stock_after === 'number' ? payload.stock_after : undefined,
        };
      }
      return {
        mode: 'supabase',
        synced: false,
        error: payload.error || 'Gagal mencatat kalibrasi di database.',
      };
    }

    const code = String(error?.code ?? '');
    if (error && code !== 'PGRST202' && code !== '42883') {
      return { mode: 'supabase', synced: false, error: error.message };
    }
  } catch {
    // Fall through to direct table fallback when RPC is unavailable
  }

  // 2. Fallback: update inventory_items stock directly + insert shift_calibrations if table exists
  try {
    if (isUuid(record.inventory_item_id) && typeof record.stock_after === 'number') {
      await supabase
        .from('inventory_items')
        .update({
          current_stock: record.stock_after,
          updated_at: new Date().toISOString(),
        })
        .eq('id', record.inventory_item_id);
    }

    if (!shiftCalibrationsTableUnavailable) {
      const { error: insertErr } = await supabase.from('shift_calibrations').upsert(
        {
          id: record.id,
          shift_id: record.shift_id,
          shift_number: record.shift_number,
          menu_id: record.menu_id,
          menu_name: record.menu_name,
          inventory_item_id: record.inventory_item_id,
          inventory_item_name: record.inventory_item_name,
          inventory_unit: record.inventory_unit,
          dose_grams: record.dose_grams,
          shots_count: record.shots_count,
          total_grams: record.total_grams,
          deducted_stock_qty: record.deducted_stock_qty,
          yield_ml: record.yield_ml ?? null,
          extraction_seconds: record.extraction_seconds ?? null,
          grind_setting: record.grind_setting ?? '',
          taste_result: record.taste_result,
          notes: record.notes ?? '',
          barista_id: record.barista_id ?? '',
          barista_name: record.barista_name,
          barista_role: record.barista_role,
          stock_before: record.stock_before ?? 0,
          stock_after: record.stock_after ?? 0,
          created_at: record.created_at,
        },
        { onConflict: 'id' }
      );
      if (insertErr) {
        if (isMissingTableOrSchemaError(insertErr)) {
          shiftCalibrationsTableUnavailable = true;
        }
        return { mode: 'supabase', synced: false, error: insertErr.message };
      }
    }

    return { mode: 'supabase', synced: true };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error: err instanceof Error ? err.message : 'Gagal menyinkronkan kalibrasi ke Supabase.',
    };
  }
}

export async function deleteShiftCalibrationInSupabase(
  record: ShiftCalibrationRecord,
  restoredStockAfter?: number
): Promise<SupabaseSyncStatus> {
  if (!isSupabaseConfigured || !supabase) {
    return { mode: 'local', synced: true };
  }

  try {
    const { data, error } = await supabase.rpc('delete_shift_calibration_atomic', {
      p_calibration_id: record.id,
    });
    if (!error && data && typeof data === 'object') {
      const payload = data as { ok?: boolean; error?: string };
      if (payload.ok) {
        return { mode: 'supabase', synced: true };
      }
      return {
        mode: 'supabase',
        synced: false,
        error: payload.error || 'Gagal menghapus kalibrasi di database.',
      };
    }

    const code = String(error?.code ?? '');
    if (error && code !== 'PGRST202' && code !== '42883') {
      return { mode: 'supabase', synced: false, error: error.message };
    }
  } catch {
    // Fall through to direct fallback
  }

  try {
    if (isUuid(record.inventory_item_id) && typeof restoredStockAfter === 'number') {
      await supabase
        .from('inventory_items')
        .update({
          current_stock: restoredStockAfter,
          updated_at: new Date().toISOString(),
        })
        .eq('id', record.inventory_item_id);
    }

    if (!shiftCalibrationsTableUnavailable) {
      const { error } = await supabase
        .from('shift_calibrations')
        .delete()
        .eq('id', record.id);
      if (error) {
        if (isMissingTableOrSchemaError(error)) {
          shiftCalibrationsTableUnavailable = true;
        }
        return { mode: 'supabase', synced: false, error: error.message };
      }
    }

    return { mode: 'supabase', synced: true };
  } catch (err) {
    return {
      mode: 'supabase',
      synced: false,
      error: err instanceof Error ? err.message : 'Gagal menghapus kalibrasi di Supabase.',
    };
  }
}
