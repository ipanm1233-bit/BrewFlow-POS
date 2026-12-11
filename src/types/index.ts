export type UserRole = 'owner' | 'manager' | 'head_barista' | 'cashier';

export type PageId =
  | 'dashboard'
  | 'pos'
  | 'orders'
  | 'vouchers'
  | 'menu-hpp'
  | 'inventory'
  | 'purchasing'
  | 'petty-cash'
  | 'vendors'
  | 'stock-opname'
  | 'membership'
  | 'tv-display'
  | 'employees'
  | 'settings';

export type ItemCategoryType = 'raw_material' | 'packaging' | 'asset' | 'operational';
export type ExpenseCategoryId =
  | 'pembelian_bahan_baku'
  | 'gaji_karyawan'
  | 'sewa_tempat'
  | 'listrik_air_internet'
  | 'gas_kebersihan'
  | 'kemasan_perlengkapan'
  | 'pemasaran_promo'
  | 'komisi_platform_online'
  | 'perawatan_mesin'
  | 'pajak_perizinan'
  | 'cicilan_pinjaman'
  | 'pembelian_asset'
  | 'biaya_lain_lain';

export type AssetCondition = 'Baik' | 'Perlu Servis' | 'Rusak';
export type EmploymentStatus = 'Tetap' | 'Kontrak' | 'Part-Time' | 'Probation';
export type OrderType = 'dine_in' | 'takeaway' | 'delivery';
export type PaymentMethod = 'cash' | 'qris' | 'debit';
export type ExpensePaymentMethod = 'transfer' | 'cash' | 'qris' | 'debit';
export type OrderStatus = 'draft' | 'completed' | 'cancelled';
export type MemberTier = 'Silver' | 'Gold' | 'Platinum';
export type OpnameFrequency = 'daily' | 'weekly' | 'monthly';

export interface UserProfile {
  id: string;
  full_name: string;
  email: string;
  username?: string;
  has_password?: boolean;
  password_hash?: string;
  role: UserRole;
  phone_number: string;
  avatar_initials: string;
  photo_url?: string;
  is_active: boolean;
  shift?: string;
  position?: string;
  employment_status?: EmploymentStatus;
  monthly_salary?: number;
  join_date?: string;
  emergency_contact?: string;
  notes?: string;
  created_at: string;
}

export interface UsernameLoginAuditLog {
  id: string;
  username: string;
  employee_name: string;
  role: UserRole;
  owner_email: string;
  email_status: 'sent' | 'queued' | 'failed';
  email_error?: string;
  device_info: string;
  logged_in_at: string;
}

export type ShiftScheduleType = 'work' | 'off' | 'sick';

export type ShiftStation =
  | 'Barista'
  | 'Kasir'
  | 'Barista & Kasir'
  | 'Kitchen'
  | 'Floor'
  | 'Supervisor';

export interface EmployeeShiftSchedule {
  id: string;
  employee_id: string;
  employee_name: string;
  /** Calendar date in YYYY-MM-DD (local business date where the shift starts) */
  date: string;
  shift_label: string;
  /** 24-hour HH:MM start time (empty for off/sick entries) */
  start_time: string;
  /** 24-hour HH:MM end time (may be earlier than start_time for overnight shifts) */
  end_time: string;
  station: ShiftStation;
  type: ShiftScheduleType;
  notes?: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface Category {
  id: string;
  name: string;
  icon_name: 'grid' | 'coffee' | 'cup-soda' | 'utensils' | 'cookie';
  sort_order: number;
}

export interface InventoryItem {
  id: string;
  name: string;
  sku: string;
  category_type: ItemCategoryType;
  expense_category?: ExpenseCategoryId;
  unit: string;
  current_stock: number;
  min_stock_threshold: number;
  last_purchase_price: number;
  asset_condition?: AssetCondition;
  updated_at: string;
}

/**
 * Resep item prep: 1 satuan `prep_item` (mis. "Freebach Espresso (Prep 1:3)")
 * membutuhkan `quantity_per_unit` satuan `component_item` (mis. biji kopi).
 * Dipakai untuk menghitung stok efektif prep dari bahan induknya.
 */
export interface InventoryPrepComponent {
  id: string;
  prep_item_id: string;
  component_item_id: string;
  quantity_per_unit: number;
  updated_at?: string;
}

export interface MenuRecipeItem {
  id: string;
  menu_id: string;
  inventory_item_id: string;
  quantity_needed: number;
}

export interface MenuBundleItem {
  menu_id: string;
  menu_name: string;
  quantity: number;
}

export interface MenuItem {
  id: string;
  category_id: string;
  name: string;
  description: string;
  image_url?: string;
  selling_price: number;
  is_available: boolean;
  visual_tone: 'espresso' | 'latte' | 'matcha' | 'berry' | 'pastry' | 'savory' | 'chocolate' | 'citrus';
  recipes: MenuRecipeItem[];
  is_bundle?: boolean;
  bundle_items?: MenuBundleItem[];
}

export interface Customer {
  id: string;
  name: string;
  phone_number: string;
  email: string;
  points: number;
  tier: MemberTier;
  total_spent: number;
  created_at: string;
}

export interface CartItem {
  menu: MenuItem;
  quantity: number;
  note?: string;
}

export interface OrderItemRecord {
  id: string;
  menu_id: string;
  menu_name: string;
  quantity: number;
  unit_price: number;
  unit_hpp?: number;
  subtotal: number;
  notes?: string;
}

export interface OrderRecord {
  id: string;
  order_number: string;
  cashier_id: string;
  cashier_name: string;
  customer_id: string | null;
  customer_name: string | null;
  order_type: OrderType;
  table_number: string;
  subtotal: number;
  discount_amount: number;
  voucher_code?: string | null;
  voucher_discount_amount?: number;
  tax_amount: number;
  total_amount: number;
  points_earned?: number;
  payment_method: PaymentMethod;
  status: OrderStatus;
  sync_status?: 'synced' | 'pending_sync' | 'local';
  notes: string;
  items: OrderItemRecord[];
  created_at: string;
}

export type PurchaseChannel = 'offline' | 'marketplace';
export type ExpensePayeeType = 'supplier' | 'individual';
export type ExpensePaymentTerm = 'cash_immediate' | 'tempo';
export type ExpensePaymentStatus = 'paid' | 'unpaid';
export type ExpenseFundingSource =
  | 'kas_cafe'
  | 'dana_talang'
  | 'owner_lain'
  | 'keuntungan_cafe';

export interface PurchaseItemRecord {
  id?: string;
  inventory_item_id: string | null;
  item_name: string;
  unit: string;
  quantity: number;
  unit_price: number;
  /** Invoice-level packaging breakdown (auto-split to base stock unit & HPP) */
  package_count?: number;
  package_size?: number;
  package_label?: string;
  invoice_line_price?: number;
  item_discount?: number;
  net_line_total?: number;
  /**
   * Non-destructive stock & HPP conversion metadata.
   * Preserves original finance `quantity`, `unit`, `unit_price`, and invoice `total_cost`
   * while syncing realistic base units (ml, gr, pcs, lembar, buah, slice) to Inventory & Menu HPP.
   */
  stock_unit?: string;
  stock_conversion_factor?: number;
  stock_quantity?: number;
  stock_unit_price?: number;
  /** True when entered via "Input Bebas" (free-text expense) so auto-sync never imports it to Inventory */
  skip_inventory_sync?: boolean;
}

export interface PurchaseRecord {
  id: string;
  expense_category: ExpenseCategoryId;
  supplier_name: string;
  payee_type?: ExpensePayeeType;
  invoice_number: string;
  total_cost: number;
  payment_method?: ExpensePaymentMethod;
  payment_source?: ExpenseFundingSource;
  payment_term?: ExpensePaymentTerm;
  payment_status?: ExpensePaymentStatus;
  due_date?: string; // YYYY-MM-DD or ISO date string
  paid_at?: string; // ISO timestamp when invoice is paid/settled
  paid_by_name?: string;
  settlement_payment_method?: ExpensePaymentMethod;
  settlement_notes?: string;
  purchase_channel?: PurchaseChannel;
  marketplace_name?: string;
  subtotal_before_discount?: number;
  total_item_discount?: number;
  marketplace_voucher_discount?: number;
  shipping_cost?: number;
  service_fee?: number;
  notes?: string;
  purchased_by_name: string;
  purchase_date: string;
  items: PurchaseItemRecord[];
}

export type FinanceIncomeCategoryId =
  | 'investor'
  | 'tambahan_modal'
  | 'catering_event'
  | 'penjualan_biji_merch'
  | 'sewa_tempat_kolaborasi'
  | 'pendapatan_lainnya';

export interface FinanceIncomeRecord {
  id: string;
  category: FinanceIncomeCategoryId;
  source_name: string;
  reference_number: string;
  amount: number;
  payment_method: ExpensePaymentMethod;
  notes?: string;
  recorded_by_name: string;
  income_date: string; // ISO string
}

export type FinanceActivityAction = 'edit' | 'delete';
export type FinanceActivityTargetType = 'expense' | 'income';

export interface FinanceAuditActor {
  id: string;
  name: string;
  role: UserRole;
}

export interface FinanceActivityLogEntry {
  id: string;
  action: FinanceActivityAction;
  target_type: FinanceActivityTargetType;
  record_id: string;
  reference_number: string;
  record_title: string;
  amount_before: number;
  amount_after?: number;
  summary: string;
  actor_id: string;
  actor_name: string;
  actor_role: UserRole;
  created_at: string;
}

export type AllowanceCategoryKind = 'food' | 'drink';

export interface EmployeeAllowanceQuota {
  employee_id: string;
  daily_food_quota: number;
  daily_drink_quota: number;
  monthly_budget_limit?: number;
  is_active: boolean;
  updated_at: string;
}

export interface EmployeeAllowanceLog {
  id: string;
  employee_id: string;
  employee_name: string;
  menu_id: string;
  menu_name: string;
  category_kind: AllowanceCategoryKind;
  quantity: number;
  unit_hpp: number;
  total_hpp: number;
  selling_price_value: number;
  notes?: string;
  recorded_by_name: string;
  consumed_at: string;
}

export type ExportFileFormat = 'xlsx' | 'csv';

export interface StockOpnameSchedule {
  id: string;
  title: string;
  frequency: OpnameFrequency;
  execution_time: string;
  day_of_week?: number;
  day_of_month?: number;
  target_category: ItemCategoryType | 'all';
  is_active: boolean;
  is_due_now: boolean;
  last_completed_at?: string;
}

export interface StockOpnameDetailItem {
  inventory_item_id: string;
  item_name: string;
  sku: string;
  unit: string;
  system_stock: number;
  actual_stock: number;
  variance: number;
  unit_price: number;
  reason?: string;
}

export interface StockOpnameLog {
  id: string;
  schedule_id?: string | null;
  schedule_title: string;
  performed_by_name: string;
  notes: string;
  total_items_checked: number;
  discrepancy_count: number;
  completed_at: string;
  whatsapp_sent?: boolean;
  details?: StockOpnameDetailItem[];
}

export type WhatsAppEventType =
  | 'opname_reminder'
  | 'low_stock_alert'
  | 'pos_receipt'
  | 'opname_report'
  | 'shift_started'
  | 'shift_ended'
  | 'restock_request'
  | 'periodic_recap'
  | 'test_message';

export interface WhatsAppLogEntry {
  id: string;
  event_type: WhatsAppEventType;
  targets: string[];
  preview: string;
  mode: 'edge_function' | 'local';
  status: 'sent' | 'failed';
  error?: string;
  sent_at: string;
}

export type ThermalPrinterConnectionType =
  | 'browser'
  | 'bluetooth'
  | 'rawbt'
  | 'usb_serial'
  | 'network';

export type OperationalNotificationType =
  | 'opname'
  | 'low_stock'
  | 'owner_message'
  | 'restock_request'
  | 'new_order'
  | 'purchase'
  | 'info';

export interface AppNotification {
  id: string;
  type: OperationalNotificationType;
  title: string;
  message: string;
  targetPage: PageId;
  targetRoles?: UserRole[];
  senderName?: string;
  senderRole?: UserRole;
  restockRequestId?: string;
  timestamp: string;
  createdAt?: string;
  unread: boolean;
}

export interface VendorRecord {
  id: string;
  name: string;
  contact_person: string;
  phone: string;
  email?: string;
  category_type: ItemCategoryType;
  supplied_items: string[];
  address?: string;
  payment_terms?: string;
  notes?: string;
  is_active: boolean;
  created_at: string;
}

export type RestockRequestStatus = 'pending' | 'ordered' | 'completed';

export interface RestockRequestRecord {
  id: string;
  inventory_item_id: string;
  item_name: string;
  unit: string;
  current_stock: number;
  requested_quantity: number;
  urgency: 'normal' | 'urgent';
  notes?: string;
  requested_by_id: string;
  requested_by_name: string;
  requested_by_role: UserRole;
  status: RestockRequestStatus;
  handled_by_name?: string;
  created_at: string;
  updated_at: string;
}

export interface StoreSettings {
  shopName: string;
  address: string;
  phone: string;
  customerServiceContact: string;
  shopLogoUrl: string | null;
  taxEnabled: boolean;
  taxPercent: number;
  taxLabel: string;
  receiptPaperWidth: '58mm' | '80mm';
  receiptHeaderText: string;
  receiptFooterText: string;
  receiptShowLogo: boolean;
  receiptShowCashierAndTable: boolean;
  receiptShowMemberInfo: boolean;
  receiptShowCustomerService: boolean;
  // Thermal Printer Hardware Sync Settings
  printerConnectionType: ThermalPrinterConnectionType;
  printerDeviceName: string;
  printerNetworkIp: string;
  printerNetworkPort: number;
  printerNetworkBridgeUrl: string;
  printerBaudRate: number;
  printerAutoCut: boolean;
  printerOpenCashDrawer: boolean;
  printerAutoPrintAfterPayment: boolean;
  printerCopies: number;
  // WhatsApp Gateway Settings
  whatsappGatewayProvider: 'fonnte' | 'wablas';
  whatsappGatewayUrl: string;
  whatsappOwnerPhone: string;
  whatsappManagerPhone: string;
  whatsappAutoReceipt: boolean;
  whatsappAutoOpnameReminder: boolean;
  whatsappAutoLowStock: boolean;
  whatsappAutoShiftAlert: boolean;
  whatsappAutoRestockRequest: boolean;
  whatsappAutoPeriodicRecap: boolean;
  whatsappPeriodicRecapHours: number;
  // Owner Login Confirmation Email Alert
  ownerLoginAlertEmail: string;
}

export type MembershipPromoType = 'new_member' | 'free_product' | 'discount' | 'double_points';

export interface MembershipTierRule {
  tier: MemberTier;
  min_total_spent: number;
  discount_percent: number;
  points_multiplier: number;
  welcome_benefit: string;
}

export interface RedeemableRewardItem {
  id: string;
  menu_id: string;
  menu_name: string;
  points_required: number;
  max_redemptions_per_member: number;
  total_quota: number;
  redeemed_count: number;
  is_active: boolean;
}

export interface MembershipPromoProgram {
  id: string;
  title: string;
  description: string;
  promo_type: MembershipPromoType;
  start_date: string;
  end_date: string;
  max_redemptions_per_member: number;
  max_customer_quota: number;
  claimed_count: number;
  bonus_points?: number;
  discount_percent?: number;
  reward_menu_id?: string | null;
  reward_menu_name?: string | null;
  eligible_tiers: MemberTier[];
  is_active: boolean;
}

export interface RedemptionLimitConfig {
  min_points_to_redeem: number;
  max_free_products_per_day: number;
  max_free_products_per_month: number;
  point_earning_step_rupiah: number;
  new_member_welcome_points: number;
  new_member_promo_enabled: boolean;
  new_member_promo_title: string;
  new_member_promo_start_date: string;
  new_member_promo_end_date: string;
  new_member_max_quota: number;
  new_member_claimed_count: number;
  new_member_free_menu_id: string | null;
}

export interface MembershipProgramConfig {
  limits: RedemptionLimitConfig;
  tiers: MembershipTierRule[];
  rewards: RedeemableRewardItem[];
  promos: MembershipPromoProgram[];
}

export interface MemberRedemptionLog {
  id: string;
  customer_id: string;
  customer_name: string;
  reward_id?: string;
  promo_id?: string;
  label: string;
  points_spent: number;
  redeemed_at: string;
}

export interface StoreVideoItem {
  id: string;
  title: string;
  subtitle?: string;
  source_type: 'mp4' | 'youtube' | 'upload';
  url: string;
  embed_url?: string;
  is_active: boolean;
  show_promo_ticker: boolean;
  created_by_name: string;
  created_at: string;
}

export type VoucherSchemeType =
  | 'percentage_discount'
  | 'fixed_discount'
  | 'special_item_price'
  | 'buy_x_get_y'
  | 'bundle_price';

export interface VoucherRecord {
  id: string;
  code: string;
  title: string;
  description: string;
  scheme_type: VoucherSchemeType;
  discount_percent?: number;
  max_discount_amount?: number;
  discount_amount?: number;
  special_price?: number;
  buy_quantity?: number;
  free_quantity?: number;
  bundle_quantity?: number;
  bundle_price?: number;
  target_menu_ids: string[];
  min_purchase_amount: number;
  valid_from_date: string; // YYYY-MM-DD
  valid_until_date: string; // YYYY-MM-DD
  start_time: string; // HH:mm
  end_time: string; // HH:mm
  active_days: number[]; // 0=Minggu .. 6=Sabtu
  max_usage_quota: number; // 0 = tanpa batas
  used_count: number;
  stackable_with_member_discount: boolean;
  is_rush_hour: boolean;
  is_active: boolean;
  created_by_name?: string;
  created_at: string;
}

export type CashierShiftStatus = 'open' | 'closed';

export type CashReconciliationStatus = 'not_required' | 'matched' | 'over' | 'short';

export interface CashDenominationCount {
  denomination: number;
  count: number;
}

export interface ShiftFinancialSnapshot {
  /** Shift-scoped sales metrics (between started_at and ended_at) */
  shiftOrderCount: number;
  shiftItemsSold: number;
  shiftGrossSubtotal: number;
  shiftTotalDiscount: number;
  shiftTotalTax: number;
  shiftTotalSales: number;
  shiftCashSales: number;
  shiftCashOrderCount: number;
  /** Cash expenses paid from the drawer during the shift (petty cash + cash purchases). */
  shiftCashExpenses?: number;
  /** Cash non-sales income received during the shift. */
  shiftCashNonSalesIncome?: number;
  shiftQrisSales: number;
  shiftQrisOrderCount: number;
  shiftDebitSales: number;
  shiftDebitOrderCount: number;
  shiftCancelledCount: number;
  /** Daily financial metrics (same local calendar day as shift end) */
  dailyDateKey: string; // YYYY-MM-DD
  dailyOrderCount: number;
  dailyTotalSales: number;
  dailyCashSales: number;
  dailyQrisSales: number;
  dailyDebitSales: number;
  dailyNonSalesIncome: number;
  dailyTotalExpenses: number;
  dailyCashExpenses: number;
  dailyNetCashFlow: number;
}

export interface CashierShiftRecord {
  id: string;
  shift_number: string;
  status: CashierShiftStatus;
  cashier_id: string;
  cashier_name: string;
  cashier_role: UserRole;
  shift_label: string;
  started_at: string;
  ended_at?: string;
  opening_cash: number;
  has_cash_sales: boolean;
  expected_cash_total: number;
  counted_cash_total?: number;
  cash_discrepancy?: number;
  cash_reconciliation_status?: CashReconciliationStatus;
  denominations?: CashDenominationCount[];
  notes?: string;
  summary?: ShiftFinancialSnapshot;
}

export type PettyCashCategoryId =
  | 'es_batu_air'
  | 'bahan_darurat'
  | 'kebersihan_operasional'
  | 'transport_parkir_kurir'
  | 'utilitas_darurat'
  | 'atk_perlengkapan'
  | 'lainnya';

export type PettyCashEntryType = 'expense' | 'topup';

export type PettyCashFinanceApprovalStatus = 'pending' | 'confirmed' | 'rejected';

export interface PettyCashTransaction {
  id: string;
  reference_number: string;
  entry_type: PettyCashEntryType;
  category: PettyCashCategoryId;
  title: string;
  recipient?: string;
  amount: number;
  transaction_date: string; // ISO string
  recorded_by_id: string;
  recorded_by_name: string;
  recorded_by_role: UserRole;
  receipt_note?: string;
  notes?: string;
  finance_approval_status?: PettyCashFinanceApprovalStatus;
  finance_confirmed_by_name?: string;
  finance_confirmed_at?: string;
  finance_confirmation_note?: string;
  linked_finance_record_id?: string;
}

export interface PettyCashWeeklyBudget {
  week_start: string; // Monday YYYY-MM-DD
  week_end: string; // Sunday YYYY-MM-DD
  allocated_amount: number;
  opening_balance: number;
  set_by_id: string;
  set_by_name: string;
  set_by_role: UserRole;
  notes?: string;
  updated_at: string;
}

export type CalibrationTasteResult = 'under' | 'balanced' | 'over';

export interface ShiftCalibrationRecord {
  id: string;
  shift_id: string;
  shift_number: string;
  menu_id: string;
  menu_name: string;
  inventory_item_id: string;
  inventory_item_name: string;
  inventory_unit: string;
  dose_grams: number;
  shots_count: number;
  total_grams: number;
  deducted_stock_qty: number;
  yield_ml?: number;
  extraction_seconds?: number;
  grind_setting?: string;
  taste_result: CalibrationTasteResult;
  notes?: string;
  barista_id?: string;
  barista_name: string;
  barista_role: UserRole;
  stock_before?: number;
  stock_after?: number;
  created_at: string;
}
