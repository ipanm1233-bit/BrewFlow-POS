import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  INITIAL_CATEGORIES,
  INITIAL_CUSTOMERS,
  INITIAL_EMPLOYEES,
  INITIAL_INVENTORY,
  INITIAL_MENUS,
  INITIAL_OPNAME_LOGS,
  INITIAL_OPNAME_SCHEDULES,
  INITIAL_ORDERS,
  INITIAL_PURCHASES,
  INITIAL_RESTOCK_REQUESTS,
  INITIAL_VENDORS,
  INITIAL_VOUCHERS,
} from '../data/seedData';
import {
  buildMissingCatalog80sRecipesForExistingMenus,
  mergeClientCatalog80s,
} from '../data/clientCatalog80s';
import type {
  AppNotification,
  AssetCondition,
  CalibrationTasteResult,
  CartItem,
  CashDenominationCount,
  CashierShiftRecord,
  Category,
  Customer,
  EmployeeAllowanceLog,
  EmployeeAllowanceQuota,
  EmployeeShiftSchedule,
  EmploymentStatus,
  ExpenseCategoryId,
  ExpenseFundingSource,
  ExpensePayeeType,
  ExpensePaymentMethod,
  ExpensePaymentStatus,
  ExpensePaymentTerm,
  FinanceActivityLogEntry,
  FinanceAuditActor,
  FinanceIncomeCategoryId,
  FinanceIncomeRecord,
  InventoryItem,
  InventoryPrepComponent,
  ItemCategoryType,
  MemberRedemptionLog,
  MemberTier,
  MembershipProgramConfig,
  MembershipPromoProgram,
  MembershipTierRule,
  MenuBundleItem,
  MenuItem,
  OpnameFrequency,
  OperationalNotificationType,
  OrderRecord,
  OrderStatus,
  OrderType,
  PageId,
  PaymentMethod,
  PettyCashCategoryId,
  PettyCashEntryType,
  PettyCashTransaction,
  PettyCashWeeklyBudget,
  PurchaseChannel,
  PurchaseItemRecord,
  PurchaseRecord,
  RedeemableRewardItem,
  RedemptionLimitConfig,
  RestockRequestRecord,
  RestockRequestStatus,
  ShiftCalibrationRecord,
  StockOpnameDetailItem,
  StockOpnameLog,
  StockOpnameSchedule,
  StoreSettings,
  StoreVideoItem,
  UserProfile,
  UserRole,
  UsernameLoginAuditLog,
  VendorRecord,
  VoucherRecord,
  WhatsAppEventType,
  WhatsAppLogEntry,
} from '../types';
import {
  computeEmployeeAllowanceUsage,
  createDefaultAllowanceQuota,
  inferAllowanceKindFromMenu,
  validateAllowanceClaim,
} from '../utils/employeeAllowance';
import {
  buildCopyWeekPlan,
  validateShiftScheduleCandidate,
  validateShiftSwap,
  type ShiftCandidateInput,
  type ShiftValidationIssue,
} from '../utils/employeeShifting';
import {
  DEFAULT_OWNER_ALERT_EMAIL,
  resolveRegisteredOwnerEmails,
} from '../services/loginAlertService';
import {
  ensureAllCategoryTab,
  resolveMenuCategoryId,
} from '../utils/menuCategoryMatcher';
import {
  hashPasswordLocal,
  normalizeUsername,
  sanitizeEmployeeForLocalCache,
  validatePassword,
  validateUsername,
} from '../utils/usernameAuth';
import { generateNextOrderNumber } from '../utils/orderNumber';
import { computeOrderReversal } from '../utils/orderReversal';
import {
  enqueuePendingOrder,
  getPendingOrders,
  isLikelyNetworkFailure,
  markPendingOrderFailed,
  removePendingOrder,
} from '../services/offlineQueueService';
import { getDefaultExpenseCategoryForInventory, getExpenseCategoryLabel } from '../utils/expenseCategories';
import {
  applyTempoStatusUpdate,
  getFundingSourceLabel,
  getPayeeTypeLabel,
  getPaymentStatusLabel,
  resolvePurchasePayeeType,
  resolvePurchasePaymentSource,
  resolvePurchasePaymentStatus,
  resolvePurchasePaymentTerm,
} from '../utils/expenseTempo';
import {
  mergePurchaseWithLocalMeta,
  type StoredPurchaseMetaEntry,
} from '../utils/purchaseMetaSync';
import {
  applyPurchaseEditDeltaToInventory,
  buildIncomeEditSummary,
  buildPurchaseEditSummary,
  createFinanceActivityLogEntry,
  reversePurchaseFromInventory,
} from '../utils/financeAuditLog';
import {
  detachDeletedInventoryFromPurchases,
  findUnlinkedInventoryPurchaseLines,
  reconcilePurchasesToInventory,
  type UnlinkedInventoryPurchaseSummary,
} from '../utils/financeInventorySync';
import {
  getFinanceIncomeCategoryLabel,
  isOrderCancelled,
} from '../utils/financeAnalytics';
import {
  DEFAULT_MEMBERSHIP_PROGRAM,
  isNewMemberPromoEligible,
  validatePromoClaim,
  validateRewardRedemption,
} from '../utils/membershipProgram';
import { calculateCartSummary, calculateOpnameVariance } from '../utils/posCalculations';
import {
  applyUnitConversionsToPurchasesAndInventory,
  type PurchaseUnitConversionDecision,
} from '../utils/purchaseUnitConversion';
import { isOpnameScheduleDue } from '../utils/opnameScheduler';
import { normalizeEmployeeRole } from '../utils/googleAuth';
import { INITIAL_STORE_VIDEOS } from '../utils/tvDisplay';
import {
  stripLegacyDummyEmployees,
  stripLegacyDummyMembership,
  stripLegacyDummyNotifications,
  stripLegacyDummyRestockRequests,
  stripLegacyDummySettings,
  stripLegacyDummyVendors,
  stripLegacyDummyVideos,
  stripLegacyDummyVouchers,
} from '../utils/dummyDataCleanup';
import {
  computeRecipeStockDeductions,
  computeUpdatedMember,
  findInsufficientStockItems,
  generateClientOrderId,
  persistCustomerToSupabase,
  persistImportedOrderToSupabase,
  persistOrderToSupabase,
  type StockDeductionSummary,
  type SupabaseSyncStatus,
} from '../services/posService';
import {
  applyPurchaseToInventory,
  deleteInventoryItemFromSupabase,
  deleteMenuItemFromSupabase,
  deleteOpnameScheduleFromSupabase,
  deletePurchaseFromSupabase,
  fetchActiveOpnameSchedulesFromSupabase,
  haveMenuRecipesChanged,
  linkPurchaseItemsToInventoryInSupabase,
  mergeInventoryWithNewItems,
  persistDetachedPurchaseNotesToSupabase,
  persistPurchaseToSupabase,
  persistStockOpnameToSupabase,
  persistStoreSettingsToSupabase,
  removeInventoryAndPruneRecipes,
  syncMenuRecipesToSupabase,
  updatePurchaseInSupabase,
  updatePurchasePaymentStatusInSupabase,
  upsertInventoryItemToSupabase,
  upsertMenuItemToSupabase,
  upsertOpnameScheduleToSupabase,
} from '../services/operationsService';
import {
  buildLowStockPayload,
  buildOpnameReportPayload,
  buildPeriodicRecapPayload,
  buildPosReceiptPayload,
  buildRestockRequestPayload,
  buildShiftEndedPayload,
  buildShiftStartedPayload,
  dispatchWhatsAppNotification,
} from '../services/whatsappService';
import {
  broadcastOperationalEvent,
  subscribeOperationalBroadcast,
} from '../services/pwaNotificationService';
import { dispatchBackgroundWebPush } from '../services/webPushService';
import {
  mergePrepComponentsForItem,
  removePrepComponentsForItemLocal,
  replaceInventoryPrepComponentsForItem,
  type PrepComponentDraft,
} from '../services/inventoryPrepService';
import {
  buildInventoryStockViewMap,
  computeLowStockItemsWithPrep,
  getInventoryStockView,
  isInventoryLowStockWithPrep,
} from '../utils/inventoryPrep';
import {
  EMPLOYEE_SAFE_COLUMNS,
  getAppSessionToken,
  isSupabaseConfigured,
  supabase,
} from '../lib/supabase';
import {
  canCancelOrders,
  canDeleteFinanceRecords,
  canDeleteShiftCalibrations,
  canEditFinanceRecords,
} from '../utils/rbac';
import {
  applyCalibrationStockDeduction,
  restoreCalibrationStock,
  validateShiftCalibrationInput,
} from '../utils/shiftCalibration';
import {
  cancelOrderInSupabase,
  deleteEmployeeAllowanceLogFromSupabase,
  deleteEmployeeShiftScheduleFromSupabase,
  deleteOperationalNotificationFromSupabase,
  deleteOperationalNotificationsBulkFromSupabase,
  deleteOrderFromSupabase,
  deletePettyCashTransactionFromSupabase,
  deleteRestockRequestFromSupabase,
  deleteRestockRequestsBulkFromSupabase,
  deleteShiftCalibrationInSupabase,
  deleteStoreVideoFromSupabase,
  deleteVendorFromSupabase,
  deleteVoucherFromSupabase,
  deleteFinanceIncomeFromSupabase,
  fetchLatestOperationalSyncFromSupabase,
  fetchMenuCatalogFromSupabase,
  hydrateAllTablesFromSupabase,
  incrementVoucherUsageInSupabase,
  insertEmployeeAllowanceLogToSupabase,
  insertFinanceIncomeToSupabase,
  insertOperationalNotificationToSupabase,
  insertPettyCashTransactionToSupabase,
  insertRestockRequestToSupabase,
  insertWhatsAppLogToSupabase,
  isUuid,
  mapCashierShiftRow,
  mapOperationalNotificationRow,
  mapPettyCashTransactionRow,
  mapPettyCashWeeklyBudgetRow,
  mapRestockRequestRow,
  markOperationalNotificationReadInSupabase,
  mergeIncomingCashierShifts,
  mergeIncomingPettyCashTransactions,
  mergeIncomingPettyCashWeeklyBudgets,
  mergeRealtimeMenuRowIntoMenus,
  persistMemberRedemptionToSupabase,
  persistMembershipProgramToSupabase,
  recordShiftCalibrationInSupabase,
  updateCustomerPointsInSupabase,
  updateFinanceIncomeInSupabase,
  updatePettyCashConfirmationInSupabase,
  updateRestockRequestStatusInSupabase,
  upsertCashierShiftToSupabase,
  upsertEmployeeAllowanceQuotaToSupabase,
  upsertEmployeeShiftScheduleToSupabase,
  upsertEmployeeShiftSchedulesBulkToSupabase,
  upsertPettyCashWeeklyBudgetToSupabase,
  upsertStoreVideoToSupabase,
  upsertVendorToSupabase,
  upsertVoucherToSupabase,
} from '../services/supabaseHydrationService';
import {
  detectNewlyLowStockItems,
  mergeIncomingOperationalNotifications,
  mergeIncomingRestockRequests,
  reconcileRemoteOperationalNotifications,
  reconcileRemoteRestockRequests,
} from '../utils/operationalNotifications';
import { evaluateVoucherOnCart, normalizeVoucherCode } from '../utils/vouchers';
import {
  computeShiftFinancialSnapshot,
  evaluateCashReconciliation,
  generateShiftNumber,
  getCashReconciliationLabel,
  getDefaultShiftLabel,
} from '../utils/cashierShift';
import {
  DEFAULT_WEEKLY_PETTY_CASH_BUDGET,
  calculateWeeklyPettyCashReport,
  generatePettyCashRefNumber,
  getInitialPettyCashApprovalStatus,
  getPettyCashCategoryLabel,
  getWeekBounds,
  mapPettyCashCategoryToExpenseCategory,
  resolvePettyCashApprovalStatus,
} from '../utils/pettyCash';
import {
  DEFAULT_PERIODIC_RECAP_HOURS,
  LAST_PERIODIC_RECAP_STORAGE_KEY,
  computePeriodicRecapSnapshot,
} from '../utils/whatsappRecap';
import { formatRupiah } from '../utils/format';

export type { StoreSettings };

const SETTINGS_STORAGE_KEY = 'brewflow_store_settings_v1';
const CASHIER_SHIFTS_STORAGE_KEY = 'brewflow_cashier_shifts_v1';
const PETTY_CASH_TX_STORAGE_KEY = 'brewflow_petty_cash_tx_v1';
const PETTY_CASH_BUDGETS_STORAGE_KEY = 'brewflow_petty_cash_budgets_v1';
const MEMBERSHIP_PROGRAM_STORAGE_KEY = 'brewflow_membership_program_v1';
const STORE_VIDEOS_STORAGE_KEY = 'brewflow_tv_videos_v1';
const EMPLOYEES_STORAGE_KEY = 'brewflow_employees_v1';
const USERNAME_LOGIN_LOGS_STORAGE_KEY = 'brewflow_username_login_logs_v1';
const VOUCHERS_STORAGE_KEY = 'brewflow_vouchers_v1';

interface CreateOrderInput {
  items: CartItem[];
  orderType: OrderType;
  tableNumber: string;
  customer: Customer | null;
  paymentMethod: PaymentMethod;
  notes: string;
  status: OrderStatus;
  cashier: UserProfile;
  replacesDraftId?: string | null;
  appliedVoucher?: VoucherRecord | null;
  customerNameOverride?: string | null;
  allowanceDiscountAmount?: number;
  enableSupabaseSync?: boolean;
  forceOfflineQueue?: boolean;
}

export interface CreateOrderResult {
  order: OrderRecord;
  pointsEarned: number;
  deductions: StockDeductionSummary[];
  syncStatus: SupabaseSyncStatus;
  whatsappReceiptLog?: WhatsAppLogEntry | null;
}

export interface InventoryItemInput {
  name: string;
  sku: string;
  category_type: ItemCategoryType;
  expense_category?: ExpenseCategoryId;
  unit: string;
  current_stock: number;
  min_stock_threshold: number;
  last_purchase_price: number;
  asset_condition?: AssetCondition;
  enableSupabaseSync?: boolean;
}

export interface MenuItemInput {
  name: string;
  category_id: string;
  selling_price: number;
  description: string;
  visual_tone: MenuItem['visual_tone'];
  image_url?: string;
  is_available?: boolean;
  recipes?: MenuItem['recipes'];
  is_bundle?: boolean;
  bundle_items?: MenuBundleItem[];
  enableSupabaseSync?: boolean;
}

export interface SubmitStockOpnameResult {
  log: StockOpnameLog;
  whatsappLog: WhatsAppLogEntry | null;
  syncStatus: SupabaseSyncStatus;
}

interface SendWhatsAppActionInput {
  eventType: WhatsAppEventType;
  targets: string[];
  data?: Record<string, unknown>;
  customMessage?: string;
  enableSupabaseSync?: boolean;
  isManualTest?: boolean;
}

interface StoreContextValue {
  categories: Category[];
  menus: MenuItem[];
  inventory: InventoryItem[];
  orders: OrderRecord[];
  cashierShifts: CashierShiftRecord[];
  activeCashierShift: CashierShiftRecord | null;
  shiftModalMode: 'start' | 'end' | 'history' | null;
  setShiftModalMode: (mode: 'start' | 'end' | 'history' | null) => void;
  customers: Customer[];
  membershipProgram: MembershipProgramConfig;
  redemptionLogs: MemberRedemptionLog[];
  storeVideos: StoreVideoItem[];
  vouchers: VoucherRecord[];
  vendors: VendorRecord[];
  restockRequests: RestockRequestRecord[];
  prefilledPurchaseVendorId: string | null;
  setPrefilledPurchaseVendorId: (vendorId: string | null) => void;
  purchases: PurchaseRecord[];
  financeIncomes: FinanceIncomeRecord[];
  financeActivityLogs: FinanceActivityLogEntry[];
  pettyCashTransactions: PettyCashTransaction[];
  pettyCashWeeklyBudgets: PettyCashWeeklyBudget[];
  defaultWeeklyPettyCashBudget: number;
  opnameSchedules: StockOpnameSchedule[];
  dueOpnameSchedules: StockOpnameSchedule[];
  opnameLogs: StockOpnameLog[];
  whatsappLogs: WhatsAppLogEntry[];
  usernameLoginLogs: UsernameLoginAuditLog[];
  employees: UserProfile[];
  employeeAllowances: EmployeeAllowanceLog[];
  employeeAllowanceQuotas: Record<string, EmployeeAllowanceQuota>;
  employeeShiftSchedules: EmployeeShiftSchedule[];
  shiftCalibrations: ShiftCalibrationRecord[];
  employeesSyncStatus: 'idle' | 'synced' | 'local_only' | 'error';
  employeesSyncError: string | null;
  settings: StoreSettings;
  notifications: AppNotification[];
  hasDueOpname: boolean;
  lowStockItems: InventoryItem[];
  inventoryPrepComponents: InventoryPrepComponent[];
  saveInventoryPrepComponents: (
    prepItemId: string,
    drafts: PrepComponentDraft[],
    enableSupabaseSync?: boolean
  ) => Promise<{ ok: boolean; error?: string }>;
  pendingOfflineOrdersCount: number;
  isSyncingOfflineQueue: boolean;
  syncOfflineQueueNow: () => Promise<{ syncedCount: number; remainingCount: number }>;
  addVendor: (input: Omit<VendorRecord, 'id' | 'created_at'>) => VendorRecord;
  updateVendor: (vendorId: string, patch: Partial<Omit<VendorRecord, 'id' | 'created_at'>>) => void;
  deleteVendor: (vendorId: string) => void;
  submitRestockRequest: (input: {
    inventory_item_id: string;
    requested_quantity: number;
    urgency: 'normal' | 'urgent';
    notes?: string;
    requested_by_id: string;
    requested_by_name: string;
    requested_by_role: UserRole;
  }) => RestockRequestRecord | null;
  updateRestockRequestStatus: (
    requestId: string,
    status: RestockRequestStatus,
    handledByName: string,
    handledByRole?: UserRole
  ) => void;
  deleteRestockRequest: (requestId: string) => Promise<{ ok: boolean; error?: string }>;
  deleteAllRestockRequests: (
    requestIds?: string[]
  ) => Promise<{ ok: boolean; error?: string; deletedCount: number }>;
  sendOperationalMessage: (input: {
    title: string;
    message: string;
    type?: OperationalNotificationType;
    targetRoles: UserRole[];
    targetPage: PageId;
    senderName: string;
    senderRole: UserRole;
  }) => AppNotification;
  isLocallyDispatchedNotification: (notificationId: string) => boolean;
  markNotificationRead: (notificationId: string) => void;
  markAllNotificationsRead: (role: UserRole) => void;
  deleteNotification: (notificationId: string) => Promise<{ ok: boolean; error?: string }>;
  deleteAllNotifications: (
    role: UserRole,
    notificationIds?: string[]
  ) => Promise<{ ok: boolean; error?: string; deletedCount: number }>;
  addVoucher: (input: Omit<VoucherRecord, 'id' | 'used_count' | 'created_at'>) => Promise<{ ok: boolean; voucher?: VoucherRecord; error?: string }>;
  addVoucherBatch: (
    codes: string[],
    template: Omit<VoucherRecord, 'id' | 'code' | 'used_count' | 'created_at'>
  ) => Promise<{ ok: boolean; count: number; vouchers: VoucherRecord[] }>;
  updateVoucher: (
    voucherId: string,
    patch: Partial<Omit<VoucherRecord, 'id' | 'created_at'>>
  ) => Promise<{ ok: boolean; error?: string }>;
  toggleVoucherActive: (voucherId: string) => void;
  deleteVoucher: (voucherId: string) => void;
  inventoryCostAccessBlocked: boolean;
  refreshAllFromSupabase: () => Promise<void>;
  refreshOpnameWatcher: (enableSupabaseSync?: boolean) => Promise<void>;
  sendWhatsAppMessage: (input: SendWhatsAppActionInput) => Promise<WhatsAppLogEntry>;
  lastPeriodicRecapAt: string | null;
  sendPeriodicRecapWhatsApp: (options?: {
    enableSupabaseSync?: boolean;
    isManual?: boolean;
  }) => Promise<WhatsAppLogEntry | null>;
  createOrder: (input: CreateOrderInput) => Promise<CreateOrderResult>;
  startCashierShift: (input: {
    cashierId: string;
    cashierName: string;
    cashierRole: UserRole;
    shiftLabel?: string;
    openingCash: number;
    notes?: string;
  }) => CashierShiftRecord;
  closeCashierShift: (input: {
    shiftId: string;
    countedCashTotal: number | null;
    denominations?: CashDenominationCount[];
    notes?: string;
  }) => { ok: boolean; shift?: CashierShiftRecord; error?: string };
  deleteDraftOrder: (orderId: string) => void;
  cancelOrder: (input: {
    orderId: string;
    reason?: string;
    cancelledByName: string;
    cancelledByRole: UserRole;
  }) => Promise<{ ok: boolean; error?: string }>;
  importOrdersBulk: (
    importedOrders: OrderRecord[],
    options?: { enableSupabaseSync?: boolean }
  ) => Promise<{ importedCount: number; skippedDuplicates: number; syncedCount: number }>;
  unlinkedFinanceInventorySummary: UnlinkedInventoryPurchaseSummary;
  financeInventorySyncError: string | null;
  syncPurchasesToInventory: (options?: { enableSupabaseSync?: boolean }) => Promise<{
    createdCount: number;
    updatedCount: number;
    linkedLinesCount: number;
    touchedPurchasesCount: number;
    syncedToSupabase: boolean;
    supabaseError?: string;
  }>;
  importFinanceBulk: (input: {
    purchases: PurchaseRecord[];
    incomes: FinanceIncomeRecord[];
    newInventoryItems?: InventoryItem[];
    purchasedById: string;
    updateInventoryStock?: boolean;
    enableSupabaseSync?: boolean;
  }) => Promise<{
    importedPurchasesCount: number;
    importedIncomesCount: number;
    skippedDuplicateInvoices: number;
    skippedDuplicateIncomes: number;
    syncedPurchasesCount: number;
    createdInventoryCount: number;
    updatedInventoryCount: number;
    supabaseError?: string;
  }>;
  addCustomer: (input: {
    name: string;
    phone_number: string;
    email: string;
    enableSupabaseSync?: boolean;
  }) => Promise<Customer>;
  adjustCustomerPoints: (customerId: string, delta: number) => void;
  updateMembershipLimits: (patch: Partial<RedemptionLimitConfig>) => void;
  updateMembershipTier: (
    tier: MemberTier,
    patch: Partial<Omit<MembershipTierRule, 'tier'>>
  ) => void;
  addRedeemableReward: (input: Omit<RedeemableRewardItem, 'id' | 'redeemed_count'>) => void;
  updateRedeemableReward: (rewardId: string, patch: Partial<RedeemableRewardItem>) => void;
  deleteRedeemableReward: (rewardId: string) => void;
  addMembershipPromo: (input: Omit<MembershipPromoProgram, 'id' | 'claimed_count'>) => void;
  updateMembershipPromo: (promoId: string, patch: Partial<MembershipPromoProgram>) => void;
  deleteMembershipPromo: (promoId: string) => void;
  redeemMemberReward: (
    customerId: string,
    rewardId: string
  ) => { ok: boolean; message: string };
  claimMemberPromo: (
    customerId: string,
    promoId: string
  ) => { ok: boolean; message: string };
  addStoreVideo: (input: Omit<StoreVideoItem, 'id' | 'created_at'>) => StoreVideoItem;
  deleteStoreVideo: (videoId: string) => void;
  toggleStoreVideo: (videoId: string) => void;
  moveStoreVideo: (videoId: string, direction: 'up' | 'down') => void;
  addMenuItem: (input: MenuItemInput) => Promise<MenuItem>;
  updateMenuItem: (
    menuId: string,
    patch: Partial<MenuItemInput>
  ) => Promise<{ ok: boolean; syncMode?: 'supabase' | 'local'; error?: string }>;
  deleteMenuItem: (menuId: string, enableSupabaseSync?: boolean) => Promise<void>;
  toggleMenuAvailability: (menuId: string, enableSupabaseSync?: boolean) => void;
  updateMenuRecipes: (
    menuId: string,
    recipes: MenuItem['recipes'],
    enableSupabaseSync?: boolean
  ) => Promise<{ ok: boolean; syncMode?: 'supabase' | 'local'; error?: string }>;
  restoreMissingCatalog80sRecipes: (enableSupabaseSync?: boolean) => Promise<{
    restoredMenusCount: number;
    restoredMenuNames: string[];
    supabaseSynced: boolean;
    supabaseError?: string;
  }>;
  importClientCatalog80s: (enableSupabaseSync?: boolean) => Promise<{
    addedInventoryCount: number;
    addedMenusCount: number;
    skippedInventoryCount: number;
    skippedMenusCount: number;
    supabaseSynced: boolean;
    supabaseError?: string;
  }>;
  addInventoryItem: (input: InventoryItemInput) => Promise<InventoryItem>;
  updateInventoryItem: (
    itemId: string,
    patch: Partial<InventoryItemInput>
  ) => Promise<{ ok: boolean; error?: string }>;
  deleteInventoryItem: (
    itemId: string,
    enableSupabaseSync?: boolean
  ) => Promise<{ ok: boolean; affectedMenuCount: number; error?: string }>;
  updateAssetCondition: (
    itemId: string,
    condition: AssetCondition,
    enableSupabaseSync?: boolean
  ) => Promise<void>;
  createPurchase: (input: {
    expense_category: ExpenseCategoryId;
    supplier_name: string;
    invoice_number: string;
    purchase_date?: string;
    payment_method?: ExpensePaymentMethod;
    notes?: string;
    purchased_by_id: string;
    purchased_by_name: string;
    items: PurchaseItemRecord[];
    extraInventoryItems?: InventoryItem[];
    purchase_channel?: PurchaseChannel;
    marketplace_name?: string;
    subtotal_before_discount?: number;
    total_item_discount?: number;
    marketplace_voucher_discount?: number;
    shipping_cost?: number;
    service_fee?: number;
    net_total_cost?: number;
    payee_type?: ExpensePayeeType;
    payment_source?: ExpenseFundingSource;
    payment_term?: ExpensePaymentTerm;
    payment_status?: ExpensePaymentStatus;
    due_date?: string;
    paid_at?: string;
    paid_by_name?: string;
    settlement_payment_method?: ExpensePaymentMethod;
    settlement_notes?: string;
    enableSupabaseSync?: boolean;
  }) => Promise<{ purchase: PurchaseRecord; syncStatus: SupabaseSyncStatus }>;
  setEmployeeAllowanceQuota: (
    employeeId: string,
    patch: Partial<Omit<EmployeeAllowanceQuota, 'employee_id'>>
  ) => void;
  recordEmployeeAllowance: (input: {
    employeeId: string;
    menuId: string;
    quantity: number;
    notes?: string;
    recordedByName: string;
  }) => { ok: boolean; message: string; log?: EmployeeAllowanceLog };
  recordEmployeeAllowanceBatch: (input: {
    employeeId: string;
    items: Array<{ menuId: string; quantity: number; note?: string }>;
    orderNote?: string;
    orderNumber?: string;
    skipInventoryDeduction?: boolean;
    recordedByName: string;
  }) => { ok: boolean; message: string; logs: EmployeeAllowanceLog[] };
  deleteEmployeeAllowance: (logId: string) => void;
  addEmployeeShift: (
    input: ShiftCandidateInput & { created_by: string }
  ) => {
    ok: boolean;
    shift?: EmployeeShiftSchedule;
    errors: ShiftValidationIssue[];
    warnings: ShiftValidationIssue[];
  };
  updateEmployeeShift: (
    shiftId: string,
    patch: ShiftCandidateInput
  ) => {
    ok: boolean;
    shift?: EmployeeShiftSchedule;
    errors: ShiftValidationIssue[];
    warnings: ShiftValidationIssue[];
  };
  deleteEmployeeShift: (shiftId: string) => void;
  swapEmployeeShifts: (
    shiftAId: string,
    shiftBId: string
  ) => {
    ok: boolean;
    errors: ShiftValidationIssue[];
    warnings: ShiftValidationIssue[];
  };
  copyPreviousWeekShifts: (
    sourceWeekStart: string,
    targetWeekStart: string,
    createdBy: string
  ) => {
    addedCount: number;
    skippedCount: number;
    skippedReasons: string[];
  };
  recordShiftCalibration: (input: {
    menuId: string;
    inventoryItemId: string;
    doseGrams: number;
    shotsCount: number;
    yieldMl?: number;
    extractionSeconds?: number;
    grindSetting?: string;
    tasteResult: CalibrationTasteResult;
    notes?: string;
    baristaId?: string;
    baristaName: string;
    baristaRole: UserRole;
  }) => Promise<{
    ok: boolean;
    message: string;
    calibration?: ShiftCalibrationRecord;
    syncedToSupabase?: boolean;
  }>;
  deleteShiftCalibration: (input: {
    calibrationId: string;
    actorRole: UserRole;
  }) => Promise<{ ok: boolean; message: string; syncedToSupabase?: boolean }>;
  updatePurchase: (input: {
    purchaseId: string;
    patch: {
      expense_category: ExpenseCategoryId;
      supplier_name: string;
      invoice_number: string;
      purchase_date: string;
      payment_method: ExpensePaymentMethod;
      payment_source?: ExpenseFundingSource;
      paid_by_name?: string;
      purchase_channel?: PurchaseChannel;
      marketplace_name?: string;
      marketplace_voucher_discount?: number;
      shipping_cost?: number;
      service_fee?: number;
      payee_type?: ExpensePayeeType;
      payment_term?: ExpensePaymentTerm;
      payment_status?: ExpensePaymentStatus;
      due_date?: string;
      notes?: string;
      items: PurchaseItemRecord[];
    };
    actor: FinanceAuditActor;
    enableSupabaseSync?: boolean;
  }) => Promise<{ ok: boolean; purchase?: PurchaseRecord; error?: string }>;
  updatePurchasePaymentStatus: (input: {
    purchaseId: string;
    nextStatus: ExpensePaymentStatus;
    paymentSource?: ExpenseFundingSource;
    paidByName?: string;
    settlementMethod?: ExpensePaymentMethod;
    settlementDate?: string;
    settlementNotes?: string;
    actor: FinanceAuditActor;
    enableSupabaseSync?: boolean;
  }) => Promise<{ ok: boolean; purchase?: PurchaseRecord; error?: string }>;
  applyPurchaseUnitConversions: (input: {
    decisions: PurchaseUnitConversionDecision[];
    enableSupabaseSync?: boolean;
  }) => Promise<{
    appliedLinesCount: number;
    touchedPurchasesCount: number;
    touchedInventoryCount: number;
    syncedToSupabase: boolean;
    supabaseError?: string;
  }>;
  deletePurchase: (input: {
    purchaseId: string;
    actor: FinanceAuditActor;
    enableSupabaseSync?: boolean;
  }) => Promise<{ ok: boolean; error?: string }>;
  addFinanceIncome: (input: {
    category: FinanceIncomeCategoryId;
    source_name: string;
    reference_number?: string;
    amount: number;
    payment_method: ExpensePaymentMethod;
    notes?: string;
    recorded_by_name: string;
    income_date?: string;
  }) => Promise<FinanceIncomeRecord>;
  updateFinanceIncome: (input: {
    incomeId: string;
    patch: {
      category: FinanceIncomeCategoryId;
      source_name: string;
      reference_number: string;
      amount: number;
      payment_method: ExpensePaymentMethod;
      notes?: string;
      income_date: string;
    };
    actor: FinanceAuditActor;
  }) => Promise<{ ok: boolean; income?: FinanceIncomeRecord; error?: string }>;
  deleteFinanceIncome: (
    incomeId: string,
    actor: FinanceAuditActor
  ) => Promise<{ ok: boolean; error?: string }>;
  submitStockOpname: (input: {
    scheduleId: string | null;
    scheduleTitle: string;
    performedById: string;
    performedByName: string;
    notes: string;
    counts: Array<{ inventoryItemId: string; actualStock: number; reason?: string }>;
    enableSupabaseSync?: boolean;
  }) => Promise<SubmitStockOpnameResult>;
  addOpnameSchedule: (input: {
    title: string;
    frequency: OpnameFrequency;
    execution_time: string;
    day_of_week?: number;
    day_of_month?: number;
    target_category: ItemCategoryType | 'all';
    enableSupabaseSync?: boolean;
  }) => Promise<StockOpnameSchedule>;
  toggleOpnameSchedule: (scheduleId: string, enableSupabaseSync?: boolean) => Promise<void>;
  deleteOpnameSchedule: (scheduleId: string, enableSupabaseSync?: boolean) => Promise<void>;
  addEmployee: (input: {
    full_name: string;
    email: string;
    username?: string;
    password?: string;
    role: UserRole;
    phone_number: string;
    shift: string;
    position?: string;
    employment_status?: EmploymentStatus;
    monthly_salary?: number;
    join_date?: string;
    emergency_contact?: string;
    notes?: string;
  }) => Promise<{ ok: boolean; error?: string; syncedToSupabase?: boolean }>;
  updateEmployee: (
    employeeId: string,
    patch: Partial<UserProfile>
  ) => Promise<{ ok: boolean; error?: string }>;
  setEmployeeCredentials: (
    employeeId: string,
    username: string,
    password?: string
  ) => Promise<{ ok: boolean; error?: string }>;
  recordUsernameLoginLog: (entry: UsernameLoginAuditLog) => void;
  deleteEmployee: (employeeId: string) => Promise<{ ok: boolean; error?: string }>;
  revokeAllEmployeeSessions: (
    employeeId: string
  ) => Promise<{ ok: boolean; revokedCount?: number; error?: string }>;
  updateEmployeeRole: (
    employeeId: string,
    role: UserRole
  ) => Promise<{ ok: boolean; error?: string }>;
  setWeeklyPettyCashBudget: (input: {
    weekStart: string;
    allocatedAmount: number;
    openingBalance?: number;
    notes?: string;
    actor: FinanceAuditActor;
  }) => { ok: boolean; budget?: PettyCashWeeklyBudget; error?: string };
  addPettyCashTransaction: (input: {
    entryType: PettyCashEntryType;
    category: PettyCashCategoryId;
    title: string;
    recipient?: string;
    amount: number;
    transactionDate?: string;
    receiptNote?: string;
    notes?: string;
    actor: FinanceAuditActor;
  }) => { ok: boolean; transaction?: PettyCashTransaction; error?: string };
  deletePettyCashTransaction: (input: {
    transactionId: string;
    actor: FinanceAuditActor;
  }) => { ok: boolean; error?: string };
  confirmPettyCashTransaction: (input: {
    transactionId: string;
    decision: 'confirmed' | 'rejected';
    note?: string;
    actor: FinanceAuditActor;
    enableSupabaseSync?: boolean;
  }) => Promise<{ ok: boolean; error?: string; linkedPurchaseId?: string }>;
  updateSettings: (
    patch: Partial<StoreSettings>,
    enableSupabaseSync?: boolean
  ) => Promise<{ ok: boolean; error?: string }>;
}

const StoreContext = createContext<StoreContextValue | null>(null);

export const INITIAL_SETTINGS: StoreSettings = {
  shopName: 'BrewFlow Coffee',
  address: '',
  phone: '',
  customerServiceContact: '',
  shopLogoUrl: null,
  taxEnabled: true,
  taxPercent: 10,
  taxLabel: 'PB1 / Pajak Restoran',
  receiptPaperWidth: '58mm',
  receiptHeaderText: '',
  receiptFooterText: 'Terima kasih atas kunjungan Anda!',
  receiptShowLogo: true,
  receiptShowCashierAndTable: true,
  receiptShowMemberInfo: true,
  receiptShowCustomerService: false,
  // Thermal Printer Defaults
  printerConnectionType: 'browser',
  printerDeviceName: '',
  printerNetworkIp: '192.168.1.100',
  printerNetworkPort: 9100,
  printerNetworkBridgeUrl: 'http://localhost:8765/print',
  printerBaudRate: 9600,
  printerAutoCut: true,
  printerOpenCashDrawer: false,
  printerAutoPrintAfterPayment: false,
  printerCopies: 1,
  // WhatsApp Gateway Defaults
  whatsappGatewayProvider: 'fonnte',
  whatsappGatewayUrl: 'https://api.fonnte.com/send',
  whatsappOwnerPhone: '',
  whatsappManagerPhone: '',
  whatsappAutoReceipt: false,
  whatsappAutoOpnameReminder: false,
  whatsappAutoLowStock: false,
  whatsappAutoShiftAlert: true,
  whatsappAutoRestockRequest: true,
  whatsappAutoPeriodicRecap: true,
  whatsappPeriodicRecapHours: DEFAULT_PERIODIC_RECAP_HOURS,
  // Owner Login Confirmation Email Alert
  ownerLoginAlertEmail: DEFAULT_OWNER_ALERT_EMAIL,
};

function loadInitialSettings(): StoreSettings {
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return INITIAL_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<StoreSettings>;
    return stripLegacyDummySettings({ ...INITIAL_SETTINGS, ...parsed });
  } catch {
    return INITIAL_SETTINGS;
  }
}

function loadInitialMembershipProgram(): MembershipProgramConfig {
  try {
    const raw = window.localStorage.getItem(MEMBERSHIP_PROGRAM_STORAGE_KEY);
    if (!raw) return DEFAULT_MEMBERSHIP_PROGRAM;
    const parsed = JSON.parse(raw) as Partial<MembershipProgramConfig>;
    return stripLegacyDummyMembership({
      limits: { ...DEFAULT_MEMBERSHIP_PROGRAM.limits, ...(parsed.limits ?? {}) },
      tiers:
        Array.isArray(parsed.tiers) && parsed.tiers.length > 0
          ? parsed.tiers
          : DEFAULT_MEMBERSHIP_PROGRAM.tiers,
      rewards: Array.isArray(parsed.rewards) ? parsed.rewards : [],
      promos: Array.isArray(parsed.promos) ? parsed.promos : [],
    });
  } catch {
    return DEFAULT_MEMBERSHIP_PROGRAM;
  }
}

function loadInitialStoreVideos(): StoreVideoItem[] {
  try {
    const raw = window.localStorage.getItem(STORE_VIDEOS_STORAGE_KEY);
    if (!raw) return INITIAL_STORE_VIDEOS;
    const parsed = JSON.parse(raw) as StoreVideoItem[];
    if (!Array.isArray(parsed)) return INITIAL_STORE_VIDEOS;
    // Strip stale blob: URLs and legacy dummy videos
    return stripLegacyDummyVideos(parsed.filter((v) => v && v.url && !v.url.startsWith('blob:')));
  } catch {
    return INITIAL_STORE_VIDEOS;
  }
}

function loadInitialEmployees(): UserProfile[] {
  try {
    const raw = window.localStorage.getItem(EMPLOYEES_STORAGE_KEY);
    if (!raw) return INITIAL_EMPLOYEES;
    const parsed = JSON.parse(raw) as UserProfile[];
    if (!Array.isArray(parsed) || parsed.length === 0) return INITIAL_EMPLOYEES;
    const cleaned = stripLegacyDummyEmployees(parsed);
    return cleaned.length > 0 ? cleaned : INITIAL_EMPLOYEES;
  } catch {
    return INITIAL_EMPLOYEES;
  }
}

function loadInitialUsernameLoginLogs(): UsernameLoginAuditLog[] {
  try {
    const raw = window.localStorage.getItem(USERNAME_LOGIN_LOGS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as UsernameLoginAuditLog[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function loadInitialVouchers(): VoucherRecord[] {
  try {
    const raw = window.localStorage.getItem(VOUCHERS_STORAGE_KEY);
    if (!raw) return INITIAL_VOUCHERS;
    const parsed = JSON.parse(raw) as VoucherRecord[];
    return Array.isArray(parsed) ? stripLegacyDummyVouchers(parsed) : INITIAL_VOUCHERS;
  } catch {
    return INITIAL_VOUCHERS;
  }
}

const VENDORS_STORAGE_KEY = 'brewflow_vendors_v1';
const RESTOCK_REQUESTS_STORAGE_KEY = 'brewflow_restock_requests_v1';
const OPS_NOTIFICATIONS_STORAGE_KEY = 'brewflow_ops_notifications_v1';
const DISMISSED_AUTO_NOTIFS_STORAGE_KEY = 'brewflow_dismissed_auto_notifs_v1';
const READ_AUTO_NOTIFS_STORAGE_KEY = 'brewflow_read_auto_notifs_v1';
const EMPLOYEE_ALLOWANCES_STORAGE_KEY = 'brewflow_employee_allowances_v1';
const EMPLOYEE_ALLOWANCE_QUOTAS_STORAGE_KEY = 'brewflow_employee_allowance_quotas_v1';
const EMPLOYEE_SHIFT_SCHEDULES_STORAGE_KEY = 'brewflow_employee_shift_schedules_v1';
const SHIFT_CALIBRATIONS_STORAGE_KEY = 'brewflow_shift_calibrations_v1';
const MENU_BUNDLES_STORAGE_KEY = 'brewflow_menu_bundles_v1';
const MENUS_STORAGE_KEY = 'brewflow_menus_v1';
const PURCHASE_META_STORAGE_KEY = 'brewflow_purchase_meta_v1';
const FINANCE_INCOMES_STORAGE_KEY = 'brewflow_finance_incomes_v1';
const FINANCE_ACTIVITY_LOGS_STORAGE_KEY = 'brewflow_finance_activity_logs_v1';

type StoredBundleMeta = Record<string, { is_bundle: boolean; bundle_items: MenuBundleItem[] }>;
type StoredPurchaseMeta = Record<string, StoredPurchaseMetaEntry>;

function loadBundleMetaMap(): StoredBundleMeta {
  try {
    const raw = window.localStorage.getItem(MENU_BUNDLES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as StoredBundleMeta;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveBundleMetaEntry(menuId: string, isBundle?: boolean, bundleItems?: MenuBundleItem[]) {
  try {
    const current = loadBundleMetaMap();
    if (isBundle && bundleItems && bundleItems.length > 0) {
      current[menuId] = { is_bundle: true, bundle_items: bundleItems };
    } else {
      delete current[menuId];
    }
    window.localStorage.setItem(MENU_BUNDLES_STORAGE_KEY, JSON.stringify(current));
  } catch {
    // Ignore storage quota errors
  }
}

function applyBundleMetaToMenus(list: MenuItem[]): MenuItem[] {
  const meta = loadBundleMetaMap();
  return list.map((m) => {
    const entry = meta[m.id];
    if (!entry) return m;
    return {
      ...m,
      is_bundle: entry.is_bundle,
      bundle_items: entry.bundle_items,
    };
  });
}

function loadInitialMenus(): MenuItem[] {
  try {
    const raw = window.localStorage.getItem(MENUS_STORAGE_KEY);
    // No cache at all = brand-new install/demo. Seed the starter catalog.
    if (raw === null) return applyBundleMetaToMenus(INITIAL_MENUS);
    const parsed = JSON.parse(raw) as MenuItem[];
    if (!Array.isArray(parsed)) return applyBundleMetaToMenus(INITIAL_MENUS);
    // An explicitly empty list means the Owner deleted every menu on purpose.
    // Do NOT restore the demo catalog in that case ("menu muncul lagi").
    return applyBundleMetaToMenus(parsed);
  } catch {
    return applyBundleMetaToMenus(INITIAL_MENUS);
  }
}

function persistMenusToStorage(list: MenuItem[]): void {
  const MAX_LOCAL_CACHE_CHARS = 900_000;
  const stripInlineImages = (items: MenuItem[]): MenuItem[] =>
    items.map((m) =>
      m.image_url?.startsWith('data:') ? { ...m, image_url: undefined } : m
    );

  try {
    let payload = JSON.stringify(list);
    // Inline base64 photos bloat localStorage and cause quota failures that make
    // the POS show stale data after reload. Cloud URLs are short, so only legacy
    // data: URLs need to be dropped from the local cache.
    if (payload.length > MAX_LOCAL_CACHE_CHARS) {
      payload = JSON.stringify(stripInlineImages(list));
    }
    window.localStorage.setItem(MENUS_STORAGE_KEY, payload);
  } catch {
    try {
      window.localStorage.setItem(MENUS_STORAGE_KEY, JSON.stringify(stripInlineImages(list)));
    } catch {
      // Ignore storage quota errors
    }
  }
}

function loadPurchaseMetaMap(): StoredPurchaseMeta {
  try {
    const raw = window.localStorage.getItem(PURCHASE_META_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as StoredPurchaseMeta;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function savePurchaseMetaEntry(
  record: PurchaseRecord,
  options?: { fallbackOnly?: boolean }
) {
  try {
    const current = loadPurchaseMetaMap();
    const entry: StoredPurchaseMetaEntry = {
      purchase_channel: record.purchase_channel,
      marketplace_name: record.marketplace_name,
      subtotal_before_discount: record.subtotal_before_discount,
      total_item_discount: record.total_item_discount,
      marketplace_voucher_discount: record.marketplace_voucher_discount,
      shipping_cost: record.shipping_cost,
      service_fee: record.service_fee,
      total_cost: record.total_cost,
      items: record.items,
      payee_type: record.payee_type,
      payment_source: record.payment_source,
      payment_term: record.payment_term,
      payment_status: record.payment_status,
      due_date: record.due_date,
      paid_at: record.paid_at,
      paid_by_name: record.paid_by_name,
      settlement_payment_method: record.settlement_payment_method,
      settlement_notes: record.settlement_notes,
      fallback_only: options?.fallbackOnly,
    };
    if (record.id) {
      current[record.id] = entry;
    }
    if (record.invoice_number) {
      current[record.invoice_number] = entry;
    }
    window.localStorage.setItem(PURCHASE_META_STORAGE_KEY, JSON.stringify(current));
  } catch {
    // Ignore storage quota errors
  }
}

function applyPurchaseMeta(list: PurchaseRecord[]): PurchaseRecord[] {
  const meta = loadPurchaseMetaMap();
  return list.map((p) => {
    const entry = meta[p.id] ?? meta[p.invoice_number];
    return mergePurchaseWithLocalMeta(p, entry);
  });
}

function loadInitialEmployeeAllowances(): EmployeeAllowanceLog[] {
  try {
    const raw = window.localStorage.getItem(EMPLOYEE_ALLOWANCES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as EmployeeAllowanceLog[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function loadInitialEmployeeAllowanceQuotas(): Record<string, EmployeeAllowanceQuota> {
  try {
    const raw = window.localStorage.getItem(EMPLOYEE_ALLOWANCE_QUOTAS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, EmployeeAllowanceQuota>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function loadInitialEmployeeShiftSchedules(): EmployeeShiftSchedule[] {
  try {
    const raw = window.localStorage.getItem(EMPLOYEE_SHIFT_SCHEDULES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as EmployeeShiftSchedule[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function loadInitialShiftCalibrations(): ShiftCalibrationRecord[] {
  try {
    const raw = window.localStorage.getItem(SHIFT_CALIBRATIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ShiftCalibrationRecord[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function loadInitialFinanceIncomes(): FinanceIncomeRecord[] {
  try {
    const raw = window.localStorage.getItem(FINANCE_INCOMES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as FinanceIncomeRecord[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function loadInitialFinanceActivityLogs(): FinanceActivityLogEntry[] {
  try {
    const raw = window.localStorage.getItem(FINANCE_ACTIVITY_LOGS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as FinanceActivityLogEntry[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function loadInitialVendors(): VendorRecord[] {
  try {
    const raw = window.localStorage.getItem(VENDORS_STORAGE_KEY);
    if (!raw) return INITIAL_VENDORS;
    const parsed = JSON.parse(raw) as VendorRecord[];
    return Array.isArray(parsed) ? stripLegacyDummyVendors(parsed) : INITIAL_VENDORS;
  } catch {
    return INITIAL_VENDORS;
  }
}

function loadInitialRestockRequests(): RestockRequestRecord[] {
  try {
    const raw = window.localStorage.getItem(RESTOCK_REQUESTS_STORAGE_KEY);
    if (!raw) return INITIAL_RESTOCK_REQUESTS;
    const parsed = JSON.parse(raw) as RestockRequestRecord[];
    return Array.isArray(parsed)
      ? stripLegacyDummyRestockRequests(parsed)
      : INITIAL_RESTOCK_REQUESTS;
  } catch {
    return INITIAL_RESTOCK_REQUESTS;
  }
}

function loadInitialOpsNotifications(): AppNotification[] {
  try {
    const raw = window.localStorage.getItem(OPS_NOTIFICATIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as AppNotification[];
    return Array.isArray(parsed) ? stripLegacyDummyNotifications(parsed) : [];
  } catch {
    return [];
  }
}

function buildSeedPettyCashTransactions(): PettyCashTransaction[] {
  const now = new Date();
  const ymd = (daysAgo: number, hour: number) => {
    const dt = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo, hour, 15, 0);
    return dt.toISOString();
  };
  const dateTag = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
  return [
    {
      id: 'pc-seed-1',
      reference_number: `PC-${dateTag}-001`,
      entry_type: 'expense',
      category: 'es_batu_air',
      title: 'Beli Es Batu Kristal 4 Bal & Air Galon',
      recipient: 'Agen Es & Galon Sekitar',
      amount: 65000,
      transaction_date: ymd(0, 9),
      recorded_by_id: 'cashier-seed',
      recorded_by_name: 'Kasir Shift Pagi',
      recorded_by_role: 'cashier',
      receipt_note: 'Nota #ES-104',
      notes: 'Kebutuhan operasional bar pagi',
    },
    {
      id: 'pc-seed-2',
      reference_number: `PC-${dateTag}-002`,
      entry_type: 'expense',
      category: 'kebersihan_operasional',
      title: 'Tisu Meja, Plastik Sampah & Sabun Cuci',
      recipient: 'Minimarket Terdekat',
      amount: 42000,
      transaction_date: ymd(0, 11),
      recorded_by_id: 'cashier-seed',
      recorded_by_name: 'Kasir Shift Pagi',
      recorded_by_role: 'cashier',
      receipt_note: 'Struk Minimarket',
      notes: 'Stok kebersihan area kasir & bar',
    },
    {
      id: 'pc-seed-3',
      reference_number: `PC-${dateTag}-003`,
      entry_type: 'expense',
      category: 'transport_parkir_kurir',
      title: 'Ongkir Kurir Instan & Parkir Belanja',
      recipient: 'Kurir Instan',
      amount: 28000,
      transaction_date: ymd(0, 13),
      recorded_by_id: 'cashier-seed',
      recorded_by_name: 'Kasir Shift Pagi',
      recorded_by_role: 'cashier',
      notes: 'Pengambilan bahan darurat',
    },
  ];
}

function buildSeedPettyCashBudgets(): PettyCashWeeklyBudget[] {
  const bounds = getWeekBounds(new Date());
  return [
    {
      week_start: bounds.weekStart,
      week_end: bounds.weekEnd,
      allocated_amount: DEFAULT_WEEKLY_PETTY_CASH_BUDGET,
      opening_balance: 0,
      set_by_id: 'cashier-seed',
      set_by_name: 'Kasir Shift Pagi',
      set_by_role: 'cashier',
      notes: 'Alokasi dana kas kecil mingguan operasional kedai',
      updated_at: new Date().toISOString(),
    },
  ];
}

function loadInitialPettyCashTransactions(): PettyCashTransaction[] {
  try {
    const raw = window.localStorage.getItem(PETTY_CASH_TX_STORAGE_KEY);
    if (raw === null) return buildSeedPettyCashTransactions();
    const parsed = JSON.parse(raw) as PettyCashTransaction[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return buildSeedPettyCashTransactions();
  }
}

function loadInitialPettyCashBudgets(): PettyCashWeeklyBudget[] {
  try {
    const raw = window.localStorage.getItem(PETTY_CASH_BUDGETS_STORAGE_KEY);
    if (raw === null) return buildSeedPettyCashBudgets();
    const parsed = JSON.parse(raw) as PettyCashWeeklyBudget[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return buildSeedPettyCashBudgets();
  }
}

function loadInitialCashierShifts(): CashierShiftRecord[] {
  try {
    const raw = window.localStorage.getItem(CASHIER_SHIFTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as CashierShiftRecord[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function formatShortTimeLabel(date: Date = new Date()): string {
  return new Intl.DateTimeFormat('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
    .format(date)
    .replace(/\./g, ':');
}

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const [categories, setCategories] = useState<Category[]>(INITIAL_CATEGORIES);
  const [menus, setMenus] = useState<MenuItem[]>(loadInitialMenus);
  const inFlightMenuWritesRef = useRef<number>(0);
  const lastMenuWriteCompletedAtRef = useRef<number>(0);
  const [inventory, setInventory] = useState<InventoryItem[]>(INITIAL_INVENTORY);
  const [inventoryCostAccessBlocked, setInventoryCostAccessBlocked] = useState<boolean>(false);
  const [inventoryPrepComponents, setInventoryPrepComponents] = useState<InventoryPrepComponent[]>(
    []
  );
  const [orders, setOrders] = useState<OrderRecord[]>(INITIAL_ORDERS);
  const [cashierShifts, setCashierShifts] = useState<CashierShiftRecord[]>(loadInitialCashierShifts);
  const [shiftModalMode, setShiftModalMode] = useState<'start' | 'end' | 'history' | null>(null);
  const [customers, setCustomers] = useState<Customer[]>(INITIAL_CUSTOMERS);
  const [membershipProgram, setMembershipProgram] = useState<MembershipProgramConfig>(
    loadInitialMembershipProgram
  );
  const [redemptionLogs, setRedemptionLogs] = useState<MemberRedemptionLog[]>([]);
  const [storeVideos, setStoreVideos] = useState<StoreVideoItem[]>(loadInitialStoreVideos);
  const [vouchers, setVouchers] = useState<VoucherRecord[]>(loadInitialVouchers);
  const [vendors, setVendors] = useState<VendorRecord[]>(loadInitialVendors);
  const [restockRequests, setRestockRequests] = useState<RestockRequestRecord[]>(
    loadInitialRestockRequests
  );
  const [prefilledPurchaseVendorId, setPrefilledPurchaseVendorId] = useState<string | null>(null);
  const [customNotifications, setCustomNotifications] = useState<AppNotification[]>(
    loadInitialOpsNotifications
  );
  const [readAutoNotifIds, setReadAutoNotifIds] = useState<Set<string>>(() => {
    try {
      const raw = window.localStorage.getItem(READ_AUTO_NOTIFS_STORAGE_KEY);
      if (!raw) return new Set();
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? new Set(parsed.map((id) => String(id))) : new Set();
    } catch {
      return new Set();
    }
  });
  const [dismissedAutoNotifIds, setDismissedAutoNotifIds] = useState<Set<string>>(() => {
    try {
      const raw = window.localStorage.getItem(DISMISSED_AUTO_NOTIFS_STORAGE_KEY);
      if (!raw) return new Set();
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? new Set(parsed.map((id) => String(id))) : new Set();
    } catch {
      return new Set();
    }
  });
  const [purchases, setPurchases] = useState<PurchaseRecord[]>(() =>
    applyPurchaseMeta(INITIAL_PURCHASES)
  );
  const [financeIncomes, setFinanceIncomes] = useState<FinanceIncomeRecord[]>(
    loadInitialFinanceIncomes
  );
  const [financeActivityLogs, setFinanceActivityLogs] = useState<FinanceActivityLogEntry[]>(
    loadInitialFinanceActivityLogs
  );
  const [pettyCashTransactions, setPettyCashTransactions] = useState<PettyCashTransaction[]>(
    loadInitialPettyCashTransactions
  );
  const [pettyCashWeeklyBudgets, setPettyCashWeeklyBudgets] = useState<PettyCashWeeklyBudget[]>(
    loadInitialPettyCashBudgets
  );
  const [opnameSchedules, setOpnameSchedules] =
    useState<StockOpnameSchedule[]>(INITIAL_OPNAME_SCHEDULES);
  const [opnameLogs, setOpnameLogs] = useState<StockOpnameLog[]>(INITIAL_OPNAME_LOGS);
  const [whatsappLogs, setWhatsappLogs] = useState<WhatsAppLogEntry[]>([]);
  const [usernameLoginLogs, setUsernameLoginLogs] = useState<UsernameLoginAuditLog[]>(
    loadInitialUsernameLoginLogs
  );
  const [employees, setEmployees] = useState<UserProfile[]>(loadInitialEmployees);
  const [employeeAllowances, setEmployeeAllowances] = useState<EmployeeAllowanceLog[]>(
    loadInitialEmployeeAllowances
  );
  const [employeeAllowanceQuotas, setEmployeeAllowanceQuotas] = useState<
    Record<string, EmployeeAllowanceQuota>
  >(loadInitialEmployeeAllowanceQuotas);
  const [employeeShiftSchedules, setEmployeeShiftSchedules] = useState<EmployeeShiftSchedule[]>(
    loadInitialEmployeeShiftSchedules
  );
  const [shiftCalibrations, setShiftCalibrations] = useState<ShiftCalibrationRecord[]>(
    loadInitialShiftCalibrations
  );
  const [employeesSyncStatus, setEmployeesSyncStatus] = useState<
    'idle' | 'synced' | 'local_only' | 'error'
  >('idle');
  const [employeesSyncError, setEmployeesSyncError] = useState<string | null>(null);
  const [settings, setSettings] = useState<StoreSettings>(loadInitialSettings);
  const [watcherNow, setWatcherNow] = useState<Date>(() => new Date());
  const [pendingOfflineOrdersCount, setPendingOfflineOrdersCount] = useState<number>(0);
  const [isSyncingOfflineQueue, setIsSyncingOfflineQueue] = useState<boolean>(false);

  const persistVouchers = useCallback((next: VoucherRecord[]) => {
    try {
      window.localStorage.setItem(VOUCHERS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }, []);

  const persistVendors = useCallback((next: VendorRecord[]) => {
    try {
      window.localStorage.setItem(VENDORS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }, []);

  const persistRestockRequests = useCallback((next: RestockRequestRecord[]) => {
    try {
      window.localStorage.setItem(RESTOCK_REQUESTS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }, []);

  const persistOpsNotifications = useCallback((next: AppNotification[]) => {
    try {
      window.localStorage.setItem(OPS_NOTIFICATIONS_STORAGE_KEY, JSON.stringify(next.slice(0, 60)));
    } catch {
      // Ignore storage quota errors
    }
  }, []);

  const persistDismissedAutoNotifs = useCallback((next: Set<string>) => {
    try {
      window.localStorage.setItem(
        DISMISSED_AUTO_NOTIFS_STORAGE_KEY,
        JSON.stringify(Array.from(next))
      );
    } catch {
      // Ignore storage quota errors
    }
  }, []);

  const persistReadAutoNotifs = useCallback((next: Set<string>) => {
    try {
      window.localStorage.setItem(
        READ_AUTO_NOTIFS_STORAGE_KEY,
        JSON.stringify(Array.from(next))
      );
    } catch {
      // Ignore storage quota errors
    }
  }, []);

  const persistCashierShifts = useCallback((next: CashierShiftRecord[]) => {
    try {
      window.localStorage.setItem(CASHIER_SHIFTS_STORAGE_KEY, JSON.stringify(next.slice(0, 120)));
    } catch {
      // Ignore storage quota errors
    }
  }, []);

  const persistPettyCashTransactions = useCallback((next: PettyCashTransaction[]) => {
    try {
      window.localStorage.setItem(PETTY_CASH_TX_STORAGE_KEY, JSON.stringify(next.slice(0, 500)));
    } catch {
      // Ignore storage quota errors
    }
  }, []);

  const persistPettyCashBudgets = useCallback((next: PettyCashWeeklyBudget[]) => {
    try {
      window.localStorage.setItem(PETTY_CASH_BUDGETS_STORAGE_KEY, JSON.stringify(next.slice(0, 104)));
    } catch {
      // Ignore storage quota errors
    }
  }, []);

  const activeCashierShift = useMemo(
    () => cashierShifts.find((s) => s.status === 'open') ?? null,
    [cashierShifts]
  );

  const locallyDispatchedNotifIdsRef = useRef<Set<string>>(new Set());
  const deletedNotifIdsRef = useRef<Set<string>>(new Set());
  const deletedRestockIdsRef = useRef<Set<string>>(new Set());

  const isLocallyDispatchedNotification = useCallback((notificationId: string): boolean => {
    return locallyDispatchedNotifIdsRef.current.has(notificationId);
  }, []);

  const pushOperationalNotification = useCallback(
    (notif: Omit<AppNotification, 'id' | 'timestamp' | 'createdAt' | 'unread'>): AppNotification => {
      const now = new Date();
      const created: AppNotification = {
        ...notif,
        id: `ops-notif-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: `Hari ini, ${formatShortTimeLabel(now)}`,
        createdAt: now.toISOString(),
        unread: true,
      };
      locallyDispatchedNotifIdsRef.current.add(created.id);
      setCustomNotifications((prev) => {
        const next = [created, ...prev].slice(0, 60);
        persistOpsNotifications(next);
        return next;
      });
      broadcastOperationalEvent(created);
      void dispatchBackgroundWebPush({
        title: `BrewFlow POS · ${created.title}`,
        body: created.message,
        tag: created.id,
        targetPage: created.targetPage,
        notificationId: created.id,
        targetRoles: created.targetRoles ?? ['owner', 'manager'],
        requireInteraction:
          created.type === 'restock_request' || created.type === 'owner_message',
      });
      void insertOperationalNotificationToSupabase(created).then((sync) => {
        if (sync.synced && sync.id) {
          locallyDispatchedNotifIdsRef.current.add(sync.id);
          if (deletedNotifIdsRef.current.has(created.id)) {
            deletedNotifIdsRef.current.add(sync.id);
            void deleteOperationalNotificationFromSupabase(sync.id);
            return;
          }
          setCustomNotifications((prev) => {
            const next = prev.map((n) => (n.id === created.id ? { ...n, id: sync.id! } : n));
            persistOpsNotifications(next);
            return next;
          });
        }
      });
      return created;
    },
    [persistOpsNotifications]
  );

  // Sync operational notifications & restock requests across tabs AND across devices (Kasir <-> Owner)
  useEffect(() => {
    const unsubscribe = subscribeOperationalBroadcast((incoming) => {
      if (deletedNotifIdsRef.current.has(incoming.id)) return;
      setCustomNotifications((prev) => {
        const { merged } = mergeIncomingOperationalNotifications(prev, [incoming], 60);
        return merged;
      });
    });

    const handleStorage = (event: StorageEvent) => {
      if (event.key === OPS_NOTIFICATIONS_STORAGE_KEY && event.newValue) {
        try {
          const parsed = JSON.parse(event.newValue) as AppNotification[];
          if (Array.isArray(parsed)) setCustomNotifications(parsed);
        } catch {
          // Ignore malformed storage payload
        }
      }
      if (event.key === DISMISSED_AUTO_NOTIFS_STORAGE_KEY && event.newValue) {
        try {
          const parsed = JSON.parse(event.newValue);
          if (Array.isArray(parsed)) {
            setDismissedAutoNotifIds(new Set(parsed.map((id) => String(id))));
          }
        } catch {
          // Ignore malformed storage payload
        }
      }
      if (event.key === READ_AUTO_NOTIFS_STORAGE_KEY && event.newValue) {
        try {
          const parsed = JSON.parse(event.newValue);
          if (Array.isArray(parsed)) {
            setReadAutoNotifIds(new Set(parsed.map((id) => String(id))));
          }
        } catch {
          // Ignore malformed storage payload
        }
      }
      if (event.key === RESTOCK_REQUESTS_STORAGE_KEY && event.newValue) {
        try {
          const parsed = JSON.parse(event.newValue) as RestockRequestRecord[];
          if (Array.isArray(parsed)) setRestockRequests(parsed);
        } catch {
          // Ignore malformed storage payload
        }
      }
      if (event.key === VENDORS_STORAGE_KEY && event.newValue) {
        try {
          const parsed = JSON.parse(event.newValue) as VendorRecord[];
          if (Array.isArray(parsed)) setVendors(parsed);
        } catch {
          // Ignore malformed storage payload
        }
      }
      if (event.key === MENUS_STORAGE_KEY && event.newValue) {
        try {
          const parsed = JSON.parse(event.newValue) as MenuItem[];
          if (Array.isArray(parsed)) setMenus(applyBundleMetaToMenus(parsed));
        } catch {
          // Ignore malformed storage payload
        }
      }
    };

    window.addEventListener('storage', handleStorage);

    // Cross-device real-time sync via Supabase Realtime + 30s polling fallback
    let realtimeChannel: ReturnType<NonNullable<typeof supabase>['channel']> | null = null;
    let pollTimer: number | null = null;
    let cancelled = false;
    let pollInFlight = false;
    let pollFailureCount = 0;
    let pollBackoffUntil = 0;
    const POLL_INTERVAL_MS = 30_000;
    const POLL_MAX_BACKOFF_MS = 5 * 60_000;

    const runCrossDevicePoll = async () => {
      if (cancelled || !supabase || pollInFlight) return;
      if (Date.now() < pollBackoffUntil) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      pollInFlight = true;
      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();
        const hasSession = Boolean(session || getAppSessionToken());

        const pollStartedAt = Date.now();
        // Without a session only the public catalog is readable. Keep prices &
        // photos flowing instead of aborting the whole poll (which left stale
        // menu prices on cashier devices indefinitely).
        const latest = hasSession
          ? await fetchLatestOperationalSyncFromSupabase()
          : await fetchMenuCatalogFromSupabase();
        if (cancelled || !latest) return;

        if (latest.categories && latest.categories.length > 0) {
          setCategories(ensureAllCategoryTab(latest.categories));
        }
        if (
          latest.menus &&
          inFlightMenuWritesRef.current === 0 &&
          lastMenuWriteCompletedAtRef.current <= pollStartedAt
        ) {
          const nextMenus = applyBundleMetaToMenus(latest.menus);
          if (latest.recipesHydrated === false) {
            setMenus((prev) => {
              const prevRecipesByMenuId = new Map(prev.map((m) => [m.id, m.recipes]));
              const mergedMenus = nextMenus.map((m) => ({
                ...m,
                recipes: prevRecipesByMenuId.get(m.id) ?? m.recipes,
              }));
              persistMenusToStorage(mergedMenus);
              return mergedMenus;
            });
          } else {
            persistMenusToStorage(nextMenus);
            setMenus(nextMenus);
          }
        }
        if (latest.notifications !== undefined) {
          setCustomNotifications((prev) => {
            const { merged } = reconcileRemoteOperationalNotifications(
              prev,
              latest.notifications!,
              {
                deletedIds: deletedNotifIdsRef.current,
                limit: 60,
                remoteFetchLimit: 60,
              }
            );
            persistOpsNotifications(merged);
            return merged;
          });
        }
        if (latest.restockRequests !== undefined) {
          setRestockRequests((prev) => {
            const merged = reconcileRemoteRestockRequests(prev, latest.restockRequests!, {
              deletedIds: deletedRestockIdsRef.current,
              limit: 100,
              remoteFetchLimit: 60,
            });
            persistRestockRequests(merged);
            return merged;
          });
        }
        if (latest.cashierShifts) {
          setCashierShifts((prev) => {
            const merged = mergeIncomingCashierShifts(prev, latest.cashierShifts!, 120);
            persistCashierShifts(merged);
            return merged;
          });
        }
        if (latest.pettyCashTransactions) {
          setPettyCashTransactions((prev) => {
            const merged = mergeIncomingPettyCashTransactions(
              prev,
              latest.pettyCashTransactions!,
              500
            );
            persistPettyCashTransactions(merged);
            return merged;
          });
        }
        if (latest.pettyCashWeeklyBudgets) {
          setPettyCashWeeklyBudgets((prev) => {
            const merged = mergeIncomingPettyCashWeeklyBudgets(
              prev,
              latest.pettyCashWeeklyBudgets!
            );
            persistPettyCashBudgets(merged);
            return merged;
          });
        }
        if (latest.financeIncomes !== undefined) {
          setFinanceIncomes((prev) => {
            const remote = latest.financeIncomes!;
            const remoteRefs = new Set(
              remote.map((inc) => inc.reference_number.trim().toUpperCase())
            );
            // Simpan hanya catatan lama yang belum pernah masuk database (id lokal).
            // Catatan ber-uuid yang tidak ada di remote berarti sudah dihapus di perangkat lain.
            const localOnly = prev.filter(
              (inc) => !isUuid(inc.id) && !remoteRefs.has(inc.reference_number.trim().toUpperCase())
            );
            const merged = [...remote, ...localOnly]
              .sort((a, b) => new Date(b.income_date).getTime() - new Date(a.income_date).getTime())
              .slice(0, 500);
            persistFinanceIncomes(merged);
            return merged;
          });
        }
        pollFailureCount = 0;
        pollBackoffUntil = 0;
      } catch {
        // Back off instead of retrying every 30s while Supabase is overloaded.
        pollFailureCount = Math.min(pollFailureCount + 1, 5);
        pollBackoffUntil =
          Date.now() + Math.min(POLL_INTERVAL_MS * 2 ** pollFailureCount, POLL_MAX_BACKOFF_MS);
      } finally {
        pollInFlight = false;
      }
    };
    
    if (supabase) {
      try {
        realtimeChannel = supabase
          .channel('brewflow_ops_cross_device_v1')
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'operational_notifications' },
            (payload) => {
              if (payload.eventType === 'DELETE') {
                const oldRow = payload.old as Record<string, unknown> | null;
                const deletedId = oldRow?.id ? String(oldRow.id) : null;
                if (!deletedId) return;
                deletedNotifIdsRef.current.add(deletedId);
                setCustomNotifications((prev) => {
                  const next = prev.filter((n) => n.id !== deletedId);
                  persistOpsNotifications(next);
                  return next;
                });
                return;
              }
              const row = payload.new as Record<string, unknown> | null;
              if (!row || !row.id) return;
              const mapped = mapOperationalNotificationRow(row);
              if (deletedNotifIdsRef.current.has(mapped.id)) return;
              setCustomNotifications((prev) => {
                const { merged } = mergeIncomingOperationalNotifications(prev, [mapped], 60);
                persistOpsNotifications(merged);
                return merged;
              });
            }
          )
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'restock_requests' },
            (payload) => {
              if (payload.eventType === 'DELETE') {
                const oldRow = payload.old as Record<string, unknown> | null;
                const deletedId = oldRow?.id ? String(oldRow.id) : null;
                if (!deletedId) return;
                deletedRestockIdsRef.current.add(deletedId);
                setRestockRequests((prev) => {
                  const next = prev.filter((r) => r.id !== deletedId);
                  persistRestockRequests(next);
                  return next;
                });
                return;
              }
              const row = payload.new as Record<string, unknown> | null;
              if (!row || !row.id) return;
              const mapped = mapRestockRequestRow(row);
              if (deletedRestockIdsRef.current.has(mapped.id)) return;
              setRestockRequests((prev) => {
                const merged = mergeIncomingRestockRequests(prev, [mapped], 100);
                persistRestockRequests(merged);
                return merged;
              });
            }
          )
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'cashier_shifts' },
            (payload) => {
              const row = payload.new as Record<string, unknown> | null;
              if (!row || !row.id) return;
              const mapped = mapCashierShiftRow(row);
              setCashierShifts((prev) => {
                const merged = mergeIncomingCashierShifts(prev, [mapped], 120);
                persistCashierShifts(merged);
                return merged;
              });
            }
          )
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'petty_cash_transactions' },
            (payload) => {
              if (payload.eventType === 'DELETE') {
                const oldRow = payload.old as Record<string, unknown> | null;
                const deletedId = oldRow?.id ? String(oldRow.id) : null;
                if (!deletedId) return;
                setPettyCashTransactions((prev) => {
                  const next = prev.filter((tx) => tx.id !== deletedId);
                  persistPettyCashTransactions(next);
                  return next;
                });
                return;
              }
              const row = payload.new as Record<string, unknown> | null;
              if (!row || !row.id) return;
              const mapped = mapPettyCashTransactionRow(row);
              setPettyCashTransactions((prev) => {
                const merged = mergeIncomingPettyCashTransactions(prev, [mapped], 500);
                persistPettyCashTransactions(merged);
                return merged;
              });
            }
          )
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'petty_cash_weekly_budgets' },
            (payload) => {
              const row = payload.new as Record<string, unknown> | null;
              if (!row || !row.week_start) return;
              const mapped = mapPettyCashWeeklyBudgetRow(row);
              setPettyCashWeeklyBudgets((prev) => {
                const merged = mergeIncomingPettyCashWeeklyBudgets(prev, [mapped]);
                persistPettyCashBudgets(merged);
                return merged;
              });
            }
          )
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'menus' },
            (payload) => {
              const row = (
                payload.eventType === 'DELETE' ? payload.old : payload.new
              ) as Record<string, unknown> | null;
              if (!row || !row.id) return;
              setMenus((prev) => {
                const next = applyBundleMetaToMenus(
                  mergeRealtimeMenuRowIntoMenus(prev, row, payload.eventType)
                );
                // Keep the local cache in sync so a hard reload shows the latest
                // price/photo until the next hydration completes.
                persistMenusToStorage(next);
                return next;
              });
            }
          )
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'menu_recipes' },
            () => {
              void runCrossDevicePoll();
            }
          )
          .subscribe();
      } catch {
        // Realtime WebSocket optional; polling fallback still delivers cross-device updates
      }

      pollTimer = window.setInterval(() => {
        void runCrossDevicePoll();
      }, POLL_INTERVAL_MS);

      // Pull the latest catalog immediately on mount instead of waiting 30s.
      void runCrossDevicePoll();
    }

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        void runCrossDevicePoll();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    window.addEventListener('focus', handleVisibilityOrFocus);

    return () => {
      cancelled = true;
      unsubscribe();
      window.removeEventListener('storage', handleStorage);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      if (pollTimer !== null) window.clearInterval(pollTimer);
      if (realtimeChannel && supabase) {
        void supabase.removeChannel(realtimeChannel);
      }
    };
  }, [
    persistOpsNotifications,
    persistRestockRequests,
    persistCashierShifts,
    persistPettyCashTransactions,
    persistPettyCashBudgets,
  ]);

  const addVendor = useCallback(
    (input: Omit<VendorRecord, 'id' | 'created_at'>): VendorRecord => {
      const created: VendorRecord = {
        ...input,
        id: `vnd-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        name: input.name.trim(),
        contact_person: input.contact_person.trim(),
        phone: input.phone.trim(),
        email: input.email?.trim() || undefined,
        address: input.address?.trim() || undefined,
        payment_terms: input.payment_terms?.trim() || undefined,
        notes: input.notes?.trim() || undefined,
        supplied_items: input.supplied_items.map((s) => s.trim()).filter(Boolean),
        created_at: new Date().toISOString(),
      };
      setVendors((prev) => {
        const next = [created, ...prev];
        persistVendors(next);
        return next;
      });
      void upsertVendorToSupabase(created).then((sync) => {
        if (sync.synced && sync.id) {
          setVendors((prev) => {
            const next = prev.map((v) => (v.id === created.id ? { ...v, id: sync.id! } : v));
            persistVendors(next);
            return next;
          });
        }
      });
      return created;
    },
    [persistVendors]
  );

  const updateVendor = useCallback(
    (vendorId: string, patch: Partial<Omit<VendorRecord, 'id' | 'created_at'>>) => {
      const existing = vendors.find((v) => v.id === vendorId);
      if (!existing) return;
      const updatedTarget: VendorRecord = {
        ...existing,
        ...patch,
        name: patch.name !== undefined ? patch.name.trim() : existing.name,
        contact_person:
          patch.contact_person !== undefined
            ? patch.contact_person.trim()
            : existing.contact_person,
        phone: patch.phone !== undefined ? patch.phone.trim() : existing.phone,
        supplied_items:
          patch.supplied_items !== undefined
            ? patch.supplied_items.map((s) => s.trim()).filter(Boolean)
            : existing.supplied_items,
      };
      setVendors((prev) => {
        const next = prev.map((v) => (v.id === vendorId ? updatedTarget : v));
        persistVendors(next);
        return next;
      });
      void upsertVendorToSupabase(updatedTarget);
    },
    [vendors, persistVendors]
  );

  const deleteVendor = useCallback(
    (vendorId: string) => {
      setVendors((prev) => {
        const next = prev.filter((v) => v.id !== vendorId);
        persistVendors(next);
        return next;
      });
      void deleteVendorFromSupabase(vendorId);
    },
    [persistVendors]
  );

  const submitRestockRequest = useCallback(
    (input: {
      inventory_item_id: string;
      requested_quantity: number;
      urgency: 'normal' | 'urgent';
      notes?: string;
      requested_by_id: string;
      requested_by_name: string;
      requested_by_role: UserRole;
    }): RestockRequestRecord | null => {
      const inv = inventory.find((item) => item.id === input.inventory_item_id);
      if (!inv) return null;
      const nowIso = new Date().toISOString();
      const created: RestockRequestRecord = {
        id: `req-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        inventory_item_id: inv.id,
        item_name: inv.name,
        unit: inv.unit,
        current_stock: inv.current_stock,
        requested_quantity: Math.max(1, input.requested_quantity),
        urgency: input.urgency,
        notes: input.notes?.trim() || undefined,
        requested_by_id: input.requested_by_id,
        requested_by_name: input.requested_by_name,
        requested_by_role: input.requested_by_role,
        status: 'pending',
        created_at: nowIso,
        updated_at: nowIso,
      };
      setRestockRequests((prev) => {
        const next = [created, ...prev].slice(0, 50);
        persistRestockRequests(next);
        return next;
      });
      void insertRestockRequestToSupabase(created).then((sync) => {
        if (sync.synced && sync.id) {
          if (deletedRestockIdsRef.current.has(created.id)) {
            deletedRestockIdsRef.current.add(sync.id);
            void deleteRestockRequestFromSupabase(sync.id);
            return;
          }
          setRestockRequests((prev) => {
            const next = prev.map((r) => (r.id === created.id ? { ...r, id: sync.id! } : r));
            persistRestockRequests(next);
            return next;
          });
        }
      });

      const urgencyTag = input.urgency === 'urgent' ? 'Mendesak' : 'Normal';
      pushOperationalNotification({
        type: 'restock_request',
        title: `Permintaan Restock (${urgencyTag})`,
        message: `${input.requested_by_name} mengajukan pembelian ${inv.name} sejumlah ${created.requested_quantity} ${inv.unit} (sisa stok ${inv.current_stock} ${inv.unit})${created.notes ? ` · "${created.notes}"` : ''}.`,
        targetPage: 'purchasing',
        targetRoles: ['owner', 'manager'],
        senderName: input.requested_by_name,
        senderRole: input.requested_by_role,
        restockRequestId: created.id,
      });

      if (settings.whatsappAutoRestockRequest) {
        const liveSync = Boolean(isSupabaseConfigured && supabase);
        const waTargets = [settings.whatsappOwnerPhone, settings.whatsappManagerPhone].filter(
          (phone) => Boolean(phone && phone.trim())
        );
        if (waTargets.length > 0 || liveSync) {
          void dispatchWhatsAppNotification({
            eventType: 'restock_request',
            targets: waTargets,
            shopName: settings.shopName,
            data: buildRestockRequestPayload(created),
            enableSupabaseSync: liveSync,
          }).then((log) => {
            setWhatsappLogs((prev) => [log, ...prev].slice(0, 50));
            void insertWhatsAppLogToSupabase(log);
          });
        }
      }

      return created;
    },
    [
      inventory,
      persistRestockRequests,
      pushOperationalNotification,
      settings.shopName,
      settings.whatsappAutoRestockRequest,
      settings.whatsappManagerPhone,
      settings.whatsappOwnerPhone,
    ]
  );

  const updateRestockRequestStatus = useCallback(
    (
      requestId: string,
      status: RestockRequestStatus,
      handledByName: string,
      handledByRole: UserRole = 'owner'
    ) => {
      const target = restockRequests.find((r) => r.id === requestId);
      setRestockRequests((prev) => {
        const next = prev.map((r) =>
          r.id === requestId
            ? { ...r, status, handled_by_name: handledByName, updated_at: new Date().toISOString() }
            : r
        );
        persistRestockRequests(next);
        return next;
      });
      void updateRestockRequestStatusInSupabase(requestId, status, handledByName);
      if (target) {
        const label =
          status === 'ordered'
            ? 'sedang diproses pemesanan ke vendor'
            : status === 'completed'
              ? 'sudah selesai direstock'
              : 'menunggu diproses';
        pushOperationalNotification({
          type: 'purchase',
          title: `Update Restock: ${target.item_name}`,
          message: `Permintaan restock ${target.item_name} (${target.requested_quantity} ${target.unit}) ${label} oleh ${handledByName}.`,
          targetPage: 'pos',
          targetRoles: ['cashier', 'manager', 'owner'],
          senderName: handledByName,
          senderRole: handledByRole,
          restockRequestId: requestId,
        });
      }
    },
    [restockRequests, persistRestockRequests, pushOperationalNotification]
  );

  const deleteRestockRequest = useCallback(
    async (requestId: string): Promise<{ ok: boolean; error?: string }> => {
      const target = restockRequests.find((r) => r.id === requestId);
      deletedRestockIdsRef.current.add(requestId);
      setRestockRequests((prev) => {
        const next = prev.filter((r) => r.id !== requestId);
        persistRestockRequests(next);
        return next;
      });
      const sync = await deleteRestockRequestFromSupabase(requestId);
      if (!sync.synced) {
        deletedRestockIdsRef.current.delete(requestId);
        if (target) {
          setRestockRequests((prev) => {
            if (prev.some((r) => r.id === target.id)) return prev;
            const next = [target, ...prev].sort(
              (a, b) => (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0)
            );
            persistRestockRequests(next);
            return next;
          });
        }
        return {
          ok: false,
          error: sync.error || 'Gagal menghapus permintaan restock dari database.',
        };
      }
      return { ok: true };
    },
    [restockRequests, persistRestockRequests]
  );

  const deleteAllRestockRequests = useCallback(
    async (
      requestIds?: string[]
    ): Promise<{ ok: boolean; error?: string; deletedCount: number }> => {
      const idSet = requestIds ? new Set(requestIds) : null;
      const targets = idSet
        ? restockRequests.filter((r) => idSet.has(r.id))
        : [...restockRequests];
      if (targets.length === 0) {
        return { ok: true, deletedCount: 0 };
      }
      const targetIds = targets.map((r) => r.id);
      for (const id of targetIds) {
        deletedRestockIdsRef.current.add(id);
      }
      const targetIdSet = new Set(targetIds);
      setRestockRequests((prev) => {
        const next = prev.filter((r) => !targetIdSet.has(r.id));
        persistRestockRequests(next);
        return next;
      });
      const sync = await deleteRestockRequestsBulkFromSupabase(targetIds);
      if (!sync.synced) {
        for (const id of targetIds) {
          deletedRestockIdsRef.current.delete(id);
        }
        setRestockRequests((prev) => {
          const existingIds = new Set(prev.map((r) => r.id));
          const restored = [...prev, ...targets.filter((t) => !existingIds.has(t.id))].sort(
            (a, b) => (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0)
          );
          persistRestockRequests(restored);
          return restored;
        });
        return {
          ok: false,
          error: sync.error || 'Gagal menghapus daftar permintaan restock dari database.',
          deletedCount: 0,
        };
      }
      return { ok: true, deletedCount: targets.length };
    },
    [restockRequests, persistRestockRequests]
  );

  const sendOperationalMessage = useCallback(
    (input: {
      title: string;
      message: string;
      type?: OperationalNotificationType;
      targetRoles: UserRole[];
      targetPage: PageId;
      senderName: string;
      senderRole: UserRole;
    }): AppNotification => {
      return pushOperationalNotification({
        type: input.type ?? 'owner_message',
        title: input.title.trim() || 'Pesan dari Owner',
        message: input.message.trim(),
        targetPage: input.targetPage,
        targetRoles: input.targetRoles,
        senderName: input.senderName,
        senderRole: input.senderRole,
      });
    },
    [pushOperationalNotification]
  );

  const markNotificationRead = useCallback(
    (notificationId: string) => {
      if (notificationId.startsWith('notif-opname-') || notificationId.startsWith('notif-stock-')) {
        setReadAutoNotifIds((prev) => {
          if (prev.has(notificationId)) return prev;
          const next = new Set(prev);
          next.add(notificationId);
          persistReadAutoNotifs(next);
          return next;
        });
        return;
      }
      setCustomNotifications((prev) => {
        const next = prev.map((n) => (n.id === notificationId ? { ...n, unread: false } : n));
        persistOpsNotifications(next);
        return next;
      });
      void markOperationalNotificationReadInSupabase(notificationId);
    },
    [persistOpsNotifications, persistReadAutoNotifs]
  );

  const markAllNotificationsRead = useCallback(
    (role: UserRole) => {
      setReadAutoNotifIds((prev) => {
        const next = new Set(prev);
        for (const sch of opnameSchedules) next.add(`notif-opname-${sch.id}`);
        for (const inv of inventory) next.add(`notif-stock-${inv.id}`);
        persistReadAutoNotifs(next);
        return next;
      });
      setCustomNotifications((prev) => {
        const next = prev.map((n) =>
          !n.targetRoles || n.targetRoles.includes(role) ? { ...n, unread: false } : n
        );
        persistOpsNotifications(next);
        return next;
      });
    },
    [inventory, opnameSchedules, persistOpsNotifications, persistReadAutoNotifs]
  );

  const deleteNotification = useCallback(
    async (notificationId: string): Promise<{ ok: boolean; error?: string }> => {
      if (notificationId.startsWith('notif-opname-') || notificationId.startsWith('notif-stock-')) {
        setDismissedAutoNotifIds((prev) => {
          const next = new Set(prev);
          next.add(notificationId);
          persistDismissedAutoNotifs(next);
          return next;
        });
        return { ok: true };
      }
      const target = customNotifications.find((n) => n.id === notificationId);
      deletedNotifIdsRef.current.add(notificationId);
      setCustomNotifications((prev) => {
        const next = prev.filter((n) => n.id !== notificationId);
        persistOpsNotifications(next);
        return next;
      });
      const sync = await deleteOperationalNotificationFromSupabase(notificationId);
      if (!sync.synced) {
        deletedNotifIdsRef.current.delete(notificationId);
        if (target) {
          setCustomNotifications((prev) => {
            if (prev.some((n) => n.id === target.id)) return prev;
            const next = [target, ...prev].sort(
              (a, b) => (Date.parse(b.createdAt || '') || 0) - (Date.parse(a.createdAt || '') || 0)
            );
            persistOpsNotifications(next);
            return next;
          });
        }
        return {
          ok: false,
          error: sync.error || 'Gagal menghapus notifikasi dari database.',
        };
      }
      return { ok: true };
    },
    [customNotifications, persistDismissedAutoNotifs, persistOpsNotifications]
  );

  const inventoryStockViews = useMemo(
    () => buildInventoryStockViewMap(inventory, inventoryPrepComponents),
    [inventory, inventoryPrepComponents]
  );

  const lowStockItems = useMemo(
    () => computeLowStockItemsWithPrep(inventory, inventoryPrepComponents),
    [inventory, inventoryPrepComponents]
  );

  // When a previously low/empty ingredient is restocked above threshold, reset its dismissed/read auto-alert
  // so it can legitimately notify once if it runs out again in the future.
  useEffect(() => {
    const restockedIds = inventory
      .filter(
        (item) =>
          !isInventoryLowStockWithPrep(item, getInventoryStockView(item, inventoryStockViews))
      )
      .map((item) => `notif-stock-${item.id}`);
    if (restockedIds.length === 0) return;

    setDismissedAutoNotifIds((prev) => {
      if (!restockedIds.some((id) => prev.has(id))) return prev;
      const next = new Set(prev);
      for (const id of restockedIds) next.delete(id);
      persistDismissedAutoNotifs(next);
      return next;
    });

    setReadAutoNotifIds((prev) => {
      if (!restockedIds.some((id) => prev.has(id))) return prev;
      const next = new Set(prev);
      for (const id of restockedIds) next.delete(id);
      persistReadAutoNotifs(next);
      return next;
    });
  }, [inventory, inventoryStockViews, persistDismissedAutoNotifs, persistReadAutoNotifs]);

  const dueOpnameSchedules = useMemo(
    () => opnameSchedules.filter((sch) => isOpnameScheduleDue(sch, watcherNow)),
    [opnameSchedules, watcherNow]
  );

  const hasDueOpname = dueOpnameSchedules.length > 0;

  const notifications = useMemo<AppNotification[]>(() => {
    const autoItems: AppNotification[] = [];
    for (const schedule of dueOpnameSchedules) {
      const id = `notif-opname-${schedule.id}`;
      if (dismissedAutoNotifIds.has(id)) continue;
      autoItems.push({
        id,
        type: 'opname',
        title: 'Jadwal Stock Opname Jatuh Tempo',
        message: `${schedule.title} dijadwalkan pukul ${schedule.execution_time} WIB dan belum dikerjakan hari ini.`,
        targetPage: 'stock-opname',
        targetRoles: ['owner', 'manager'],
        timestamp: 'Hari ini',
        unread: !readAutoNotifIds.has(id),
      });
    }
    for (const inv of lowStockItems) {
      const id = `notif-stock-${inv.id}`;
      if (dismissedAutoNotifIds.has(id)) continue;
      const stockView = getInventoryStockView(inv, inventoryStockViews);
      const effectiveStock = stockView.effectiveStock;
      const isDepleted = effectiveStock <= 0;
      const derivedNote =
        stockView.derivableStock > 0 && stockView.limitingComponent
          ? ` Masih bisa dibuat +${stockView.derivableStock.toLocaleString('id-ID')} ${inv.unit} dari ${stockView.limitingComponent.name}.`
          : '';
      autoItems.push({
        id,
        type: 'low_stock',
        title: isDepleted ? `Stok Habis: ${inv.name}` : `Stok Menipis: ${inv.name}`,
        message: isDepleted
          ? `${inv.name} HABIS (0 ${inv.unit}).${derivedNote} Menu terkait otomatis dikunci di Kasir sampai direstock.`
          : `${inv.name} tersisa ${stockView.physicalStock.toLocaleString('id-ID')} ${inv.unit} (stok efektif ${effectiveStock.toLocaleString('id-ID')} ${inv.unit}; batas min. ${inv.min_stock_threshold} ${inv.unit}).${derivedNote}`,
        targetPage: 'inventory',
        targetRoles: ['owner', 'manager', 'cashier'],
        timestamp: 'Otomatis',
        unread: !readAutoNotifIds.has(id),
      });
    }
    return [...customNotifications, ...autoItems];
  }, [
    customNotifications,
    dismissedAutoNotifIds,
    dueOpnameSchedules,
    inventoryStockViews,
    lowStockItems,
    readAutoNotifIds,
  ]);

  const deleteAllNotifications = useCallback(
    async (
      role: UserRole,
      notificationIds?: string[]
    ): Promise<{ ok: boolean; error?: string; deletedCount: number }> => {
      const idFilter = notificationIds ? new Set(notificationIds) : null;
      const visibleTargets = notifications.filter((n) => {
        const visibleToRole = !n.targetRoles || n.targetRoles.length === 0 || n.targetRoles.includes(role);
        if (!visibleToRole) return false;
        return idFilter ? idFilter.has(n.id) : true;
      });
      if (visibleTargets.length === 0) {
        return { ok: true, deletedCount: 0 };
      }

      const autoIds = visibleTargets
        .filter((n) => n.id.startsWith('notif-opname-') || n.id.startsWith('notif-stock-'))
        .map((n) => n.id);
      const customTargets = visibleTargets.filter(
        (n) => !n.id.startsWith('notif-opname-') && !n.id.startsWith('notif-stock-')
      );

      if (autoIds.length > 0) {
        setDismissedAutoNotifIds((prev) => {
          const next = new Set(prev);
          for (const id of autoIds) next.add(id);
          persistDismissedAutoNotifs(next);
          return next;
        });
      }

      if (customTargets.length === 0) {
        return { ok: true, deletedCount: autoIds.length };
      }

      const customTargetIds = customTargets.map((n) => n.id);
      for (const id of customTargetIds) {
        deletedNotifIdsRef.current.add(id);
      }
      const customTargetIdSet = new Set(customTargetIds);
      setCustomNotifications((prev) => {
        const next = prev.filter((n) => !customTargetIdSet.has(n.id));
        persistOpsNotifications(next);
        return next;
      });

      const sync = await deleteOperationalNotificationsBulkFromSupabase(customTargetIds);
      if (!sync.synced) {
        for (const id of customTargetIds) {
          deletedNotifIdsRef.current.delete(id);
        }
        setCustomNotifications((prev) => {
          const existingIds = new Set(prev.map((n) => n.id));
          const restored = [
            ...prev,
            ...customTargets.filter((t) => !existingIds.has(t.id)),
          ].sort(
            (a, b) => (Date.parse(b.createdAt || '') || 0) - (Date.parse(a.createdAt || '') || 0)
          );
          persistOpsNotifications(restored);
          return restored;
        });
        return {
          ok: false,
          error: sync.error || 'Gagal menghapus kumpulan notifikasi dari database.',
          deletedCount: autoIds.length,
        };
      }

      return { ok: true, deletedCount: autoIds.length + customTargets.length };
    },
    [notifications, persistDismissedAutoNotifs, persistOpsNotifications]
  );

  const [lastPeriodicRecapAt, setLastPeriodicRecapAt] = useState<string | null>(() => {
    try {
      return window.localStorage.getItem(LAST_PERIODIC_RECAP_STORAGE_KEY);
    } catch {
      return null;
    }
  });

  const sendWhatsAppMessage = useCallback(
    async (input: SendWhatsAppActionInput): Promise<WhatsAppLogEntry> => {
      const log = await dispatchWhatsAppNotification({
        eventType: input.eventType,
        targets: input.targets,
        shopName: settings.shopName,
        data: input.data,
        customMessage: input.customMessage,
        enableSupabaseSync: input.enableSupabaseSync ?? false,
        isManualTest: input.isManualTest ?? false,
      });
      setWhatsappLogs((prev) => [log, ...prev].slice(0, 50));
      void insertWhatsAppLogToSupabase(log);
      return log;
    },
    [settings.shopName]
  );

  const sendPeriodicRecapWhatsApp = useCallback(
    async (options?: {
      enableSupabaseSync?: boolean;
      isManual?: boolean;
    }): Promise<WhatsAppLogEntry | null> => {
      const ownerPhone = settings.whatsappOwnerPhone?.trim();
      if (!ownerPhone) return null;

      const intervalHours = Math.max(
        1,
        Math.round(Number(settings.whatsappPeriodicRecapHours) || DEFAULT_PERIODIC_RECAP_HOURS)
      );
      const snapshot = computePeriodicRecapSnapshot({
        orders,
        purchases,
        pettyCashTransactions,
        financeIncomes,
        now: new Date(),
        intervalHours,
      });

      const log = await sendWhatsAppMessage({
        eventType: 'periodic_recap',
        targets: [ownerPhone],
        data: buildPeriodicRecapPayload(snapshot),
        enableSupabaseSync: options?.enableSupabaseSync ?? Boolean(isSupabaseConfigured && supabase),
        isManualTest: Boolean(options?.isManual),
      });

      const sentAtIso = log.sent_at || new Date().toISOString();
      setLastPeriodicRecapAt(sentAtIso);
      try {
        window.localStorage.setItem(LAST_PERIODIC_RECAP_STORAGE_KEY, sentAtIso);
      } catch {
        // Ignore storage errors
      }
      return log;
    },
    [
      financeIncomes,
      orders,
      pettyCashTransactions,
      purchases,
      sendWhatsAppMessage,
      settings.whatsappOwnerPhone,
      settings.whatsappPeriodicRecapHours,
    ]
  );

  const syncOfflineQueueNow = useCallback(async (): Promise<{
    syncedCount: number;
    remainingCount: number;
  }> => {
    const queue = await getPendingOrders();
    setPendingOfflineOrdersCount(queue.length);
    if (queue.length === 0) {
      return { syncedCount: 0, remainingCount: 0 };
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return { syncedCount: 0, remainingCount: queue.length };
    }

    setIsSyncingOfflineQueue(true);
    let syncedCount = 0;

    try {
      for (const entry of queue) {
        const res = await persistOrderToSupabase({
          order: entry.order,
          cartItems: entry.cartItems ?? [],
          updatedCustomer: entry.updatedCustomer,
          deductions: entry.deductions,
          enableSupabaseSync: true,
        });

        if (res.synced) {
          await removePendingOrder(entry.localId);
          syncedCount += 1;
          setOrders((prev) =>
            prev.map((o) =>
              o.id === entry.order.id
                ? {
                    ...o,
                    id: res.id || o.id,
                    order_number: res.orderNumber || o.order_number,
                    sync_status: 'synced',
                  }
                : o
            )
          );
        } else {
          await markPendingOrderFailed(entry.localId, res.error || 'Sinkronisasi tertunda.');
        }
      }
    } finally {
      const remaining = await getPendingOrders();
      setPendingOfflineOrdersCount(remaining.length);
      setIsSyncingOfflineQueue(false);
    }

    const latest = await getPendingOrders();
    return { syncedCount, remainingCount: latest.length };
  }, []);

  // Load any pending offline transactions from IndexedDB on startup & auto-flush when online
  useEffect(() => {
    let active = true;
    void getPendingOrders().then((pending) => {
      if (!active) return;
      setPendingOfflineOrdersCount(pending.length);
      if (pending.length > 0) {
        setOrders((prev) => {
          const existingIds = new Set(prev.map((o) => o.id));
          const missing = pending
            .map((p) => ({ ...p.order, sync_status: 'pending_sync' as const }))
            .filter((o) => !existingIds.has(o.id));
          return missing.length > 0 ? [...missing, ...prev] : prev;
        });
        if (typeof navigator === 'undefined' || navigator.onLine) {
          void syncOfflineQueueNow();
        }
      }
    });

    const handleOnline = () => {
      void syncOfflineQueueNow();
    };
    window.addEventListener('online', handleOnline);
    return () => {
      active = false;
      window.removeEventListener('online', handleOnline);
    };
  }, [syncOfflineQueueNow]);

  const refreshOpnameWatcher = useCallback(async (enableSupabaseSync = false) => {
    setWatcherNow(new Date());
    if (enableSupabaseSync) {
      const remoteSchedules = await fetchActiveOpnameSchedulesFromSupabase(true);
      if (remoteSchedules && remoteSchedules.length > 0) {
        setOpnameSchedules(remoteSchedules);
      }
    }
  }, []);

  const createOrder = useCallback(
    async (input: CreateOrderInput): Promise<CreateOrderResult> => {
      const now = new Date();
      const voucherEval = input.appliedVoucher
        ? evaluateVoucherOnCart(input.appliedVoucher, input.items, now, menus)
        : null;
      const appliedVoucherValid = Boolean(input.appliedVoucher && voucherEval?.valid);
      const voucherDiscount = appliedVoucherValid ? voucherEval!.discountAmount : 0;

      const baseSummary = calculateCartSummary(input.items, input.customer?.tier ?? null, {
        taxEnabled: settings.taxEnabled,
        taxPercent: settings.taxPercent,
        tierRules: membershipProgram.tiers,
        pointEarningStepRupiah: membershipProgram.limits.point_earning_step_rupiah,
        voucherDiscountAmount: voucherDiscount,
        voucherCode: appliedVoucherValid ? input.appliedVoucher!.code : null,
        voucherStackableWithMember: input.appliedVoucher?.stackable_with_member_discount ?? true,
      });

      const allowanceDiscountOverride =
        typeof input.allowanceDiscountAmount === 'number' && input.allowanceDiscountAmount > 0
          ? Math.min(baseSummary.subtotal, Math.round(input.allowanceDiscountAmount))
          : 0;

      const summary =
        allowanceDiscountOverride > 0
          ? (() => {
              const taxableAmount = Math.max(0, baseSummary.subtotal - allowanceDiscountOverride);
              const taxAmount =
                settings.taxEnabled && taxableAmount > 0
                  ? Math.round(taxableAmount * (Math.max(0, settings.taxPercent) / 100))
                  : 0;
              return {
                ...baseSummary,
                discountAmount: allowanceDiscountOverride,
                taxableAmount,
                taxAmount,
                totalAmount: Math.round(taxableAmount + taxAmount),
                pointsEarned: 0,
              };
            })()
          : baseSummary;

      const orderNumber = generateNextOrderNumber(
        orders.map((o) => o.order_number),
        now
      );
      const voucherNoteSuffix =
        appliedVoucherValid && input.appliedVoucher
          ? `[Voucher ${input.appliedVoucher.code}: -Rp ${summary.voucherDiscountAmount.toLocaleString('id-ID')}]`
          : '';
      const combinedNotes = [input.notes.trim(), voucherNoteSuffix].filter(Boolean).join(' · ');

      const invPriceMap = new Map(inventory.map((inv) => [inv.id, inv.last_purchase_price]));
      const stableOrderId = generateClientOrderId();
      const newOrder: OrderRecord = {
        id: stableOrderId,
        order_number: orderNumber,
        cashier_id: input.cashier.id,
        cashier_name: input.cashier.full_name,
        customer_id: input.customer?.id ?? null,
        customer_name: input.customer?.name ?? input.customerNameOverride ?? null,
        order_type: input.orderType,
        table_number:
          input.orderType === 'dine_in'
            ? input.tableNumber || 'Meja 01'
            : input.orderType === 'takeaway'
              ? 'Takeaway'
              : 'Delivery',
        subtotal: summary.subtotal,
        discount_amount: summary.discountAmount,
        voucher_code: summary.voucherCode,
        voucher_discount_amount: summary.voucherDiscountAmount,
        tax_amount: summary.taxAmount,
        total_amount: summary.totalAmount,
        points_earned: input.status === 'completed' ? summary.pointsEarned : 0,
        payment_method: input.paymentMethod,
        status: input.status,
        sync_status: input.enableSupabaseSync ? 'pending_sync' : 'local',
        notes: combinedNotes,
        items: input.items.map((cartItem, idx) => {
          const unitHpp = Math.round(
            cartItem.menu.recipes.reduce(
              (sum, recipe) =>
                sum + recipe.quantity_needed * (invPriceMap.get(recipe.inventory_item_id) ?? 0),
              0
            )
          );
          return {
            id: `oi-${Date.now()}-${idx}`,
            menu_id: cartItem.menu.id,
            menu_name: cartItem.menu.name,
            quantity: cartItem.quantity,
            unit_price: cartItem.menu.selling_price,
            unit_hpp: unitHpp,
            subtotal: cartItem.menu.selling_price * cartItem.quantity,
            notes: cartItem.note,
          };
        }),
        created_at: now.toISOString(),
      };

      // P0 #2: Reject oversell before committing or syncing completed orders
      if (input.status === 'completed') {
        const shortages = findInsufficientStockItems(input.items, inventory);
        if (shortages.length > 0) {
          const detail = shortages
            .map(
              (s) =>
                `${s.itemName} (tersedia ${s.availableStock} ${s.unit}, butuh ${s.requiredQuantity} ${s.unit})`
            )
            .join(', ');
          return {
            order: newOrder,
            pointsEarned: 0,
            deductions: [],
            syncStatus: {
              mode: input.enableSupabaseSync ? 'supabase' : 'local',
              synced: false,
              error: `INSUFFICIENT_STOCK: Stok bahan baku tidak mencukupi — ${detail}.`,
            },
            whatsappReceiptLog: null,
          };
        }
      }

      // Pre-compute stock & member deltas before committing state so failed online syncs don't corrupt local state
      const stockCalc =
        input.status === 'completed'
          ? computeRecipeStockDeductions(input.items, inventory)
          : { summary: [] as StockDeductionSummary[], updatedInventory: inventory };
      const deductions = stockCalc.summary;
      const touchedIds = new Set(deductions.map((d) => d.inventoryItemId));
      const newlyLowStockRaw =
        input.status === 'completed' && deductions.length > 0
          ? detectNewlyLowStockItems(inventory, stockCalc.updatedInventory, touchedIds)
          : [];
      const nextStockViews = buildInventoryStockViewMap(
        stockCalc.updatedInventory,
        inventoryPrepComponents
      );
      const newlyLowStock = newlyLowStockRaw.filter((item) =>
        isInventoryLowStockWithPrep(item, getInventoryStockView(item, nextStockViews))
      );

      const updatedCustomer: Customer | null =
        input.status === 'completed' && input.customer
          ? computeUpdatedMember(
              input.customer,
              summary.totalAmount,
              summary.pointsEarned,
              membershipProgram.tiers
            )
          : null;

      const enableSync = input.enableSupabaseSync ?? false;
      const isOfflineNow = typeof navigator !== 'undefined' && !navigator.onLine;
      let syncStatus: SupabaseSyncStatus;

      if (enableSync && (input.forceOfflineQueue || isOfflineNow)) {
        await enqueuePendingOrder({
          localId: newOrder.id,
          order: { ...newOrder, sync_status: 'pending_sync' },
          cartItems: input.items,
          updatedCustomer,
          deductions,
          voucherId: input.appliedVoucher?.id ?? null,
          voucherCode: newOrder.voucher_code ?? null,
          pointsEarned: summary.pointsEarned,
          queuedAt: now.toISOString(),
          retryCount: 0,
        });
        const pending = await getPendingOrders();
        setPendingOfflineOrdersCount(pending.length);
        syncStatus = {
          mode: 'supabase',
          synced: false,
          queuedOffline: true,
          orderNumber: newOrder.order_number,
          error: isOfflineNow
            ? 'Perangkat sedang offline. Transaksi disimpan di antrean lokal dan akan tersinkron otomatis saat online.'
            : 'Disimpan ke antrean offline lokal.',
        };
      } else {
        syncStatus = await persistOrderToSupabase({
          order: newOrder,
          cartItems: input.items,
          updatedCustomer,
          deductions,
          enableSupabaseSync: enableSync,
        });

        // If online Supabase sync failed due to network interruption, queue safely to IndexedDB
        if (enableSync && !syncStatus.synced && isLikelyNetworkFailure(syncStatus.error)) {
          await enqueuePendingOrder({
            localId: newOrder.id,
            order: { ...newOrder, sync_status: 'pending_sync' },
            cartItems: input.items,
            updatedCustomer,
            deductions,
            voucherId: input.appliedVoucher?.id ?? null,
            voucherCode: newOrder.voucher_code ?? null,
            pointsEarned: summary.pointsEarned,
            queuedAt: now.toISOString(),
            retryCount: 1,
            lastError: syncStatus.error,
          });
          const pending = await getPendingOrders();
          setPendingOfflineOrdersCount(pending.length);
          syncStatus = {
            ...syncStatus,
            queuedOffline: true,
          };
        }
      }

      // P0-1: Do NOT mutate local store or falsely mark completed if online Supabase rejected the transaction
      if (enableSync && !syncStatus.synced && !syncStatus.queuedOffline) {
        return {
          order: newOrder,
          pointsEarned: summary.pointsEarned,
          deductions,
          syncStatus,
          whatsappReceiptLog: null,
        };
      }

      const finalOrder: OrderRecord = {
        ...newOrder,
        id: syncStatus.synced && syncStatus.id ? syncStatus.id : newOrder.id,
        order_number:
          syncStatus.synced && syncStatus.orderNumber
            ? syncStatus.orderNumber
            : newOrder.order_number,
        subtotal: syncStatus.serverTotals?.subtotal ?? newOrder.subtotal,
        discount_amount: syncStatus.serverTotals?.discount_amount ?? newOrder.discount_amount,
        tax_amount: syncStatus.serverTotals?.tax_amount ?? newOrder.tax_amount,
        total_amount: syncStatus.serverTotals?.total_amount ?? newOrder.total_amount,
        points_earned: syncStatus.serverTotals?.points_earned ?? newOrder.points_earned,
        sync_status: !enableSync
          ? 'local'
          : syncStatus.synced
            ? 'synced'
            : 'pending_sync',
      };

      setOrders((prev) => {
        const filtered = input.replacesDraftId
          ? prev.filter((o) => o.id !== input.replacesDraftId)
          : prev;
        return [finalOrder, ...filtered];
      });

      if (input.status === 'completed') {
        if (appliedVoucherValid && input.appliedVoucher) {
          const targetVoucher = input.appliedVoucher;
          const nextUsedCount = (targetVoucher.used_count || 0) + 1;
          setVouchers((prev) => {
            const next = prev.map((v) =>
              v.id === targetVoucher.id ? { ...v, used_count: nextUsedCount } : v
            );
            persistVouchers(next);
            return next;
          });
          // Note: atomic RPC already increments voucher quota in Supabase; fallback only if not synced via RPC
          if (enableSync && !syncStatus.synced && !syncStatus.queuedOffline) {
            void incrementVoucherUsageInSupabase(
              targetVoucher.id,
              targetVoucher.code,
              nextUsedCount
            );
          }
        }

        if (deductions.length > 0) {
          setInventory((prev) => computeRecipeStockDeductions(input.items, prev).updatedInventory);
        }

        if (input.customer && updatedCustomer) {
          const customerId = input.customer.id;
          const nextCustomer = updatedCustomer;
          setCustomers((prev) => prev.map((c) => (c.id === customerId ? nextCustomer : c)));
        }

        const itemsPreview = input.items
          .slice(0, 2)
          .map((it) => `${it.quantity}x ${it.menu.name}`)
          .join(', ');
        const extraItemSuffix =
          input.items.length > 2 ? ` +${input.items.length - 2} menu lainnya` : '';
        pushOperationalNotification({
          type: 'new_order',
          title: `Orderan Masuk ${finalOrder.order_number}`,
          message: `Rp ${summary.totalAmount.toLocaleString('id-ID')} (${input.paymentMethod.toUpperCase()}) · ${itemsPreview}${extraItemSuffix} · Kasir: ${input.cashier.full_name}`,
          targetPage: 'orders',
          targetRoles: ['owner', 'manager'],
          senderName: input.cashier.full_name,
          senderRole: input.cashier.role,
        });

        if (newlyLowStock.length > 0) {
          const depletedList = newlyLowStock.filter((i) => i.current_stock <= 0);
          const headline =
            depletedList.length > 0
              ? `Stok Bahan Habis (${depletedList.map((i) => i.name).join(', ')})`
              : `Stok Menipis Setelah Transaksi`;
          pushOperationalNotification({
            type: 'low_stock',
            title: headline,
            message: newlyLowStock
              .map((i) => `${i.name}: sisa ${i.current_stock} ${i.unit}`)
              .join(' · '),
            targetPage: 'inventory',
            targetRoles: ['owner', 'manager', 'cashier'],
          });
        }
      }

      if (input.replacesDraftId && enableSync) {
        void deleteOrderFromSupabase(input.replacesDraftId);
      }

      let whatsappReceiptLog: WhatsAppLogEntry | null = null;
      if (input.status === 'completed') {
        if (settings.whatsappAutoReceipt && input.customer?.phone_number) {
          whatsappReceiptLog = await sendWhatsAppMessage({
            eventType: 'pos_receipt',
            targets: [input.customer.phone_number],
            data: buildPosReceiptPayload({
              order: finalOrder,
              pointsEarned: summary.pointsEarned,
              totalPoints: updatedCustomer?.points,
              memberTier: updatedCustomer?.tier,
            }),
            enableSupabaseSync: enableSync,
          });
        }

        if (settings.whatsappAutoLowStock && newlyLowStock.length > 0) {
          const targets = [settings.whatsappOwnerPhone, settings.whatsappManagerPhone].filter(
            Boolean
          );
          if (targets.length > 0) {
            void sendWhatsAppMessage({
              eventType: 'low_stock_alert',
              targets,
              data: buildLowStockPayload(newlyLowStock),
              enableSupabaseSync: enableSync,
            });
          }
        }
      }

      return {
        order: finalOrder,
        pointsEarned: summary.pointsEarned,
        deductions,
        syncStatus,
        whatsappReceiptLog,
      };
    },
    [
      orders,
      menus,
      inventory,
      inventoryPrepComponents,
      persistVouchers,
      membershipProgram.tiers,
      membershipProgram.limits.point_earning_step_rupiah,
      settings.taxEnabled,
      settings.taxPercent,
      settings.whatsappAutoReceipt,
      settings.whatsappAutoLowStock,
      settings.whatsappOwnerPhone,
      settings.whatsappManagerPhone,
      sendWhatsAppMessage,
      pushOperationalNotification,
    ]
  );

  const deleteDraftOrder = useCallback((orderId: string) => {
    setOrders((prev) => prev.filter((o) => !(o.id === orderId && o.status === 'draft')));
    void deleteOrderFromSupabase(orderId);
  }, []);

  const cancelOrder = useCallback(
    async (input: {
      orderId: string;
      reason?: string;
      cancelledByName: string;
      cancelledByRole: UserRole;
    }): Promise<{ ok: boolean; error?: string }> => {
      if (!canCancelOrders(input.cancelledByRole)) {
        return {
          ok: false,
          error: 'Akses ditolak: hanya Manager atau Owner yang dapat membatalkan pesanan.',
        };
      }
      const target = orders.find((o) => o.id === input.orderId);
      if (!target) {
        return { ok: false, error: 'Data pesanan tidak ditemukan.' };
      }
      if (target.status === 'cancelled') {
        return { ok: true };
      }
      const cleanReason = (input.reason ?? '').trim();
      const cancelTag = cleanReason
        ? `[DIBATALKAN oleh ${input.cancelledByName}: ${cleanReason}]`
        : `[DIBATALKAN oleh ${input.cancelledByName}]`;
      const nextNotes = target.notes ? `${target.notes} · ${cancelTag}` : cancelTag;

      // P1 #4: Offline/pending or non-UUID local orders are cancelled locally and purged from IndexedDB queue
      const isLocalOrPendingOffline =
        target.sync_status === 'pending_sync' || target.sync_status === 'local' || !isUuid(target.id);

      if (isLocalOrPendingOffline) {
        await removePendingOrder(target.id);
        const remainingPending = await getPendingOrders();
        setPendingOfflineOrdersCount(remainingPending.length);
      } else {
        // Atomic reversal in Supabase (`cancel_order_atomic`) strictly via RPC (no direct UPDATE fallback)
        const syncRes = await cancelOrderInSupabase(target.id, target.order_number, nextNotes);
        if (syncRes.mode === 'supabase' && !syncRes.synced && syncRes.error) {
          return { ok: false, error: syncRes.error };
        }
      }

      const reversal = computeOrderReversal({
        order: target,
        menus,
        inventory,
        customers,
        tierRules: membershipProgram.tiers,
        pointEarningStepRupiah: membershipProgram.limits.point_earning_step_rupiah,
      });

      if (reversal.restoredStock.length > 0) {
        setInventory(reversal.updatedInventory);
      }
      if (reversal.updatedCustomer) {
        const reversed = reversal.updatedCustomer;
        setCustomers((prev) => prev.map((c) => (c.id === reversed.id ? reversed : c)));
      }
      if (reversal.voucherCodeToRestore) {
        const normalizedTarget = normalizeVoucherCode(reversal.voucherCodeToRestore);
        const nextVouchers = vouchers.map((v) =>
          normalizeVoucherCode(v.code) === normalizedTarget
            ? { ...v, used_count: Math.max(0, v.used_count - 1) }
            : v
        );
        setVouchers(nextVouchers);
        persistVouchers(nextVouchers);
      }

      setOrders((prev) =>
        prev.map((o) =>
          o.id === input.orderId ? { ...o, status: 'cancelled', notes: nextNotes } : o
        )
      );

      pushOperationalNotification({
        type: 'info',
        title: `Pesanan ${target.order_number} Dibatalkan`,
        message: `${input.cancelledByName} membatalkan pesanan senilai Rp ${target.total_amount.toLocaleString('id-ID')}${reversal.restoredStock.length > 0 ? ` · Stok ${reversal.restoredStock.length} bahan dipulihkan` : ''}${cleanReason ? ` · Alasan: ${cleanReason}` : ''}.`,
        targetPage: 'orders',
        targetRoles: ['owner', 'manager'],
        senderName: input.cancelledByName,
        senderRole: input.cancelledByRole,
      });

      return { ok: true };
    },
    [
      orders,
      menus,
      inventory,
      customers,
      vouchers,
      membershipProgram.tiers,
      membershipProgram.limits.point_earning_step_rupiah,
      persistVouchers,
      pushOperationalNotification,
    ]
  );

  const persistProgram = useCallback((next: MembershipProgramConfig) => {
    try {
      window.localStorage.setItem(MEMBERSHIP_PROGRAM_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
    void persistMembershipProgramToSupabase(next);
  }, []);

  const persistVideos = useCallback((next: StoreVideoItem[]) => {
    try {
      const storable = next.filter((v) => !v.url.startsWith('blob:'));
      window.localStorage.setItem(STORE_VIDEOS_STORAGE_KEY, JSON.stringify(storable));
    } catch {
      // Ignore storage quota errors
    }
  }, []);

  const addCustomer = useCallback(
    async (input: {
      name: string;
      phone_number: string;
      email: string;
      enableSupabaseSync?: boolean;
    }): Promise<Customer> => {
      const promoEligible = isNewMemberPromoEligible(membershipProgram.limits);
      const welcomePoints = promoEligible
        ? Math.max(0, membershipProgram.limits.new_member_welcome_points)
        : 0;

      const created: Customer = {
        id: `cust-${Date.now()}`,
        name: input.name.trim(),
        phone_number: input.phone_number.trim(),
        email: input.email.trim(),
        points: welcomePoints,
        tier: 'Silver',
        total_spent: 0,
        created_at: new Date().toISOString(),
      };
      setCustomers((prev) => [created, ...prev]);

      if (promoEligible) {
        setMembershipProgram((prev) => {
          const next: MembershipProgramConfig = {
            ...prev,
            limits: {
              ...prev.limits,
              new_member_claimed_count: prev.limits.new_member_claimed_count + 1,
            },
          };
          persistProgram(next);
          return next;
        });
      }

      const sync = await persistCustomerToSupabase(created, input.enableSupabaseSync ?? false);
      if (sync.synced && sync.id) {
        const persisted = { ...created, id: sync.id };
        setCustomers((prev) => prev.map((c) => (c.id === created.id ? persisted : c)));
        return persisted;
      }
      return created;
    },
    [membershipProgram.limits, persistProgram]
  );

  const adjustCustomerPoints = useCallback(
    (customerId: string, delta: number) => {
      const existing = customers.find((c) => c.id === customerId);
      if (!existing) return;
      const updatedTarget: Customer = {
        ...existing,
        points: Math.max(0, existing.points + delta),
      };
      setCustomers((prev) => prev.map((c) => (c.id === customerId ? updatedTarget : c)));
      void updateCustomerPointsInSupabase(updatedTarget);
    },
    [customers]
  );

  const updateMembershipLimits = useCallback(
    (patch: Partial<RedemptionLimitConfig>) => {
      setMembershipProgram((prev) => {
        const next: MembershipProgramConfig = {
          ...prev,
          limits: { ...prev.limits, ...patch },
        };
        persistProgram(next);
        return next;
      });
    },
    [persistProgram]
  );

  const updateMembershipTier = useCallback(
    (tier: MemberTier, patch: Partial<Omit<MembershipTierRule, 'tier'>>) => {
      setMembershipProgram((prev) => {
        const next: MembershipProgramConfig = {
          ...prev,
          tiers: prev.tiers.map((rule) => (rule.tier === tier ? { ...rule, ...patch } : rule)),
        };
        persistProgram(next);
        return next;
      });
    },
    [persistProgram]
  );

  const addRedeemableReward = useCallback(
    (input: Omit<RedeemableRewardItem, 'id' | 'redeemed_count'>) => {
      const created: RedeemableRewardItem = {
        ...input,
        id: `rew-${Date.now()}`,
        redeemed_count: 0,
      };
      setMembershipProgram((prev) => {
        const next: MembershipProgramConfig = {
          ...prev,
          rewards: [created, ...prev.rewards],
        };
        persistProgram(next);
        return next;
      });
    },
    [persistProgram]
  );

  const updateRedeemableReward = useCallback(
    (rewardId: string, patch: Partial<RedeemableRewardItem>) => {
      setMembershipProgram((prev) => {
        const next: MembershipProgramConfig = {
          ...prev,
          rewards: prev.rewards.map((r) => (r.id === rewardId ? { ...r, ...patch } : r)),
        };
        persistProgram(next);
        return next;
      });
    },
    [persistProgram]
  );

  const deleteRedeemableReward = useCallback(
    (rewardId: string) => {
      setMembershipProgram((prev) => {
        const next: MembershipProgramConfig = {
          ...prev,
          rewards: prev.rewards.filter((r) => r.id !== rewardId),
        };
        persistProgram(next);
        return next;
      });
    },
    [persistProgram]
  );

  const addMembershipPromo = useCallback(
    (input: Omit<MembershipPromoProgram, 'id' | 'claimed_count'>) => {
      const created: MembershipPromoProgram = {
        ...input,
        id: `promo-${Date.now()}`,
        claimed_count: 0,
      };
      setMembershipProgram((prev) => {
        const next: MembershipProgramConfig = {
          ...prev,
          promos: [created, ...prev.promos],
        };
        persistProgram(next);
        return next;
      });
    },
    [persistProgram]
  );

  const updateMembershipPromo = useCallback(
    (promoId: string, patch: Partial<MembershipPromoProgram>) => {
      setMembershipProgram((prev) => {
        const next: MembershipProgramConfig = {
          ...prev,
          promos: prev.promos.map((p) => (p.id === promoId ? { ...p, ...patch } : p)),
        };
        persistProgram(next);
        return next;
      });
    },
    [persistProgram]
  );

  const deleteMembershipPromo = useCallback(
    (promoId: string) => {
      setMembershipProgram((prev) => {
        const next: MembershipProgramConfig = {
          ...prev,
          promos: prev.promos.filter((p) => p.id !== promoId),
        };
        persistProgram(next);
        return next;
      });
    },
    [persistProgram]
  );

  const redeemMemberReward = useCallback(
    (customerId: string, rewardId: string): { ok: boolean; message: string } => {
      const customer = customers.find((c) => c.id === customerId);
      const reward = membershipProgram.rewards.find((r) => r.id === rewardId);
      if (!customer || !reward) {
        return { ok: false, message: 'Data member atau produk penukaran tidak ditemukan.' };
      }

      const check = validateRewardRedemption({
        customer,
        reward,
        limits: membershipProgram.limits,
        logs: redemptionLogs,
      });
      if (!check.ok) {
        return { ok: false, message: check.reason };
      }

      const cost = Math.max(reward.points_required, membershipProgram.limits.min_points_to_redeem);
      const updatedCustomer: Customer = {
        ...customer,
        points: Math.max(0, customer.points - cost),
      };
      setCustomers((prev) =>
        prev.map((c) => (c.id === customerId ? updatedCustomer : c))
      );
      setMembershipProgram((prev) => {
        const next: MembershipProgramConfig = {
          ...prev,
          rewards: prev.rewards.map((r) =>
            r.id === rewardId ? { ...r, redeemed_count: r.redeemed_count + 1 } : r
          ),
        };
        persistProgram(next);
        return next;
      });
      const logEntry: MemberRedemptionLog = {
        id: `rdm-${Date.now()}`,
        customer_id: customer.id,
        customer_name: customer.name,
        reward_id: reward.id,
        label: `Tukar Poin: Gratis ${reward.menu_name}`,
        points_spent: cost,
        redeemed_at: new Date().toISOString(),
      };
      setRedemptionLogs((prev) => [logEntry, ...prev]);
      void persistMemberRedemptionToSupabase(logEntry, updatedCustomer);

      return {
        ok: true,
        message: `${customer.name} berhasil menukarkan ${cost} poin untuk Gratis ${reward.menu_name}.`,
      };
    },
    [customers, membershipProgram, redemptionLogs, persistProgram]
  );

  const claimMemberPromo = useCallback(
    (customerId: string, promoId: string): { ok: boolean; message: string } => {
      const customer = customers.find((c) => c.id === customerId);
      const promo = membershipProgram.promos.find((p) => p.id === promoId);
      if (!customer || !promo) {
        return { ok: false, message: 'Data member atau promo tidak ditemukan.' };
      }

      const check = validatePromoClaim({
        customer,
        promo,
        logs: redemptionLogs,
      });
      if (!check.ok) {
        return { ok: false, message: check.reason };
      }

      const bonusPts = promo.bonus_points ?? 0;
      const updatedCustomer: Customer | undefined =
        bonusPts > 0 ? { ...customer, points: customer.points + bonusPts } : undefined;
      if (updatedCustomer) {
        setCustomers((prev) =>
          prev.map((c) => (c.id === customerId ? updatedCustomer : c))
        );
      }

      setMembershipProgram((prev) => {
        const next: MembershipProgramConfig = {
          ...prev,
          promos: prev.promos.map((p) =>
            p.id === promoId ? { ...p, claimed_count: p.claimed_count + 1 } : p
          ),
        };
        persistProgram(next);
        return next;
      });

      const logEntry: MemberRedemptionLog = {
        id: `clm-${Date.now()}`,
        customer_id: customer.id,
        customer_name: customer.name,
        promo_id: promo.id,
        label: `Klaim Promo: ${promo.title}`,
        points_spent: 0,
        redeemed_at: new Date().toISOString(),
      };
      setRedemptionLogs((prev) => [logEntry, ...prev]);
      void persistMemberRedemptionToSupabase(logEntry, updatedCustomer);

      return {
        ok: true,
        message: `${customer.name} berhasil mengikuti promo "${promo.title}"${bonusPts > 0 ? ` (+${bonusPts} poin)` : ''}.`,
      };
    },
    [customers, membershipProgram, redemptionLogs, persistProgram]
  );

  const addStoreVideo = useCallback(
    (input: Omit<StoreVideoItem, 'id' | 'created_at'>): StoreVideoItem => {
      const created: StoreVideoItem = {
        ...input,
        id: `vid-${Date.now()}`,
        created_at: new Date().toISOString(),
      };
      setStoreVideos((prev) => {
        const next = [created, ...prev];
        persistVideos(next);
        return next;
      });
      void upsertStoreVideoToSupabase(created, 0).then((sync) => {
        if (sync.synced && sync.id) {
          setStoreVideos((prev) => {
            const next = prev.map((v) => (v.id === created.id ? { ...v, id: sync.id! } : v));
            persistVideos(next);
            return next;
          });
        }
      });
      return created;
    },
    [persistVideos]
  );

  const deleteStoreVideo = useCallback(
    (videoId: string) => {
      setStoreVideos((prev) => {
        const target = prev.find((v) => v.id === videoId);
        if (target?.url.startsWith('blob:')) {
          URL.revokeObjectURL(target.url);
        }
        const next = prev.filter((v) => v.id !== videoId);
        persistVideos(next);
        return next;
      });
      void deleteStoreVideoFromSupabase(videoId);
    },
    [persistVideos]
  );

  const toggleStoreVideo = useCallback(
    (videoId: string) => {
      let toggled: StoreVideoItem | null = null;
      let toggledIdx = 0;
      setStoreVideos((prev) => {
        const next = prev.map((v, idx) => {
          if (v.id !== videoId) return v;
          toggled = { ...v, is_active: !v.is_active };
          toggledIdx = idx;
          return toggled;
        });
        persistVideos(next);
        return next;
      });
      if (toggled) {
        void upsertStoreVideoToSupabase(toggled, toggledIdx);
      }
    },
    [persistVideos]
  );

  const moveStoreVideo = useCallback(
    (videoId: string, direction: 'up' | 'down') => {
      const idx = storeVideos.findIndex((v) => v.id === videoId);
      if (idx < 0) return;
      const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
      if (swapIdx < 0 || swapIdx >= storeVideos.length) return;
      const reordered = [...storeVideos];
      [reordered[idx], reordered[swapIdx]] = [reordered[swapIdx], reordered[idx]];
      setStoreVideos(reordered);
      persistVideos(reordered);
      reordered.forEach((v, orderIdx) => {
        void upsertStoreVideoToSupabase(v, orderIdx);
      });
    },
    [storeVideos, persistVideos]
  );

  const addMenuItem = useCallback(async (input: MenuItemInput): Promise<MenuItem> => {
    const tempId = `menu-${Date.now()}`;
    const resolvedCategoryId = resolveMenuCategoryId(input.category_id, categories);
    const initialRecipes: MenuItem['recipes'] = (input.recipes ?? []).map((r, idx) => ({
      ...r,
      id: r.id || `rec-${Date.now()}-${idx}`,
      menu_id: tempId,
    }));
    const created: MenuItem = {
      id: tempId,
      category_id: resolvedCategoryId,
      name: input.name.trim(),
      description: input.description.trim(),
      image_url: input.image_url,
      selling_price: input.selling_price,
      is_available: input.is_available ?? true,
      visual_tone: input.visual_tone,
      recipes: initialRecipes,
      is_bundle: input.is_bundle ?? false,
      bundle_items: input.is_bundle ? input.bundle_items ?? [] : undefined,
    };

    inFlightMenuWritesRef.current += 1;
    try {
      saveBundleMetaEntry(created.id, created.is_bundle, created.bundle_items);
      setMenus((prev) => {
        const next = [created, ...prev];
        persistMenusToStorage(next);
        return next;
      });

      const enableSync =
        input.enableSupabaseSync ?? Boolean(isSupabaseConfigured && supabase);
      const sync = await upsertMenuItemToSupabase(created, true, enableSync);
      if (sync.synced && sync.id) {
        const syncedRecipes = initialRecipes.map((r) => ({ ...r, menu_id: sync.id! }));
        const persisted: MenuItem = { ...created, id: sync.id, recipes: syncedRecipes };
        saveBundleMetaEntry(created.id, false, undefined);
        saveBundleMetaEntry(persisted.id, persisted.is_bundle, persisted.bundle_items);
        setMenus((prev) => {
          const next = prev.map((m) => (m.id === created.id ? persisted : m));
          persistMenusToStorage(next);
          return next;
        });
        if (syncedRecipes.length > 0) {
          await syncMenuRecipesToSupabase(sync.id, syncedRecipes, enableSync);
        }
        lastMenuWriteCompletedAtRef.current = Date.now();
        return persisted;
      }
      if (enableSync) {
        // Cloud save was requested but failed (RLS, missing column, photo not persisted).
        // Roll back the optimistic local row so the UI never claims success for a menu
        // that would disappear on reload.
        saveBundleMetaEntry(created.id, false, undefined);
        setMenus((prev) => {
          const next = prev.filter((m) => m.id !== created.id);
          persistMenusToStorage(next);
          return next;
        });
        lastMenuWriteCompletedAtRef.current = Date.now();
        throw new Error(
          sync.error ||
            'Gagal menyimpan menu baru ke database Supabase. Periksa koneksi, RLS, dan kolom tabel menus.'
        );
      }
      lastMenuWriteCompletedAtRef.current = Date.now();
      return created;
    } finally {
      inFlightMenuWritesRef.current = Math.max(0, inFlightMenuWritesRef.current - 1);
    }
  }, [categories]);
  
  const updateMenuItem = useCallback(
    async (
      menuId: string,
      patch: Partial<MenuItemInput>
    ): Promise<{ ok: boolean; syncMode?: 'supabase' | 'local'; error?: string }> => {
      const existing = menus.find((m) => m.id === menuId);
      if (!existing) {
        return { ok: false, error: 'Menu tidak ditemukan.' };
      }

      const resolvedPatchCategoryId =
        patch.category_id !== undefined
          ? resolveMenuCategoryId(patch.category_id, categories)
          : undefined;
      const normalizedRecipes =
        patch.recipes !== undefined
          ? patch.recipes.map((r, idx) => ({
              ...r,
              id: r.id || `rec-${Date.now()}-${idx}`,
              menu_id: menuId,
            }))
          : undefined;

      const nextIsBundle = patch.is_bundle !== undefined ? patch.is_bundle : existing.is_bundle;
      const nextBundleItems =
        patch.bundle_items !== undefined
          ? nextIsBundle
            ? patch.bundle_items
            : undefined
          : nextIsBundle
            ? existing.bundle_items
            : undefined;

      const updatedMenu: MenuItem = {
        ...existing,
        name: patch.name !== undefined ? patch.name.trim() : existing.name,
        category_id: resolvedPatchCategoryId ?? existing.category_id,
        selling_price: patch.selling_price ?? existing.selling_price,
        description:
          patch.description !== undefined ? patch.description.trim() : existing.description,
        visual_tone: patch.visual_tone ?? existing.visual_tone,
        image_url: 'image_url' in patch ? patch.image_url : existing.image_url,
        is_available: patch.is_available ?? existing.is_available,
        recipes: normalizedRecipes !== undefined ? normalizedRecipes : existing.recipes,
        is_bundle: nextIsBundle,
        bundle_items: nextBundleItems,
      };

      const prevIsBundle = existing.is_bundle;
      const prevBundleItems = existing.bundle_items;
      const recipesActuallyChanged =
        normalizedRecipes !== undefined &&
        haveMenuRecipesChanged(existing.recipes, normalizedRecipes);

      inFlightMenuWritesRef.current += 1;
      try {
        saveBundleMetaEntry(menuId, updatedMenu.is_bundle, updatedMenu.bundle_items);
        setMenus((prev) => {
          const next = prev.map((m) => (m.id === menuId ? updatedMenu : m));
          persistMenusToStorage(next);
          return next;
        });

        const enableSync =
          patch.enableSupabaseSync ?? Boolean(isSupabaseConfigured && supabase);
        const sync = await upsertMenuItemToSupabase(updatedMenu, false, enableSync, existing.name);
        if (!sync.synced) {
          // Roll back only the target menu item so concurrent edits to other menus/fields are preserved
          saveBundleMetaEntry(menuId, prevIsBundle, prevBundleItems);
          setMenus((prev) => {
            const rolledBack = prev.map((m) => (m.id === menuId ? existing : m));
            persistMenusToStorage(rolledBack);
            return rolledBack;
          });
          return {
            ok: false,
            syncMode: sync.mode,
            error: sync.error || 'Gagal menyimpan perubahan menu ke Supabase.',
          };
        }

        const effectiveMenuId = sync.id || menuId;
        if (sync.id && sync.id !== menuId) {
          saveBundleMetaEntry(menuId, false, undefined);
          saveBundleMetaEntry(sync.id, updatedMenu.is_bundle, updatedMenu.bundle_items);
          setMenus((prev) => {
            const next = prev.map((m) =>
              m.id === menuId
                ? {
                    ...updatedMenu,
                    id: sync.id!,
                    recipes: updatedMenu.recipes.map((r) => ({ ...r, menu_id: sync.id! })),
                  }
                : m
            );
            persistMenusToStorage(next);
            return next;
          });
        }

        // CRITICAL: Only touch `menu_recipes` in Supabase when recipes ACTUALLY changed.
        // Editing selling_price, name, description, or photo NEVER touches `menu_recipes`.
        if (recipesActuallyChanged && normalizedRecipes !== undefined) {
          const recipeSync = await syncMenuRecipesToSupabase(
            effectiveMenuId,
            normalizedRecipes.map((r) => ({ ...r, menu_id: effectiveMenuId })),
            enableSync,
            updatedMenu.name
          );
          if (!recipeSync.synced) {
            // Roll back only the recipe list while keeping the saved menu header fields
            setMenus((prev) => {
              const rolledBack = prev.map((m) =>
                m.id === effectiveMenuId
                  ? {
                      ...m,
                      recipes: existing.recipes.map((r) => ({ ...r, menu_id: effectiveMenuId })),
                    }
                  : m
              );
              persistMenusToStorage(rolledBack);
              return rolledBack;
            });
            lastMenuWriteCompletedAtRef.current = Date.now();
            return {
              ok: false,
              syncMode: sync.mode,
              error: recipeSync.error || 'Menu tersimpan, tetapi resep HPP gagal disinkronkan.',
            };
          }
        }

        lastMenuWriteCompletedAtRef.current = Date.now();
        return { ok: true, syncMode: sync.mode };
      } finally {
        inFlightMenuWritesRef.current = Math.max(0, inFlightMenuWritesRef.current - 1);
      }
    },
    [categories, menus]
  );

  const deleteMenuItem = useCallback(
    async (menuId: string, enableSupabaseSync?: boolean): Promise<void> => {
      const existing = menus.find((m) => m.id === menuId);
      if (!existing) return;

      const enableSync =
        enableSupabaseSync ?? Boolean(isSupabaseConfigured && supabase);
      inFlightMenuWritesRef.current += 1;
      try {
        // Delete in the database FIRST and verify it really happened. The old
        // optimistic flow reported success even when RLS silently deleted 0
        // rows, so the next poll restored the menu ("muncul lagi").
        const result = await deleteMenuItemFromSupabase(menuId, enableSync, existing.name);
        if (!result.synced) {
          throw new Error(
            result.error ||
              `Gagal menghapus menu "${existing.name}" dari database. Menu tidak dihapus.`
          );
        }

        saveBundleMetaEntry(menuId, false, undefined);
        setMenus((prev) => {
          const next = prev.filter((m) => m.id !== menuId);
          persistMenusToStorage(next);
          return next;
        });
        lastMenuWriteCompletedAtRef.current = Date.now();
      } finally {
        inFlightMenuWritesRef.current = Math.max(0, inFlightMenuWritesRef.current - 1);
      }
    },
    [menus]
  );
  
  const toggleMenuAvailability = useCallback(
    (menuId: string, enableSupabaseSync?: boolean) => {
      const target = menus.find((m) => m.id === menuId);
      if (!target) return;
      const enableSync =
        enableSupabaseSync ?? Boolean(isSupabaseConfigured && supabase);
      const updated: MenuItem = { ...target, is_available: !target.is_available };
      inFlightMenuWritesRef.current += 1;
      setMenus((prev) => {
        const next = prev.map((m) => (m.id === menuId ? updated : m));
        persistMenusToStorage(next);
        return next;
      });
      void upsertMenuItemToSupabase(updated, false, enableSync, target.name)
        .then((res) => {
          if (!res.synced) {
            setMenus((prev) => {
              const rolledBack = prev.map((m) =>
                m.id === menuId ? { ...m, is_available: target.is_available } : m
              );
              persistMenusToStorage(rolledBack);
              return rolledBack;
            });
          } else {
            lastMenuWriteCompletedAtRef.current = Date.now();
          }
        })
        .finally(() => {
          inFlightMenuWritesRef.current = Math.max(0, inFlightMenuWritesRef.current - 1);
        });
    },
    [menus]
  );

  const updateMenuRecipes = useCallback(
    async (
      menuId: string,
      recipes: MenuItem['recipes'],
      enableSupabaseSync = false
    ): Promise<{ ok: boolean; syncMode?: 'supabase' | 'local'; error?: string }> => {
      const target = menus.find((m) => m.id === menuId);
      const prevRecipes = target?.recipes ?? [];
      inFlightMenuWritesRef.current += 1;
      try {
        setMenus((prev) => prev.map((m) => (m.id === menuId ? { ...m, recipes } : m)));
        const sync = await syncMenuRecipesToSupabase(
          menuId,
          recipes,
          enableSupabaseSync,
          target?.name
        );
        if (!sync.synced) {
          // Roll back ONLY the target menu's recipes — NEVER overwrite concurrent selling_price edits!
          setMenus((prev) =>
            prev.map((m) => (m.id === menuId ? { ...m, recipes: prevRecipes } : m))
          );
          return {
            ok: false,
            syncMode: sync.mode,
            error: sync.error || 'Gagal menyimpan perubahan resep HPP ke database.',
          };
        }
        lastMenuWriteCompletedAtRef.current = Date.now();
        return { ok: true, syncMode: sync.mode };
      } finally {
        inFlightMenuWritesRef.current = Math.max(0, inFlightMenuWritesRef.current - 1);
      }
    },
    [menus]
  );

  const restoreMissingCatalog80sRecipes = useCallback(
    async (
      enableSupabaseSync = false
    ): Promise<{
      restoredMenusCount: number;
      restoredMenuNames: string[];
      supabaseSynced: boolean;
      supabaseError?: string;
    }> => {
      const candidates = buildMissingCatalog80sRecipesForExistingMenus(menus, inventory);
      if (candidates.length === 0) {
        return {
          restoredMenusCount: 0,
          restoredMenuNames: [],
          supabaseSynced: true,
        };
      }

      const restoredByMenuId = new Map<string, MenuItem['recipes']>();
      const restoredMenuNames: string[] = [];
      let firstError: string | undefined;

      for (const candidate of candidates) {
        if (enableSupabaseSync && supabase) {
          const sync = await syncMenuRecipesToSupabase(candidate.menuId, candidate.recipes, true);
          if (!sync.synced) {
            if (!firstError) firstError = sync.error;
            continue;
          }
        }
        restoredByMenuId.set(candidate.menuId, candidate.recipes);
        restoredMenuNames.push(candidate.menuName);
      }

      if (restoredByMenuId.size > 0) {
        // ONLY fills `recipes` for 0-recipe menus — NEVER modifies `selling_price` or other fields!
        setMenus((prev) =>
          prev.map((m) => {
            const restored = restoredByMenuId.get(m.id);
            if (!restored || m.recipes.length > 0) return m;
            return { ...m, recipes: restored };
          })
        );
      }

      return {
        restoredMenusCount: restoredByMenuId.size,
        restoredMenuNames,
        supabaseSynced: !firstError,
        supabaseError: firstError,
      };
    },
    [menus, inventory]
  );

  const importClientCatalog80s = useCallback(
    async (
      enableSupabaseSync = false
    ): Promise<{
      addedInventoryCount: number;
      addedMenusCount: number;
      skippedInventoryCount: number;
      skippedMenusCount: number;
      supabaseSynced: boolean;
      supabaseError?: string;
    }> => {
      let activeCategories = categories;

      if (enableSupabaseSync && supabase) {
        const hasUuidCategories = activeCategories.some(
          (cat) => cat.id !== 'all' && isUuid(cat.id)
        );
        if (!hasUuidCategories) {
          try {
            const defaultCats = [
              { name: 'Kopi', icon_name: 'coffee', sort_order: 1 },
              { name: 'Non-Kopi', icon_name: 'cup-soda', sort_order: 2 },
              { name: 'Makanan', icon_name: 'utensils', sort_order: 3 },
              { name: 'Snack', icon_name: 'cookie', sort_order: 4 },
            ];
            const { data: existingCats } = await supabase.from('categories').select('*');
            const existingList = Array.isArray(existingCats) ? existingCats : [];
            const existingNames = new Set(
              existingList.map((r) => String(r.name ?? '').trim().toLowerCase())
            );
            const missingCats = defaultCats.filter(
              (c) => !existingNames.has(c.name.trim().toLowerCase())
            );
            let finalCatRows = existingList;
            if (missingCats.length > 0) {
              const { data: insertedCats } = await supabase
                .from('categories')
                .insert(missingCats)
                .select('*');
              if (Array.isArray(insertedCats)) {
                finalCatRows = [...existingList, ...insertedCats];
              }
            }
            if (finalCatRows.length > 0) {
              const mappedCats: Category[] = finalCatRows.map((row) => ({
                id: String(row.id),
                name: String(row.name),
                icon_name: (row.icon_name as Category['icon_name']) || 'coffee',
                sort_order: Number(row.sort_order) || 0,
              }));
              activeCategories = ensureAllCategoryTab(mappedCats);
              setCategories(activeCategories);
            }
          } catch {
            // Keep existing activeCategories if remote category bootstrap fails
          }
        }
      }

      const merge = mergeClientCatalog80s(inventory, menus, activeCategories);

      if (merge.addedInventory.length > 0) {
        setInventory(merge.mergedInventory);
      }
      if (merge.addedMenus.length > 0) {
        setMenus(merge.mergedMenus);
      }

      if (!enableSupabaseSync || !supabase) {
        return {
          addedInventoryCount: merge.addedInventory.length,
          addedMenusCount: merge.addedMenus.length,
          skippedInventoryCount: merge.skippedInventoryCount,
          skippedMenusCount: merge.skippedMenusCount,
          supabaseSynced: false,
        };
      }

      let firstError: string | undefined;
      const invIdRemap = new Map<string, string>();

      for (const inv of merge.addedInventory) {
        const res = await upsertInventoryItemToSupabase(inv, true, true);
        if (res.synced && res.id) {
          invIdRemap.set(inv.id, res.id);
        } else if (!res.synced && res.error && !firstError) {
          firstError = res.error;
        }
      }

      if (invIdRemap.size > 0) {
        setInventory((prev) =>
          prev.map((item) => {
            const realId = invIdRemap.get(item.id);
            return realId ? { ...item, id: realId } : item;
          })
        );
      }

      const menuRemap = new Map<string, { id: string; recipes: MenuItem['recipes'] }>();

      for (const menu of merge.addedMenus) {
        const resolvedCatId = resolveMenuCategoryId(menu.category_id, activeCategories);
        const remappedRecipes = menu.recipes.map((rec) => ({
          ...rec,
          inventory_item_id: invIdRemap.get(rec.inventory_item_id) ?? rec.inventory_item_id,
        }));
        const menuPayload: MenuItem = {
          ...menu,
          category_id: resolvedCatId,
          recipes: remappedRecipes,
        };
        const res = await upsertMenuItemToSupabase(menuPayload, true, true);
        if (res.synced && res.id) {
          const syncedRecipes = remappedRecipes.map((rec) => ({
            ...rec,
            menu_id: res.id!,
          }));
          menuRemap.set(menu.id, { id: res.id, recipes: syncedRecipes });
          const recRes = await syncMenuRecipesToSupabase(res.id, syncedRecipes, true);
          if (!recRes.synced && recRes.error && !firstError) {
            firstError = recRes.error;
          }
        } else if (!res.synced && res.error && !firstError) {
          firstError = res.error;
        }
      }

      if (menuRemap.size > 0 || invIdRemap.size > 0) {
        setMenus((prev) =>
          prev.map((m) => {
            const mapped = menuRemap.get(m.id);
            if (mapped) {
              return { ...m, id: mapped.id, recipes: mapped.recipes };
            }
            if (invIdRemap.size > 0) {
              return {
                ...m,
                recipes: m.recipes.map((r) => ({
                  ...r,
                  inventory_item_id: invIdRemap.get(r.inventory_item_id) ?? r.inventory_item_id,
                })),
              };
            }
            return m;
          })
        );
      }

      return {
        addedInventoryCount: merge.addedInventory.length,
        addedMenusCount: merge.addedMenus.length,
        skippedInventoryCount: merge.skippedInventoryCount,
        skippedMenusCount: merge.skippedMenusCount,
        supabaseSynced: !firstError,
        supabaseError: firstError,
      };
    },
    [categories, inventory, menus]
  );

  const addInventoryItem = useCallback(
    async (input: InventoryItemInput): Promise<InventoryItem> => {
      const prefix =
        input.category_type === 'raw_material'
          ? 'RM'
          : input.category_type === 'packaging'
            ? 'PK'
            : input.category_type === 'asset'
              ? 'AS'
              : 'OP';
      const uniqueSuffix = `${Date.now().toString().slice(-4)}${Math.random()
        .toString(36)
        .slice(2, 4)
        .toUpperCase()}`;
      const created: InventoryItem = {
        id: `inv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: input.name.trim(),
        sku: input.sku.trim().toUpperCase() || `${prefix}-${uniqueSuffix}`,
        category_type: input.category_type,
        expense_category:
          input.expense_category ?? getDefaultExpenseCategoryForInventory(input.category_type),
        unit: input.unit.trim() || 'pcs',
        current_stock: Number(input.current_stock),
        min_stock_threshold:
          input.category_type === 'asset' ? 0 : Number(input.min_stock_threshold),
        last_purchase_price: Number(input.last_purchase_price),
        asset_condition:
          input.category_type === 'asset' ? input.asset_condition ?? 'Baik' : undefined,
        updated_at: new Date().toISOString(),
      };
      setInventory((prev) => [created, ...prev]);
      const sync = await upsertInventoryItemToSupabase(
        created,
        true,
        input.enableSupabaseSync ?? false
      );
      if (sync.synced && sync.id) {
        const persisted = { ...created, id: sync.id };
        setInventory((prev) => prev.map((inv) => (inv.id === created.id ? persisted : inv)));
        return persisted;
      }
      return created;
    },
    []
  );

  const updateInventoryItem = useCallback(
    async (
      itemId: string,
      patch: Partial<InventoryItemInput>
    ): Promise<{ ok: boolean; error?: string }> => {
      const existing = inventory.find((inv) => inv.id === itemId);
      if (!existing) {
        return { ok: false, error: 'Item inventori tidak ditemukan.' };
      }

      const nowIso = new Date().toISOString();
      const nextCategory = patch.category_type ?? existing.category_type;
      const updatedItem: InventoryItem = {
        ...existing,
        name: patch.name !== undefined ? patch.name.trim() : existing.name,
        sku: patch.sku !== undefined ? patch.sku.trim().toUpperCase() : existing.sku,
        category_type: nextCategory,
        expense_category:
          patch.expense_category ??
          existing.expense_category ??
          getDefaultExpenseCategoryForInventory(nextCategory),
        unit: patch.unit !== undefined ? patch.unit.trim() : existing.unit,
        current_stock:
          patch.current_stock !== undefined
            ? Number(patch.current_stock)
            : existing.current_stock,
        min_stock_threshold:
          nextCategory === 'asset'
            ? 0
            : patch.min_stock_threshold !== undefined
              ? Number(patch.min_stock_threshold)
              : existing.min_stock_threshold,
        last_purchase_price:
          patch.last_purchase_price !== undefined
            ? Number(patch.last_purchase_price)
            : existing.last_purchase_price,
        asset_condition:
          nextCategory === 'asset'
            ? patch.asset_condition ?? existing.asset_condition ?? 'Baik'
            : undefined,
        updated_at: nowIso,
      };

      const prevInventory = inventory;
      setInventory((prev) => prev.map((inv) => (inv.id === itemId ? updatedItem : inv)));

      const sync = await upsertInventoryItemToSupabase(
        updatedItem,
        false,
        patch.enableSupabaseSync ?? false
      );
      if (!sync.synced) {
        // Roll back local state if Supabase rejected the update
        setInventory(prevInventory);
        return {
          ok: false,
          error: sync.error || 'Gagal menyimpan perubahan inventori ke Supabase.',
        };
      }
      if (sync.id && sync.id !== itemId) {
        setInventory((prev) =>
          prev.map((inv) => (inv.id === itemId ? { ...inv, id: sync.id! } : inv))
        );
      }
      return { ok: true };
    },
    [inventory]
  );

  const deleteInventoryItem = useCallback(
    async (
      itemId: string,
      enableSupabaseSync = false
    ): Promise<{ ok: boolean; affectedMenuCount: number; error?: string }> => {
      const prevInventory = inventory;
      const prevMenus = menus;
      const prevPurchases = purchases;
      const targetItem = inventory.find((i) => i.id === itemId);
      const result = removeInventoryAndPruneRecipes(inventory, menus, itemId);
      const remainingInventoryIds = new Set(result.inventory.map((i) => i.id));
      const detached = targetItem
        ? detachDeletedInventoryFromPurchases(purchases, targetItem, remainingInventoryIds)
        : { nextPurchases: purchases, modifiedPurchases: [] as PurchaseRecord[] };

      const prevModifiedPurchases = detached.modifiedPurchases
        .map((mod) => prevPurchases.find((p) => p.id === mod.id))
        .filter((p): p is PurchaseRecord => Boolean(p));

      const rollbackState = () => {
        setInventory(prevInventory);
        if (result.affectedMenuCount > 0) {
          setMenus(prevMenus);
        }
        if (detached.modifiedPurchases.length > 0) {
          setPurchases(prevPurchases);
          for (const orig of prevModifiedPurchases) {
            savePurchaseMetaEntry(orig);
          }
        }
      };

      setInventory(result.inventory);
      if (result.affectedMenuCount > 0) {
        setMenus(result.menus);
      }
      if (detached.modifiedPurchases.length > 0) {
        setPurchases(detached.nextPurchases);
        for (const mod of detached.modifiedPurchases) {
          savePurchaseMetaEntry(mod);
        }
      }

      if (enableSupabaseSync) {
        if (detached.modifiedPurchases.length > 0) {
          const detachSync = await persistDetachedPurchaseNotesToSupabase(
            detached.modifiedPurchases,
            enableSupabaseSync
          );
          if (!detachSync.synced) {
            rollbackState();
            return {
              ok: false,
              affectedMenuCount: 0,
              error:
                detachSync.error ||
                'Gagal memperbarui penanda riwayat pembelian di Supabase sebelum menghapus item.',
            };
          }
        }

        const deleteSync = await deleteInventoryItemFromSupabase(
          itemId,
          enableSupabaseSync,
          targetItem?.sku
        );
        if (!deleteSync.synced) {
          rollbackState();
          return {
            ok: false,
            affectedMenuCount: 0,
            error: deleteSync.error || 'Gagal menghapus item inventori di Supabase.',
          };
        }
      }

      setInventoryPrepComponents((prev) => removePrepComponentsForItemLocal(prev, itemId));

      return { ok: true, affectedMenuCount: result.affectedMenuCount };
    },
    [inventory, menus, purchases]
  );

  const saveInventoryPrepComponents = useCallback(
    async (
      prepItemId: string,
      drafts: PrepComponentDraft[],
      enableSupabaseSync = false
    ): Promise<{ ok: boolean; error?: string }> => {
      const target = inventory.find((item) => item.id === prepItemId);
      if (!target) {
        return { ok: false, error: 'Item inventori tidak ditemukan.' };
      }

      const result = await replaceInventoryPrepComponentsForItem({
        prepItemId,
        drafts,
        enableSupabaseSync,
      });

      if (!result.ok) {
        return { ok: false, error: result.error };
      }

      setInventoryPrepComponents((prev) =>
        mergePrepComponentsForItem(prev, prepItemId, result.components)
      );
      return { ok: true };
    },
    [inventory]
  );

  const updateAssetCondition = useCallback(
    async (
      itemId: string,
      condition: AssetCondition,
      enableSupabaseSync = false
    ): Promise<void> => {
      const target = inventory.find((i) => i.id === itemId);
      if (!target) return;
      const updated: InventoryItem = {
        ...target,
        asset_condition: condition,
        updated_at: new Date().toISOString(),
      };
      setInventory((prev) => prev.map((inv) => (inv.id === itemId ? updated : inv)));
      await upsertInventoryItemToSupabase(updated, false, enableSupabaseSync);
    },
    [inventory]
  );

  const createPurchase = useCallback(
    async (input: {
      expense_category: ExpenseCategoryId;
      supplier_name: string;
      invoice_number: string;
      purchase_date?: string;
      payment_method?: ExpensePaymentMethod;
      notes?: string;
      purchased_by_id: string;
      purchased_by_name: string;
      items: PurchaseItemRecord[];
      extraInventoryItems?: InventoryItem[];
      purchase_channel?: PurchaseChannel;
      marketplace_name?: string;
      subtotal_before_discount?: number;
      total_item_discount?: number;
      marketplace_voucher_discount?: number;
      shipping_cost?: number;
      service_fee?: number;
      net_total_cost?: number;
      payee_type?: ExpensePayeeType;
      payment_source?: ExpenseFundingSource;
      payment_term?: ExpensePaymentTerm;
      payment_status?: ExpensePaymentStatus;
      due_date?: string;
      paid_at?: string;
      paid_by_name?: string;
      settlement_payment_method?: ExpensePaymentMethod;
      settlement_notes?: string;
      enableSupabaseSync?: boolean;
    }): Promise<{ purchase: PurchaseRecord; syncStatus: SupabaseSyncStatus }> => {
      const nowIso = new Date().toISOString();
      const parsedPurchaseDate = input.purchase_date ? new Date(input.purchase_date) : null;
      const resolvedPurchaseDate =
        parsedPurchaseDate && !Number.isNaN(parsedPurchaseDate.getTime())
          ? parsedPurchaseDate.toISOString()
          : nowIso;
      const computedItemsTotal = Math.round(
        input.items.reduce(
          (sum, item) => sum + (item.net_line_total ?? item.quantity * item.unit_price),
          0
        )
      );
      const totalCost =
        input.net_total_cost !== undefined ? Math.max(0, Math.round(input.net_total_cost)) : computedItemsTotal;
      const paymentTerm: ExpensePaymentTerm = input.payment_term ?? 'cash_immediate';
      const paymentStatus: ExpensePaymentStatus =
        input.payment_status ?? (paymentTerm === 'tempo' ? 'unpaid' : 'paid');
      const paymentSource: ExpenseFundingSource = input.payment_source ?? 'kas_cafe';
      const resolvedPaidAt =
        paymentStatus === 'paid' ? input.paid_at ?? resolvedPurchaseDate : undefined;
      const explicitPaidBy = input.paid_by_name?.trim() || undefined;
      const record: PurchaseRecord = {
        id: `po-${Date.now()}`,
        expense_category: input.expense_category,
        supplier_name: input.supplier_name.trim(),
        invoice_number: input.invoice_number.trim() || `EXP-${Date.now().toString().slice(-6)}`,
        total_cost: totalCost,
        purchase_channel: input.purchase_channel ?? 'offline',
        marketplace_name:
          input.purchase_channel === 'marketplace'
            ? input.marketplace_name?.trim() || 'Marketplace'
            : undefined,
        subtotal_before_discount: input.subtotal_before_discount,
        total_item_discount: input.total_item_discount,
        marketplace_voucher_discount: input.marketplace_voucher_discount,
        shipping_cost: input.shipping_cost,
        service_fee: input.service_fee,
        payment_method: input.payment_method ?? 'transfer',
        payment_source: paymentSource,
        payee_type: input.payee_type ?? 'supplier',
        payment_term: paymentTerm,
        payment_status: paymentStatus,
        due_date: paymentTerm === 'tempo' ? input.due_date || undefined : undefined,
        paid_at: resolvedPaidAt,
        paid_by_name:
          explicitPaidBy ?? (paymentStatus === 'paid' ? input.purchased_by_name : undefined),
        settlement_payment_method:
          paymentStatus === 'paid'
            ? input.settlement_payment_method ?? input.payment_method ?? 'transfer'
            : undefined,
        settlement_notes: input.settlement_notes?.trim() || undefined,
        notes: input.notes?.trim() || undefined,
        purchased_by_name: input.purchased_by_name,
        purchase_date: resolvedPurchaseDate,
        items: input.items,
      };
      savePurchaseMetaEntry(record);
      setPurchases((prev) =>
        [record, ...prev].sort(
          (a, b) => new Date(b.purchase_date).getTime() - new Date(a.purchase_date).getTime()
        )
      );

      // Update inventory stock and latest purchase price for any stock-linked items
      const extraItems = input.extraInventoryItems ?? [];
      const touchedIds = new Set(
        input.items
          .map((i) => i.inventory_item_id)
          .filter((id): id is string => Boolean(id))
      );

      let updatedInventoryItems: InventoryItem[] = [];
      if (touchedIds.size > 0) {
        const mergedSnapshot = mergeInventoryWithNewItems(inventory, extraItems);
        const nextSnapshot = applyPurchaseToInventory(mergedSnapshot, input.items, nowIso);
        updatedInventoryItems = nextSnapshot.filter((inv) => touchedIds.has(inv.id));
        setInventory((prev) =>
          applyPurchaseToInventory(mergeInventoryWithNewItems(prev, extraItems), input.items, nowIso)
        );
      }

      const syncStatus = await persistPurchaseToSupabase({
        purchase: record,
        purchasedById: input.purchased_by_id,
        updatedInventoryItems,
        enableSupabaseSync: input.enableSupabaseSync ?? false,
      });

      const finalPurchase =
        syncStatus.synced && syncStatus.id ? { ...record, id: syncStatus.id } : record;
      savePurchaseMetaEntry(finalPurchase, {
        fallbackOnly: Boolean(syncStatus.usedCoreFallback || !syncStatus.synced),
      });
      if (syncStatus.synced && syncStatus.id) {
        setPurchases((prev) =>
          prev.map((p) => (p.id === record.id ? { ...p, id: syncStatus.id! } : p))
        );
      }

      // Auto-complete any pending/ordered cashier restock requests covered by this purchase
      if (touchedIds.size > 0) {
        setRestockRequests((prev) => {
          let changed = false;
          const next = prev.map((req) => {
            if (req.status !== 'completed' && touchedIds.has(req.inventory_item_id)) {
              changed = true;
              return {
                ...req,
                status: 'completed' as RestockRequestStatus,
                handled_by_name: input.purchased_by_name,
                updated_at: nowIso,
              };
            }
            return req;
          });
          if (changed) {
            persistRestockRequests(next);
          }
          return changed ? next : prev;
        });
      }

      pushOperationalNotification({
        type: 'purchase',
        title: `Pembelian / Pengeluaran: ${record.supplier_name}`,
        message:
          touchedIds.size > 0
            ? `${input.purchased_by_name} mencatat pembelian ${record.items.length} item senilai Rp ${totalCost.toLocaleString('id-ID')}. Stok inventori otomatis diperbarui.`
            : `${input.purchased_by_name} mencatat pengeluaran ${record.items.length} rincian senilai Rp ${totalCost.toLocaleString('id-ID')}.`,
        targetPage: 'purchasing',
        targetRoles: ['owner', 'manager', 'cashier'],
        senderName: input.purchased_by_name,
      });

      return { purchase: finalPurchase, syncStatus };
    },
    [inventory, persistRestockRequests, pushOperationalNotification]
  );

  const persistEmployeeAllowances = useCallback((next: EmployeeAllowanceLog[]) => {
    try {
      window.localStorage.setItem(EMPLOYEE_ALLOWANCES_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }, []);

  const persistEmployeeAllowanceQuotas = useCallback(
    (next: Record<string, EmployeeAllowanceQuota>) => {
      try {
        window.localStorage.setItem(EMPLOYEE_ALLOWANCE_QUOTAS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }
    },
    []
  );

  const setEmployeeAllowanceQuota = useCallback(
    (employeeId: string, patch: Partial<Omit<EmployeeAllowanceQuota, 'employee_id'>>) => {
      let savedQuota: EmployeeAllowanceQuota | null = null;
      setEmployeeAllowanceQuotas((prev) => {
        const base = prev[employeeId] ?? createDefaultAllowanceQuota(employeeId);
        const updated: EmployeeAllowanceQuota = {
          ...base,
          ...patch,
          employee_id: employeeId,
          daily_food_quota: Math.max(0, Math.round(patch.daily_food_quota ?? base.daily_food_quota)),
          daily_drink_quota: Math.max(
            0,
            Math.round(patch.daily_drink_quota ?? base.daily_drink_quota)
          ),
          monthly_budget_limit: Math.max(
            0,
            Math.round(patch.monthly_budget_limit ?? base.monthly_budget_limit ?? 0)
          ),
          updated_at: new Date().toISOString(),
        };
        savedQuota = updated;
        const next = { ...prev, [employeeId]: updated };
        persistEmployeeAllowanceQuotas(next);
        return next;
      });
      if (savedQuota) {
        void upsertEmployeeAllowanceQuotaToSupabase(savedQuota);
      }
    },
    [persistEmployeeAllowanceQuotas]
  );

  const recordEmployeeAllowance = useCallback(
    (input: {
      employeeId: string;
      menuId: string;
      quantity: number;
      notes?: string;
      recordedByName: string;
    }): { ok: boolean; message: string; log?: EmployeeAllowanceLog } => {
      const emp = employees.find((e) => e.id === input.employeeId);
      const menu = menus.find((m) => m.id === input.menuId);
      if (!emp) {
        return { ok: false, message: 'Karyawan tidak ditemukan.' };
      }
      if (!menu) {
        return { ok: false, message: 'Menu tidak ditemukan.' };
      }

      const qty = Math.max(1, Math.round(input.quantity));
      const invPriceMap = new Map(inventory.map((i) => [i.id, i.last_purchase_price]));
      const unitHpp = Math.round(
        menu.recipes.reduce(
          (sum, r) => sum + r.quantity_needed * (invPriceMap.get(r.inventory_item_id) ?? 0),
          0
        )
      );
      const totalHpp = unitHpp * qty;
      const categoryKind = inferAllowanceKindFromMenu(menu, categories);
      const quota =
        employeeAllowanceQuotas[emp.id] ?? createDefaultAllowanceQuota(emp.id);
      const usage = computeEmployeeAllowanceUsage(emp.id, quota, employeeAllowances);

      const validation = validateAllowanceClaim({
        quota,
        usage,
        categoryKind,
        quantity: qty,
        estimatedTotalHpp: totalHpp,
      });

      if (!validation.allowed) {
        return { ok: false, message: validation.warning ?? 'Jatah karyawan tidak mencukupi.' };
      }

      const nowIso = new Date().toISOString();
      const log: EmployeeAllowanceLog = {
        id: `alw-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        employee_id: emp.id,
        employee_name: emp.full_name,
        menu_id: menu.id,
        menu_name: menu.name,
        category_kind: categoryKind,
        quantity: qty,
        unit_hpp: unitHpp,
        total_hpp: totalHpp,
        selling_price_value: Math.round(menu.selling_price * qty),
        notes: input.notes?.trim() || undefined,
        recorded_by_name: input.recordedByName,
        consumed_at: nowIso,
      };

      setEmployeeAllowances((prev) => {
        const next = [log, ...prev];
        persistEmployeeAllowances(next);
        return next;
      });
      void insertEmployeeAllowanceLogToSupabase(log);

      // Deduct BOM ingredients functionally so stock reflects employee meal/drink consumption without stale-closure races
      if (menu.recipes.length > 0) {
        const fakeCartItem: CartItem = { menu, quantity: qty, note: '' };
        setInventory((prev) => computeRecipeStockDeductions([fakeCartItem], prev).updatedInventory);
      }

      return {
        ok: true,
        message: `Jatah ${categoryKind === 'food' ? 'makanan' : 'minuman'} ${emp.full_name} (${qty}x ${menu.name}) dicatat & stok bahan otomatis disesuaikan.`,
        log,
      };
    },
    [
      categories,
      employeeAllowanceQuotas,
      employeeAllowances,
      employees,
      inventory,
      menus,
      persistEmployeeAllowances,
    ]
  );

  const recordEmployeeAllowanceBatch = useCallback(
    (input: {
      employeeId: string;
      items: Array<{ menuId: string; quantity: number; note?: string }>;
      orderNote?: string;
      orderNumber?: string;
      skipInventoryDeduction?: boolean;
      recordedByName: string;
    }): { ok: boolean; message: string; logs: EmployeeAllowanceLog[] } => {
      const emp = employees.find((e) => e.id === input.employeeId);
      if (!emp) {
        return { ok: false, message: 'Karyawan tidak ditemukan.', logs: [] };
      }
      if (input.items.length === 0) {
        return { ok: false, message: 'Tidak ada item jatah untuk dicatat.', logs: [] };
      }

      const menuMap = new Map(menus.map((m) => [m.id, m]));
      const invPriceMap = new Map(inventory.map((i) => [i.id, i.last_purchase_price]));
      const quota =
        employeeAllowanceQuotas[emp.id] ?? createDefaultAllowanceQuota(emp.id);

      const nowIso = new Date().toISOString();
      const createdLogs: EmployeeAllowanceLog[] = [];
      const deductionItems: CartItem[] = [];
      const runningLogs = [...employeeAllowances];

      for (let idx = 0; idx < input.items.length; idx += 1) {
        const entry = input.items[idx];
        const menu = menuMap.get(entry.menuId);
        const qty = Math.max(1, Math.round(entry.quantity));
        if (!menu) continue;

        const unitHpp = Math.round(
          menu.recipes.reduce(
            (sum, r) => sum + r.quantity_needed * (invPriceMap.get(r.inventory_item_id) ?? 0),
            0
          )
        );
        const totalHpp = unitHpp * qty;
        const categoryKind = inferAllowanceKindFromMenu(menu, categories);
        const usage = computeEmployeeAllowanceUsage(emp.id, quota, runningLogs);
        const validation = validateAllowanceClaim({
          quota,
          usage,
          categoryKind,
          quantity: qty,
          estimatedTotalHpp: totalHpp,
        });
        if (!validation.allowed) {
          return {
            ok: false,
            message: validation.warning ?? 'Jatah karyawan tidak mencukupi.',
            logs: [],
          };
        }

        const noteParts = [
          input.orderNumber ? `Klaim via POS · Order ${input.orderNumber}` : 'Klaim via POS',
          entry.note?.trim(),
          input.orderNote?.trim(),
        ].filter(Boolean);
        const log: EmployeeAllowanceLog = {
          id: `alw-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
          employee_id: emp.id,
          employee_name: emp.full_name,
          menu_id: menu.id,
          menu_name: menu.name,
          category_kind: categoryKind,
          quantity: qty,
          unit_hpp: unitHpp,
          total_hpp: totalHpp,
          selling_price_value: Math.round(menu.selling_price * qty),
          notes: noteParts.join(' · '),
          recorded_by_name: input.recordedByName,
          consumed_at: nowIso,
        };
        createdLogs.push(log);
        runningLogs.unshift(log);
        if (menu.recipes.length > 0) {
          deductionItems.push({ menu, quantity: qty, note: entry.note });
        }
      }

      if (createdLogs.length === 0) {
        return { ok: false, message: 'Tidak ada item jatah valid untuk dicatat.', logs: [] };
      }

      setEmployeeAllowances((prev) => {
        const next = [...createdLogs, ...prev];
        persistEmployeeAllowances(next);
        return next;
      });
      createdLogs.forEach((createdLog) => {
        void insertEmployeeAllowanceLogToSupabase(createdLog);
      });

      if (!input.skipInventoryDeduction && deductionItems.length > 0) {
        setInventory((prev) => computeRecipeStockDeductions(deductionItems, prev).updatedInventory);
      }

      const itemsLabel = createdLogs.map((l) => `${l.quantity}x ${l.menu_name}`).join(', ');
      pushOperationalNotification({
        type: 'new_order',
        title: `Klaim Jatah Karyawan · ${emp.full_name}`,
        message: `${emp.full_name} mengambil jatah via POS${input.orderNumber ? ` (${input.orderNumber})` : ''}: ${itemsLabel}. Stok bahan otomatis disesuaikan.`,
        targetRoles: ['owner', 'manager', 'head_barista'],
        senderName: input.recordedByName,
        targetPage: 'employees',
      });

      return {
        ok: true,
        message: `Jatah karyawan ${emp.full_name} (${itemsLabel}) berhasil diklaim${input.orderNumber ? ` (${input.orderNumber})` : ''} & stok bahan otomatis terpotong.`,
        logs: createdLogs,
      };
    },
    [
      categories,
      employeeAllowanceQuotas,
      employeeAllowances,
      employees,
      inventory,
      menus,
      persistEmployeeAllowances,
      pushOperationalNotification,
    ]
  );

  const deleteEmployeeAllowance = useCallback(
    (logId: string) => {
      setEmployeeAllowances((prev) => {
        const next = prev.filter((item) => item.id !== logId);
        persistEmployeeAllowances(next);
        return next;
      });
      void deleteEmployeeAllowanceLogFromSupabase(logId);
    },
    [persistEmployeeAllowances]
  );

  const persistEmployeeShiftSchedules = useCallback((next: EmployeeShiftSchedule[]) => {
    try {
      window.localStorage.setItem(EMPLOYEE_SHIFT_SCHEDULES_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }, []);

  const persistShiftCalibrations = useCallback((next: ShiftCalibrationRecord[]) => {
    try {
      window.localStorage.setItem(SHIFT_CALIBRATIONS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }, []);

  const addEmployeeShift = useCallback(
    (input: ShiftCandidateInput & { created_by: string }) => {
      const validation = validateShiftScheduleCandidate(input, employeeShiftSchedules, employees);
      if (!validation.ok) {
        return {
          ok: false,
          errors: validation.errors,
          warnings: validation.warnings,
        };
      }
      const emp = employees.find((e) => e.id === input.employee_id);
      const nowIso = new Date().toISOString();
      const created: EmployeeShiftSchedule = {
        id: `shift-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        employee_id: input.employee_id,
        employee_name: emp?.full_name ?? 'Karyawan',
        date: input.date,
        shift_label: input.shift_label.trim() || (input.type === 'off' ? 'Libur / Cuti' : input.type === 'sick' ? 'Izin / Sakit' : 'Shift Kerja'),
        start_time: input.type === 'work' ? input.start_time : '00:00',
        end_time: input.type === 'work' ? input.end_time : '00:00',
        station: input.station,
        type: input.type,
        notes: input.notes?.trim() || undefined,
        created_by: input.created_by,
        created_at: nowIso,
        updated_at: nowIso,
      };
      setEmployeeShiftSchedules((prev) => {
        const next = [...prev, created].sort(
          (a, b) => a.date.localeCompare(b.date) || a.start_time.localeCompare(b.start_time)
        );
        persistEmployeeShiftSchedules(next);
        return next;
      });
      void upsertEmployeeShiftScheduleToSupabase(created);
      return {
        ok: true,
        shift: created,
        errors: [],
        warnings: validation.warnings,
      };
    },
    [employeeShiftSchedules, employees, persistEmployeeShiftSchedules]
  );

  const updateEmployeeShift = useCallback(
    (shiftId: string, patch: ShiftCandidateInput) => {
      const existing = employeeShiftSchedules.find((s) => s.id === shiftId);
      if (!existing) {
        return {
          ok: false,
          errors: [
            {
              code: 'EMPLOYEE_NOT_FOUND' as const,
              severity: 'error' as const,
              message: 'Jadwal shift tidak ditemukan.',
            },
          ],
          warnings: [],
        };
      }
      const validation = validateShiftScheduleCandidate(patch, employeeShiftSchedules, employees, {
        excludeShiftId: shiftId,
      });
      if (!validation.ok) {
        return {
          ok: false,
          errors: validation.errors,
          warnings: validation.warnings,
        };
      }
      const emp = employees.find((e) => e.id === patch.employee_id);
      const updated: EmployeeShiftSchedule = {
        ...existing,
        employee_id: patch.employee_id,
        employee_name: emp?.full_name ?? existing.employee_name,
        date: patch.date,
        shift_label:
          patch.shift_label.trim() ||
          (patch.type === 'off'
            ? 'Libur / Cuti'
            : patch.type === 'sick'
              ? 'Izin / Sakit'
              : 'Shift Kerja'),
        start_time: patch.type === 'work' ? patch.start_time : '00:00',
        end_time: patch.type === 'work' ? patch.end_time : '00:00',
        station: patch.station,
        type: patch.type,
        notes: patch.notes?.trim() || undefined,
        updated_at: new Date().toISOString(),
      };
      setEmployeeShiftSchedules((prev) => {
        const next = prev
          .map((item) => (item.id === shiftId ? updated : item))
          .sort((a, b) => a.date.localeCompare(b.date) || a.start_time.localeCompare(b.start_time));
        persistEmployeeShiftSchedules(next);
        return next;
      });
      void upsertEmployeeShiftScheduleToSupabase(updated);
      return {
        ok: true,
        shift: updated,
        errors: [],
        warnings: validation.warnings,
      };
    },
    [employeeShiftSchedules, employees, persistEmployeeShiftSchedules]
  );

  const deleteEmployeeShift = useCallback(
    (shiftId: string) => {
      setEmployeeShiftSchedules((prev) => {
        const next = prev.filter((item) => item.id !== shiftId);
        persistEmployeeShiftSchedules(next);
        return next;
      });
      void deleteEmployeeShiftScheduleFromSupabase(shiftId);
    },
    [persistEmployeeShiftSchedules]
  );

  const swapEmployeeShifts = useCallback(
    (shiftAId: string, shiftBId: string) => {
      const check = validateShiftSwap(shiftAId, shiftBId, employeeShiftSchedules, employees);
      if (!check.ok) {
        return check;
      }
      const shiftA = employeeShiftSchedules.find((s) => s.id === shiftAId)!;
      const shiftB = employeeShiftSchedules.find((s) => s.id === shiftBId)!;
      const nowIso = new Date().toISOString();
      const swappedA: EmployeeShiftSchedule = {
        ...shiftA,
        employee_id: shiftB.employee_id,
        employee_name: shiftB.employee_name,
        updated_at: nowIso,
      };
      const swappedB: EmployeeShiftSchedule = {
        ...shiftB,
        employee_id: shiftA.employee_id,
        employee_name: shiftA.employee_name,
        updated_at: nowIso,
      };
      setEmployeeShiftSchedules((prev) => {
        const next = prev
          .map((item) => {
            if (item.id === shiftA.id) return swappedA;
            if (item.id === shiftB.id) return swappedB;
            return item;
          })
          .sort((a, b) => a.date.localeCompare(b.date) || a.start_time.localeCompare(b.start_time));
        persistEmployeeShiftSchedules(next);
        return next;
      });
      void upsertEmployeeShiftSchedulesBulkToSupabase([swappedA, swappedB]);
      return check;
    },
    [employeeShiftSchedules, employees, persistEmployeeShiftSchedules]
  );

  const copyPreviousWeekShifts = useCallback(
    (sourceWeekStart: string, targetWeekStart: string, createdBy: string) => {
      const plan = buildCopyWeekPlan(
        sourceWeekStart,
        targetWeekStart,
        employeeShiftSchedules,
        employees,
        createdBy
      );
      if (plan.validShiftsToAdd.length > 0) {
        const nowIso = new Date().toISOString();
        const createdBatch: EmployeeShiftSchedule[] = plan.validShiftsToAdd.map((item, idx) => ({
          ...item,
          id: `shift-cp-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
          created_at: nowIso,
          updated_at: nowIso,
        }));
        setEmployeeShiftSchedules((prev) => {
          const next = [...prev, ...createdBatch].sort(
            (a, b) => a.date.localeCompare(b.date) || a.start_time.localeCompare(b.start_time)
          );
          persistEmployeeShiftSchedules(next);
          return next;
        });
        void upsertEmployeeShiftSchedulesBulkToSupabase(createdBatch);
      }
      return {
        addedCount: plan.validShiftsToAdd.length,
        skippedCount: plan.skipped.length,
        skippedReasons: plan.skipped.map(
          (s) => `${s.sourceShift.employee_name} (${s.targetDate}): ${s.reason}`
        ),
      };
    },
    [employeeShiftSchedules, employees, persistEmployeeShiftSchedules]
  );

  const recordShiftCalibration = useCallback(
    async (input: {
      menuId: string;
      inventoryItemId: string;
      doseGrams: number;
      shotsCount: number;
      yieldMl?: number;
      extractionSeconds?: number;
      grindSetting?: string;
      tasteResult: CalibrationTasteResult;
      notes?: string;
      baristaId?: string;
      baristaName: string;
      baristaRole: UserRole;
    }): Promise<{
      ok: boolean;
      message: string;
      calibration?: ShiftCalibrationRecord;
      syncedToSupabase?: boolean;
    }> => {
      const validation = validateShiftCalibrationInput(
        {
          shift: activeCashierShift,
          menuId: input.menuId,
          inventoryItemId: input.inventoryItemId,
          doseGrams: input.doseGrams,
          shotsCount: input.shotsCount,
          yieldMl: input.yieldMl,
          extractionSeconds: input.extractionSeconds,
          tasteResult: input.tasteResult,
        },
        inventory,
        menus
      );

      if (!validation.ok || !activeCashierShift) {
        return {
          ok: false,
          message: validation.error || 'Data kalibrasi belum valid.',
        };
      }

      const menu = menus.find((m) => m.id === input.menuId)!;
      const beanItem = inventory.find((i) => i.id === input.inventoryItemId)!;
      const nowIso = new Date().toISOString();
      const calibration: ShiftCalibrationRecord = {
        id: `cal-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        shift_id: activeCashierShift.id,
        shift_number: activeCashierShift.shift_number,
        menu_id: menu.id,
        menu_name: menu.name,
        inventory_item_id: beanItem.id,
        inventory_item_name: beanItem.name,
        inventory_unit: beanItem.unit,
        dose_grams: Number(input.doseGrams),
        shots_count: Math.floor(Number(input.shotsCount)),
        total_grams: validation.totalGrams,
        deducted_stock_qty: validation.deductedStockQty,
        yield_ml: input.yieldMl !== undefined ? Number(input.yieldMl) : undefined,
        extraction_seconds:
          input.extractionSeconds !== undefined ? Number(input.extractionSeconds) : undefined,
        grind_setting: input.grindSetting?.trim() || undefined,
        taste_result: input.tasteResult,
        notes: input.notes?.trim() || undefined,
        barista_id: input.baristaId,
        barista_name: input.baristaName,
        barista_role: input.baristaRole,
        stock_before: validation.stockBefore,
        stock_after: validation.stockAfter,
        created_at: nowIso,
      };

      // Optimistically update local coffee bean stock and calibration log
      setInventory((prev) =>
        applyCalibrationStockDeduction(prev, beanItem.id, validation.deductedStockQty)
      );
      setShiftCalibrations((prev) => {
        const next = [calibration, ...prev];
        persistShiftCalibrations(next);
        return next;
      });

      const syncRes = await recordShiftCalibrationInSupabase(calibration);
      if (syncRes.mode === 'supabase' && syncRes.synced && typeof syncRes.stockAfter === 'number') {
        const authoritativeStock = syncRes.stockAfter;
        setInventory((prev) =>
          prev.map((item) =>
            item.id === beanItem.id
              ? { ...item, current_stock: authoritativeStock, updated_at: new Date().toISOString() }
              : item
          )
        );
      }

      return {
        ok: true,
        calibration,
        syncedToSupabase: syncRes.synced,
        message:
          syncRes.mode === 'supabase' && !syncRes.synced
            ? `Kalibrasi ${menu.name} (${validation.totalGrams}g ${beanItem.name}) dicatat & stok lokal terpotong, namun sinkronisasi database tertunda: ${syncRes.error ?? 'periksa SQL terbaru'}.`
            : `Kalibrasi ${menu.name} berhasil dicatat. Stok ${beanItem.name} berkurang ${validation.deductedStockQty} ${beanItem.unit} (sisa ${validation.stockAfter} ${beanItem.unit}).`,
      };
    },
    [activeCashierShift, inventory, menus, persistShiftCalibrations]
  );

  const deleteShiftCalibration = useCallback(
    async (input: {
      calibrationId: string;
      actorRole: UserRole;
    }): Promise<{ ok: boolean; message: string; syncedToSupabase?: boolean }> => {
      if (!canDeleteShiftCalibrations(input.actorRole)) {
        return {
          ok: false,
          message: 'Hanya Owner, Manager, atau Head Barista yang dapat menghapus catatan kalibrasi.',
        };
      }
      const target = shiftCalibrations.find((c) => c.id === input.calibrationId);
      if (!target) {
        return { ok: false, message: 'Catatan kalibrasi tidak ditemukan.' };
      }

      let restoredStockAfter: number | undefined;
      setInventory((prev) => {
        const next = restoreCalibrationStock(
          prev,
          target.inventory_item_id,
          target.deducted_stock_qty
        );
        restoredStockAfter = next.find((i) => i.id === target.inventory_item_id)?.current_stock;
        return next;
      });

      setShiftCalibrations((prev) => {
        const next = prev.filter((item) => item.id !== target.id);
        persistShiftCalibrations(next);
        return next;
      });

      const syncRes = await deleteShiftCalibrationInSupabase(target, restoredStockAfter);
      return {
        ok: true,
        syncedToSupabase: syncRes.synced,
        message: `Catatan kalibrasi ${target.menu_name} dihapus & stok ${target.inventory_item_name} (+${target.deducted_stock_qty} ${target.inventory_unit}) telah dipulihkan.`,
      };
    },
    [persistShiftCalibrations, shiftCalibrations]
  );

  const persistFinanceIncomes = useCallback((next: FinanceIncomeRecord[]) => {
    try {
      window.localStorage.setItem(FINANCE_INCOMES_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }, []);

  const persistFinanceActivityLogs = useCallback((next: FinanceActivityLogEntry[]) => {
    try {
      window.localStorage.setItem(
        FINANCE_ACTIVITY_LOGS_STORAGE_KEY,
        JSON.stringify(next.slice(0, 500))
      );
    } catch {
      // Ignore storage quota errors
    }
  }, []);

  const appendFinanceActivityLog = useCallback(
    (entry: FinanceActivityLogEntry) => {
      setFinanceActivityLogs((prev) => {
        const next = [entry, ...prev].slice(0, 500);
        persistFinanceActivityLogs(next);
        return next;
      });
    },
    [persistFinanceActivityLogs]
  );

  const updatePurchase = useCallback(
    async (input: {
      purchaseId: string;
      patch: {
        expense_category: ExpenseCategoryId;
        supplier_name: string;
        invoice_number: string;
        purchase_date: string;
        payment_method: ExpensePaymentMethod;
        payment_source?: ExpenseFundingSource;
        paid_by_name?: string;
        purchase_channel?: PurchaseChannel;
        marketplace_name?: string;
        marketplace_voucher_discount?: number;
        shipping_cost?: number;
        service_fee?: number;
        payee_type?: ExpensePayeeType;
        payment_term?: ExpensePaymentTerm;
        payment_status?: ExpensePaymentStatus;
        due_date?: string;
        notes?: string;
        items: PurchaseItemRecord[];
      };
      actor: FinanceAuditActor;
      enableSupabaseSync?: boolean;
    }): Promise<{ ok: boolean; purchase?: PurchaseRecord; error?: string }> => {
      if (!canEditFinanceRecords(input.actor.role)) {
        return {
          ok: false,
          error: 'Hanya role Owner yang diizinkan mengedit data pengeluaran keuangan.',
        };
      }

      const existing = purchases.find((p) => p.id === input.purchaseId);
      if (!existing) {
        return { ok: false, error: 'Data pengeluaran tidak ditemukan.' };
      }

      const nextInvoiceNumber =
        input.patch.invoice_number.trim() || existing.invoice_number;
      const normalizedNextInvoice = nextInvoiceNumber.trim().toUpperCase();
      if (normalizedNextInvoice) {
        const duplicateInvoice = purchases.find(
          (p) =>
            p.id !== existing.id &&
            p.invoice_number.trim().toUpperCase() === normalizedNextInvoice
        );
        if (duplicateInvoice) {
          return {
            ok: false,
            error: `Nomor nota "${nextInvoiceNumber.trim()}" sudah dipakai pembelian lain. Gunakan nomor nota yang berbeda.`,
          };
        }
      }

      const normalizedItems: PurchaseItemRecord[] = input.patch.items.map((item) => {
        const qty = Math.max(0.01, Number(item.quantity) || 1);
        const unitPrice = Math.max(0, Number(item.unit_price) || 0);
        const itemDiscount = Math.max(0, Math.round(Number(item.item_discount) || 0));
        const gross = Math.round(qty * unitPrice);
        const net =
          item.net_line_total !== undefined
            ? Math.max(0, Math.round(item.net_line_total))
            : Math.max(0, gross - itemDiscount);
        return {
          ...item,
          item_name: item.item_name.trim() || 'Item Pengeluaran',
          unit: item.unit.trim() || 'pcs',
          quantity: Number(qty.toFixed(2)),
          unit_price: Number((net / qty).toFixed(2)),
          invoice_line_price: gross,
          item_discount: itemDiscount,
          net_line_total: net,
        };
      });

      const grossSubtotal = normalizedItems.reduce(
        (sum, it) => sum + (it.invoice_line_price ?? Math.round(it.quantity * it.unit_price)),
        0
      );
      const totalItemDiscount = normalizedItems.reduce(
        (sum, it) => sum + (it.item_discount ?? 0),
        0
      );
      const netItemsTotal = normalizedItems.reduce(
        (sum, it) => sum + (it.net_line_total ?? Math.round(it.quantity * it.unit_price)),
        0
      );
      const voucherDiscount = Math.max(
        0,
        Math.round(Number(input.patch.marketplace_voucher_discount) || 0)
      );
      const shippingCost = Math.max(0, Math.round(Number(input.patch.shipping_cost) || 0));
      const serviceFee = Math.max(0, Math.round(Number(input.patch.service_fee) || 0));
      const totalCost = Math.max(
        0,
        Math.round(netItemsTotal - voucherDiscount + shippingCost + serviceFee)
      );

      const channel = input.patch.purchase_channel ?? existing.purchase_channel ?? 'offline';
      const nextPayeeType = input.patch.payee_type ?? resolvePurchasePayeeType(existing);
      const nextPaymentTerm = input.patch.payment_term ?? resolvePurchasePaymentTerm(existing);
      const nextPaymentStatus: ExpensePaymentStatus =
        input.patch.payment_status ??
        (nextPaymentTerm === 'tempo' ? resolvePurchasePaymentStatus(existing) : 'paid');
      const nextPaymentSource: ExpenseFundingSource =
        input.patch.payment_source ?? resolvePurchasePaymentSource(existing);
      const nextDueDate =
        nextPaymentTerm === 'tempo'
          ? input.patch.due_date !== undefined
            ? input.patch.due_date || undefined
            : existing.due_date
          : undefined;
      const explicitPaidBy =
        input.patch.paid_by_name !== undefined
          ? input.patch.paid_by_name.trim() || undefined
          : existing.paid_by_name;
      const nowIso = new Date().toISOString();
      const updatedPurchase: PurchaseRecord = {
        ...existing,
        expense_category: input.patch.expense_category,
        supplier_name: input.patch.supplier_name.trim() || existing.supplier_name,
        invoice_number: nextInvoiceNumber,
        purchase_date: input.patch.purchase_date
          ? new Date(input.patch.purchase_date).toISOString()
          : existing.purchase_date,
        payment_method: input.patch.payment_method,
        payment_source: nextPaymentSource,
        purchase_channel: channel,
        marketplace_name:
          channel === 'marketplace'
            ? input.patch.marketplace_name?.trim() || existing.marketplace_name || 'Marketplace'
            : undefined,
        subtotal_before_discount: grossSubtotal,
        total_item_discount: totalItemDiscount,
        marketplace_voucher_discount: voucherDiscount,
        shipping_cost: shippingCost,
        service_fee: serviceFee,
        total_cost: totalCost,
        payee_type: nextPayeeType,
        payment_term: nextPaymentTerm,
        payment_status: nextPaymentStatus,
        due_date: nextDueDate,
        paid_at:
          nextPaymentStatus === 'paid'
            ? existing.paid_at ?? nowIso
            : undefined,
        paid_by_name:
          nextPaymentStatus === 'paid'
            ? explicitPaidBy ?? input.actor.name
            : explicitPaidBy,
        settlement_payment_method:
          nextPaymentStatus === 'paid'
            ? existing.settlement_payment_method ?? input.patch.payment_method
            : undefined,
        settlement_notes:
          nextPaymentStatus === 'paid' ? existing.settlement_notes : undefined,
        notes: input.patch.notes?.trim() || undefined,
        items: normalizedItems,
      };

      savePurchaseMetaEntry(updatedPurchase);
      setPurchases((prev) =>
        prev
          .map((p) => (p.id === existing.id ? updatedPurchase : p))
          .sort(
            (a, b) => new Date(b.purchase_date).getTime() - new Date(a.purchase_date).getTime()
          )
      );

      const { updatedInventory, touchedIds } = applyPurchaseEditDeltaToInventory(
        inventory,
        existing,
        updatedPurchase,
        nowIso
      );
      const updatedInventoryItems =
        touchedIds.length > 0
          ? updatedInventory.filter((inv) => touchedIds.includes(inv.id))
          : [];
      if (touchedIds.length > 0) {
        setInventory(updatedInventory);
      }

      if (input.enableSupabaseSync) {
        const updateSync = await updatePurchaseInSupabase({
          purchase: updatedPurchase,
          updatedInventoryItems,
          enableSupabaseSync: true,
        });
        savePurchaseMetaEntry(updatedPurchase, {
          fallbackOnly: Boolean(updateSync.usedCoreFallback || !updateSync.synced),
        });
      }

      const summary = buildPurchaseEditSummary(existing, updatedPurchase);
      const logEntry = createFinanceActivityLogEntry({
        action: 'edit',
        targetType: 'expense',
        recordId: updatedPurchase.id,
        referenceNumber: updatedPurchase.invoice_number,
        recordTitle: `${updatedPurchase.supplier_name} · ${getExpenseCategoryLabel(updatedPurchase.expense_category)}`,
        amountBefore: existing.total_cost,
        amountAfter: updatedPurchase.total_cost,
        summary,
        actor: input.actor,
        createdAt: nowIso,
      });
      appendFinanceActivityLog(logEntry);

      pushOperationalNotification({
        type: 'purchase',
        title: `Data Pengeluaran Diedit · ${updatedPurchase.invoice_number}`,
        message: `${input.actor.name} (Owner) mengedit pengeluaran ${updatedPurchase.supplier_name}: ${summary}.`,
        targetPage: 'purchasing',
        targetRoles: ['owner', 'manager'],
        senderName: input.actor.name,
      });

      return { ok: true, purchase: updatedPurchase };
    },
    [appendFinanceActivityLog, inventory, purchases, pushOperationalNotification]
  );

  const updatePurchasePaymentStatus = useCallback(
    async (input: {
      purchaseId: string;
      nextStatus: ExpensePaymentStatus;
      paymentSource?: ExpenseFundingSource;
      paidByName?: string;
      settlementMethod?: ExpensePaymentMethod;
      settlementDate?: string;
      settlementNotes?: string;
      actor: FinanceAuditActor;
      enableSupabaseSync?: boolean;
    }): Promise<{ ok: boolean; purchase?: PurchaseRecord; error?: string }> => {
      if (input.actor.role !== 'owner' && input.actor.role !== 'manager') {
        return {
          ok: false,
          error: 'Hanya Owner atau Manager yang dapat memperbarui status pembayaran pengeluaran.',
        };
      }

      const existing = purchases.find((p) => p.id === input.purchaseId);
      if (!existing) {
        return { ok: false, error: 'Data pengeluaran tidak ditemukan.' };
      }

      const nowIso = new Date().toISOString();
      const settledIso =
        input.nextStatus === 'paid'
          ? input.settlementDate
            ? new Date(
                input.settlementDate.length === 10
                  ? `${input.settlementDate}T12:00:00.000Z`
                  : input.settlementDate
              ).toISOString()
            : nowIso
          : undefined;

      const updatedPurchase = applyTempoStatusUpdate(existing, {
        nextStatus: input.nextStatus,
        paymentSource: input.paymentSource,
        paidByName: input.paidByName,
        settlementPaymentMethod: input.settlementMethod,
        settlementNotes: input.settlementNotes,
        actorName: input.actor.name,
        paidAtIso: settledIso,
      });

      savePurchaseMetaEntry(updatedPurchase);
      setPurchases((prev) => prev.map((p) => (p.id === existing.id ? updatedPurchase : p)));

      if (input.enableSupabaseSync) {
        const statusSync = await updatePurchasePaymentStatusInSupabase(updatedPurchase, true);
        savePurchaseMetaEntry(updatedPurchase, {
          fallbackOnly: Boolean(statusSync.usedCoreFallback || !statusSync.synced),
        });
      }

      const prevStatusLabel = getPaymentStatusLabel(resolvePurchasePaymentStatus(existing));
      const nextStatusLabel = getPaymentStatusLabel(input.nextStatus);
      const payeeLabel = getPayeeTypeLabel(resolvePurchasePayeeType(updatedPurchase));
      const sourceLabel = getFundingSourceLabel(resolvePurchasePaymentSource(updatedPurchase));
      const payerDetail = updatedPurchase.paid_by_name
        ? ` · Dibayarkan oleh: ${updatedPurchase.paid_by_name}`
        : '';
      const detailNote =
        input.nextStatus === 'paid'
          ? `Sumber dana: ${sourceLabel}${payerDetail} · Metode: ${(updatedPurchase.settlement_payment_method ?? updatedPurchase.payment_method ?? 'transfer').toUpperCase()}${
              updatedPurchase.settlement_notes ? ` · ${updatedPurchase.settlement_notes}` : ''
            }`
          : `Sumber dana: ${sourceLabel}${payerDetail} · Ditandai belum dibayar`;
      const summary = `Status pembayaran (${payeeLabel}): ${prevStatusLabel} → ${nextStatusLabel}. ${detailNote}`;

      const logEntry = createFinanceActivityLogEntry({
        action: 'edit',
        targetType: 'expense',
        recordId: updatedPurchase.id,
        referenceNumber: updatedPurchase.invoice_number,
        recordTitle: `${updatedPurchase.supplier_name} · ${getExpenseCategoryLabel(updatedPurchase.expense_category)}`,
        amountBefore: existing.total_cost,
        amountAfter: updatedPurchase.total_cost,
        summary,
        actor: input.actor,
        createdAt: nowIso,
      });
      appendFinanceActivityLog(logEntry);

      pushOperationalNotification({
        type: 'purchase',
        title:
          input.nextStatus === 'paid'
            ? `Pembayaran Lunas · ${updatedPurchase.supplier_name}`
            : `Status Bayar Diubah · ${updatedPurchase.supplier_name}`,
        message: `${input.actor.name} menandai ${updatedPurchase.invoice_number} (Rp ${updatedPurchase.total_cost.toLocaleString('id-ID')}) sebagai ${nextStatusLabel} · ${sourceLabel}${payerDetail}.`,
        targetPage: 'purchasing',
        targetRoles: ['owner', 'manager'],
        senderName: input.actor.name,
      });

      return { ok: true, purchase: updatedPurchase };
    },
    [appendFinanceActivityLog, purchases, pushOperationalNotification]
  );

  const deletePurchase = useCallback(
    async (input: {
      purchaseId: string;
      actor: FinanceAuditActor;
      enableSupabaseSync?: boolean;
    }): Promise<{ ok: boolean; error?: string }> => {
      if (!canDeleteFinanceRecords(input.actor.role)) {
        return {
          ok: false,
          error: 'Hanya role Owner yang diizinkan menghapus data pengeluaran keuangan.',
        };
      }

      const existing = purchases.find((p) => p.id === input.purchaseId);
      if (!existing) {
        return { ok: false, error: 'Data pengeluaran tidak ditemukan.' };
      }

      setPurchases((prev) => prev.filter((p) => p.id !== existing.id));

      const nowIso = new Date().toISOString();
      const { updatedInventory, touchedIds } = reversePurchaseFromInventory(
        inventory,
        existing,
        nowIso
      );
      const updatedInventoryItems =
        touchedIds.length > 0
          ? updatedInventory.filter((inv) => touchedIds.includes(inv.id))
          : [];
      if (touchedIds.length > 0) {
        setInventory(updatedInventory);
      }

      if (input.enableSupabaseSync) {
        await deletePurchaseFromSupabase({
          purchaseId: existing.id,
          invoiceNumber: existing.invoice_number,
          updatedInventoryItems,
          enableSupabaseSync: true,
        });
      }

      const itemSummary = existing.items
        .map((it) => `${it.item_name} (${it.quantity} ${it.unit})`)
        .join(', ');
      const logEntry = createFinanceActivityLogEntry({
        action: 'delete',
        targetType: 'expense',
        recordId: existing.id,
        referenceNumber: existing.invoice_number,
        recordTitle: `${existing.supplier_name} · ${getExpenseCategoryLabel(existing.expense_category)}`,
        amountBefore: existing.total_cost,
        summary: `Menghapus pengeluaran ${existing.invoice_number}${itemSummary ? ` (${itemSummary})` : ''}${touchedIds.length > 0 ? ' · Stok inventori terkait disesuaikan.' : '.'}`,
        actor: input.actor,
        createdAt: nowIso,
      });
      appendFinanceActivityLog(logEntry);

      pushOperationalNotification({
        type: 'purchase',
        title: `Data Pengeluaran Dihapus · ${existing.invoice_number}`,
        message: `${input.actor.name} (Owner) menghapus pengeluaran ${existing.supplier_name} senilai Rp ${existing.total_cost.toLocaleString('id-ID')}.`,
        targetPage: 'purchasing',
        targetRoles: ['owner', 'manager'],
        senderName: input.actor.name,
      });

      return { ok: true };
    },
    [appendFinanceActivityLog, inventory, purchases, pushOperationalNotification]
  );

  const addFinanceIncome = useCallback(
    async (input: {
      category: FinanceIncomeCategoryId;
      source_name: string;
      reference_number?: string;
      amount: number;
      payment_method: ExpensePaymentMethod;
      notes?: string;
      recorded_by_name: string;
      income_date?: string;
    }): Promise<FinanceIncomeRecord> => {
      const now = new Date();
      const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(
        now.getDate()
      ).padStart(2, '0')}`;
      const record: FinanceIncomeRecord = {
        id: `inc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        category: input.category,
        source_name: input.source_name.trim() || 'Pemasukan Non-Penjualan',
        reference_number:
          input.reference_number?.trim() ||
          `INC-${stamp}-${String(Math.floor(100 + Math.random() * 900))}`,
        amount: Math.max(0, Math.round(Number(input.amount) || 0)),
        payment_method: input.payment_method,
        notes: input.notes?.trim() || undefined,
        recorded_by_name: input.recorded_by_name,
        income_date: input.income_date ? new Date(input.income_date).toISOString() : now.toISOString(),
      };

      // Simpan ke Supabase lebih dulu agar ID database (uuid) yang dipakai. Kalau
      // offline / tabel belum dibuat, tetap tersimpan lokal tanpa kehilangan input.
      const sync = await insertFinanceIncomeToSupabase(record);
      const savedRecord: FinanceIncomeRecord =
        sync.synced && sync.id && isUuid(sync.id) ? { ...record, id: sync.id } : record;

      setFinanceIncomes((prev) => {
        const next = [savedRecord, ...prev];
        persistFinanceIncomes(next);
        return next;
      });
      return savedRecord;
    },
    [persistFinanceIncomes]
  );

  const updateFinanceIncome = useCallback(
    async (input: {
      incomeId: string;
      patch: {
        category: FinanceIncomeCategoryId;
        source_name: string;
        reference_number: string;
        amount: number;
        payment_method: ExpensePaymentMethod;
        notes?: string;
        income_date: string;
      };
      actor: FinanceAuditActor;
    }): Promise<{ ok: boolean; income?: FinanceIncomeRecord; error?: string }> => {
      if (!canEditFinanceRecords(input.actor.role)) {
        return {
          ok: false,
          error: 'Hanya role Owner yang diizinkan mengedit data pemasukan keuangan.',
        };
      }

      const existing = financeIncomes.find((inc) => inc.id === input.incomeId);
      if (!existing) {
        return { ok: false, error: 'Data pemasukan tidak ditemukan.' };
      }

      const nextReference = input.patch.reference_number.trim() || existing.reference_number;
      const normalizedNextReference = nextReference.trim().toUpperCase();
      if (normalizedNextReference) {
        const duplicateReference = financeIncomes.find(
          (inc) =>
            inc.id !== existing.id &&
            inc.reference_number.trim().toUpperCase() === normalizedNextReference
        );
        if (duplicateReference) {
          return {
            ok: false,
            error: `Nomor referensi "${nextReference.trim()}" sudah dipakai pemasukan lain. Gunakan nomor referensi yang berbeda.`,
          };
        }
      }

      const updated: FinanceIncomeRecord = {
        ...existing,
        category: input.patch.category,
        source_name: input.patch.source_name.trim() || existing.source_name,
        reference_number: nextReference,
        amount: Math.max(0, Math.round(Number(input.patch.amount) || 0)),
        payment_method: input.patch.payment_method,
        notes: input.patch.notes?.trim() || undefined,
        income_date: input.patch.income_date
          ? new Date(input.patch.income_date).toISOString()
          : existing.income_date,
      };

      await updateFinanceIncomeInSupabase(updated);

      setFinanceIncomes((prev) => {
        const next = prev
          .map((item) => (item.id === existing.id ? updated : item))
          .sort(
            (a, b) => new Date(b.income_date).getTime() - new Date(a.income_date).getTime()
          );
        persistFinanceIncomes(next);
        return next;
      });

      const summary = buildIncomeEditSummary(existing, updated);
      const logEntry = createFinanceActivityLogEntry({
        action: 'edit',
        targetType: 'income',
        recordId: updated.id,
        referenceNumber: updated.reference_number,
        recordTitle: `${updated.source_name} · ${getFinanceIncomeCategoryLabel(updated.category)}`,
        amountBefore: existing.amount,
        amountAfter: updated.amount,
        summary,
        actor: input.actor,
      });
      appendFinanceActivityLog(logEntry);

      pushOperationalNotification({
        type: 'purchase',
        title: `Data Pemasukan Diedit · ${updated.reference_number}`,
        message: `${input.actor.name} (Owner) mengedit pemasukan ${updated.source_name}: ${summary}.`,
        targetPage: 'purchasing',
        targetRoles: ['owner', 'manager'],
        senderName: input.actor.name,
      });

      return { ok: true, income: updated };
    },
    [appendFinanceActivityLog, financeIncomes, persistFinanceIncomes, pushOperationalNotification]
  );

  const deleteFinanceIncome = useCallback(
    async (incomeId: string, actor: FinanceAuditActor): Promise<{ ok: boolean; error?: string }> => {
      if (!canDeleteFinanceRecords(actor.role)) {
        return {
          ok: false,
          error: 'Hanya role Owner yang diizinkan menghapus data pemasukan keuangan.',
        };
      }

      const existing = financeIncomes.find((item) => item.id === incomeId);
      if (!existing) {
        return { ok: false, error: 'Data pemasukan tidak ditemukan.' };
      }

      await deleteFinanceIncomeFromSupabase(incomeId);

      setFinanceIncomes((prev) => {
        const next = prev.filter((item) => item.id !== incomeId);
        persistFinanceIncomes(next);
        return next;
      });

      const logEntry = createFinanceActivityLogEntry({
        action: 'delete',
        targetType: 'income',
        recordId: existing.id,
        referenceNumber: existing.reference_number,
        recordTitle: `${existing.source_name} · ${getFinanceIncomeCategoryLabel(existing.category)}`,
        amountBefore: existing.amount,
        summary: `Menghapus pemasukan ${getFinanceIncomeCategoryLabel(existing.category)} dari ${existing.source_name} (${existing.reference_number}).`,
        actor,
      });
      appendFinanceActivityLog(logEntry);

      pushOperationalNotification({
        type: 'purchase',
        title: `Data Pemasukan Dihapus · ${existing.reference_number}`,
        message: `${actor.name} (Owner) menghapus pemasukan ${existing.source_name} senilai Rp ${existing.amount.toLocaleString('id-ID')}.`,
        targetPage: 'purchasing',
        targetRoles: ['owner', 'manager'],
        senderName: actor.name,
      });

      return { ok: true };
    },
    [appendFinanceActivityLog, financeIncomes, persistFinanceIncomes, pushOperationalNotification]
  );

  const importOrdersBulk = useCallback(
    async (
      importedOrders: OrderRecord[],
      options?: { enableSupabaseSync?: boolean }
    ): Promise<{ importedCount: number; skippedDuplicates: number; syncedCount: number }> => {
      const existingNums = new Set(orders.map((o) => o.order_number.trim().toUpperCase()));
      const fresh: OrderRecord[] = [];
      let skippedDuplicates = 0;

      for (const ord of importedOrders) {
        const key = ord.order_number.trim().toUpperCase();
        if (existingNums.has(key)) {
          skippedDuplicates += 1;
          continue;
        }
        existingNums.add(key);
        fresh.push(ord);
      }

      if (fresh.length === 0) {
        return { importedCount: 0, skippedDuplicates, syncedCount: 0 };
      }

      const enableSync = options?.enableSupabaseSync ?? false;
      const persistedRecords: OrderRecord[] = [];
      let syncedCount = 0;

      for (const ord of fresh) {
        if (enableSync) {
          const syncRes = await persistImportedOrderToSupabase(ord, true);
          if (syncRes.synced && syncRes.id) {
            syncedCount += 1;
            persistedRecords.push({ ...ord, id: syncRes.id, sync_status: 'synced' });
          } else {
            persistedRecords.push({ ...ord, sync_status: 'local' });
          }
        } else {
          persistedRecords.push(ord);
        }
      }

      setOrders((prev) =>
        [...persistedRecords, ...prev].sort(
          (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
        )
      );

      return {
        importedCount: persistedRecords.length,
        skippedDuplicates,
        syncedCount,
      };
    },
    [orders]
  );

  const importFinanceBulk = useCallback(
    async (input: {
      purchases: PurchaseRecord[];
      incomes: FinanceIncomeRecord[];
      newInventoryItems?: InventoryItem[];
      purchasedById: string;
      updateInventoryStock?: boolean;
      enableSupabaseSync?: boolean;
    }): Promise<{
      importedPurchasesCount: number;
      importedIncomesCount: number;
      skippedDuplicateInvoices: number;
      skippedDuplicateIncomes: number;
      syncedPurchasesCount: number;
      createdInventoryCount: number;
      updatedInventoryCount: number;
      supabaseError?: string;
    }> => {
      const existingInvoices = new Set(
        purchases.map((p) => p.invoice_number.trim().toUpperCase())
      );
      const existingIncomeRefs = new Set(
        financeIncomes.map((inc) => inc.reference_number.trim().toUpperCase())
      );

      const freshPurchases: PurchaseRecord[] = [];
      let skippedDuplicateInvoices = 0;
      for (const p of input.purchases) {
        const key = p.invoice_number.trim().toUpperCase();
        if (existingInvoices.has(key)) {
          skippedDuplicateInvoices += 1;
          continue;
        }
        existingInvoices.add(key);
        freshPurchases.push(p);
      }

      const freshIncomes: FinanceIncomeRecord[] = [];
      let skippedDuplicateIncomes = 0;
      for (const inc of input.incomes) {
        const key = inc.reference_number.trim().toUpperCase();
        if (existingIncomeRefs.has(key)) {
          skippedDuplicateIncomes += 1;
          continue;
        }
        existingIncomeRefs.add(key);
        freshIncomes.push(inc);
      }

      const enableSync = input.enableSupabaseSync ?? false;
      const shouldSyncInventory = input.updateInventoryStock !== false;
      const referencedIdsInFreshPurchases = new Set(
        freshPurchases.flatMap((p) =>
          p.items
            .map((it) => it.inventory_item_id)
            .filter((id): id is string => Boolean(id))
        )
      );

      // Register newly discovered Bahan Baku, Kemasan & Perlengkapan, and Asset items into Inventory
      let rollingInventory = inventory;
      const existingInvLowerNames = new Map(
        inventory.map((inv) => [inv.name.trim().toLowerCase(), inv])
      );
      const idRemap = new Map<string, string>();
      const newlyAddedItems: InventoryItem[] = [];
      let firstSupabaseError: string | undefined;

      if (shouldSyncInventory && (input.newInventoryItems?.length ?? 0) > 0) {
        for (const candidate of input.newInventoryItems ?? []) {
          if (!referencedIdsInFreshPurchases.has(candidate.id)) continue;
          const lowerName = candidate.name.trim().toLowerCase();
          const alreadyExists = existingInvLowerNames.get(lowerName);
          if (alreadyExists) {
            idRemap.set(candidate.id, alreadyExists.id);
            continue;
          }

          let finalItem = candidate;
          if (enableSync) {
            const upsertRes = await upsertInventoryItemToSupabase(candidate, true, true);
            if (upsertRes.synced && upsertRes.id) {
              idRemap.set(candidate.id, upsertRes.id);
              finalItem = { ...candidate, id: upsertRes.id };
            } else if (!upsertRes.synced && upsertRes.error && !firstSupabaseError) {
              firstSupabaseError = upsertRes.error;
            }
          }
          existingInvLowerNames.set(lowerName, finalItem);
          newlyAddedItems.push(finalItem);
        }

        if (newlyAddedItems.length > 0) {
          rollingInventory = mergeInventoryWithNewItems(rollingInventory, newlyAddedItems);
        }
      }

      // Apply remapped inventory IDs to fresh purchases and process chronologically (oldest -> newest)
      // so stock accumulates cleanly and last_purchase_price always reflects the newest invoice.
      const remappedChronologicalPurchases = freshPurchases
        .map((purchase) =>
          idRemap.size === 0
            ? purchase
            : {
                ...purchase,
                items: purchase.items.map((item) =>
                  item.inventory_item_id && idRemap.has(item.inventory_item_id)
                    ? { ...item, inventory_item_id: idRemap.get(item.inventory_item_id)! }
                    : item
                ),
              }
        )
        .sort(
          (a, b) => new Date(a.purchase_date).getTime() - new Date(b.purchase_date).getTime()
        );

      const persistedPurchases: PurchaseRecord[] = [];
      const updatedExistingIds = new Set<string>();
      const newCreatedIdSet = new Set(newlyAddedItems.map((i) => i.id));
      let syncedPurchasesCount = 0;

      for (const purchase of remappedChronologicalPurchases) {
        savePurchaseMetaEntry(purchase);
        let updatedInvForPurchase: InventoryItem[] = [];
        if (shouldSyncInventory) {
          const touchedIds = new Set(
            purchase.items
              .map((i) => i.inventory_item_id)
              .filter((id): id is string => Boolean(id))
          );
          if (touchedIds.size > 0) {
            rollingInventory = applyPurchaseToInventory(
              rollingInventory,
              purchase.items,
              purchase.purchase_date
            );
            updatedInvForPurchase = rollingInventory.filter((inv) => touchedIds.has(inv.id));
            for (const tid of touchedIds) {
              if (!newCreatedIdSet.has(tid)) {
                updatedExistingIds.add(tid);
              }
            }
          }
        }

        if (enableSync) {
          const syncRes = await persistPurchaseToSupabase({
            purchase,
            purchasedById: input.purchasedById,
            updatedInventoryItems: updatedInvForPurchase,
            enableSupabaseSync: true,
          });
          if (syncRes.synced && syncRes.id) {
            syncedPurchasesCount += 1;
            const syncedRec = { ...purchase, id: syncRes.id };
            savePurchaseMetaEntry(syncedRec, {
              fallbackOnly: Boolean(syncRes.usedCoreFallback),
            });
            persistedPurchases.push(syncedRec);
          } else {
            savePurchaseMetaEntry(purchase, { fallbackOnly: true });
            if (!syncRes.synced && syncRes.error && !firstSupabaseError) {
              firstSupabaseError = syncRes.error;
            }
            persistedPurchases.push(purchase);
          }
        } else {
          persistedPurchases.push(purchase);
        }
      }

      if (shouldSyncInventory && rollingInventory !== inventory) {
        setInventory(rollingInventory);
      }

      if (persistedPurchases.length > 0) {
        setPurchases((prev) =>
          [...persistedPurchases, ...prev].sort(
            (a, b) => new Date(b.purchase_date).getTime() - new Date(a.purchase_date).getTime()
          )
        );
      }

      if (freshIncomes.length > 0) {
        setFinanceIncomes((prev) => {
          const next = [...freshIncomes, ...prev].sort(
            (a, b) => new Date(b.income_date).getTime() - new Date(a.income_date).getTime()
          );
          persistFinanceIncomes(next);
          return next;
        });
      }

      return {
        importedPurchasesCount: persistedPurchases.length,
        importedIncomesCount: freshIncomes.length,
        skippedDuplicateInvoices,
        skippedDuplicateIncomes,
        syncedPurchasesCount,
        createdInventoryCount: newlyAddedItems.length,
        updatedInventoryCount: updatedExistingIds.size,
        supabaseError: firstSupabaseError,
      };
    },
    [financeIncomes, inventory, persistFinanceIncomes, purchases]
  );

  const [financeInventorySyncError, setFinanceInventorySyncError] = useState<string | null>(null);

  const unlinkedFinanceInventorySummary = useMemo(
    () => findUnlinkedInventoryPurchaseLines(purchases, inventory),
    [purchases, inventory]
  );

  const syncPurchasesToInventory = useCallback(
    async (options?: { enableSupabaseSync?: boolean }) => {
      const enableSync = options?.enableSupabaseSync ?? false;
      const result = reconcilePurchasesToInventory(purchases, inventory);

      if (result.linkedLinesCount === 0) {
        setFinanceInventorySyncError(null);
        return {
          createdCount: 0,
          updatedCount: 0,
          linkedLinesCount: 0,
          touchedPurchasesCount: 0,
          syncedToSupabase: true,
        };
      }

      const tempIdToUuid = new Map<string, string>();
      let firstSupabaseError: string | undefined;

      if (enableSync) {
        for (const item of result.createdItems) {
          const upsertRes = await upsertInventoryItemToSupabase(item, true, true);
          if (upsertRes.synced && upsertRes.id) {
            tempIdToUuid.set(item.id, upsertRes.id);
          } else if (!upsertRes.synced && upsertRes.error && !firstSupabaseError) {
            firstSupabaseError = upsertRes.error;
          }
        }

        for (const item of result.updatedExistingItems) {
          const updateRes = await upsertInventoryItemToSupabase(item, false, true);
          if (!updateRes.synced && updateRes.error && !firstSupabaseError) {
            firstSupabaseError = updateRes.error;
          }
        }
      }

      const remappedInventory =
        tempIdToUuid.size === 0
          ? result.nextInventory
          : result.nextInventory.map((inv) =>
              tempIdToUuid.has(inv.id) ? { ...inv, id: tempIdToUuid.get(inv.id)! } : inv
            );

      const remappedPurchases =
        tempIdToUuid.size === 0
          ? result.nextPurchases
          : result.nextPurchases.map((purchase) => ({
              ...purchase,
              items: purchase.items.map((line) =>
                line.inventory_item_id && tempIdToUuid.has(line.inventory_item_id)
                  ? { ...line, inventory_item_id: tempIdToUuid.get(line.inventory_item_id)! }
                  : line
              ),
            }));

      const remappedLinkedUpdates = result.linkedUpdates.map((upd) => ({
        purchaseId: upd.purchaseId,
        purchaseItemId: upd.purchaseItemId,
        itemName: upd.itemName,
        inventoryItemId: tempIdToUuid.get(upd.inventoryItemId) ?? upd.inventoryItemId,
      }));

      if (enableSync) {
        const linkRes = await linkPurchaseItemsToInventoryInSupabase(remappedLinkedUpdates, true);
        if (!linkRes.synced && linkRes.error && !firstSupabaseError) {
          firstSupabaseError = linkRes.error;
        }
      }

      setInventory(remappedInventory);
      setPurchases(remappedPurchases);
      setFinanceInventorySyncError(enableSync && firstSupabaseError ? firstSupabaseError : null);

      return {
        createdCount: result.createdItems.length,
        updatedCount: result.updatedExistingItems.length,
        linkedLinesCount: result.linkedLinesCount,
        touchedPurchasesCount: result.touchedPurchasesCount,
        syncedToSupabase: !enableSync || !firstSupabaseError,
        supabaseError: firstSupabaseError,
      };
    },
    [inventory, purchases]
  );

  const applyPurchaseUnitConversions = useCallback(
    async (input: {
      decisions: PurchaseUnitConversionDecision[];
      enableSupabaseSync?: boolean;
    }) => {
      const enableSync = input.enableSupabaseSync ?? false;
      const nowIso = new Date().toISOString();
      const result = applyUnitConversionsToPurchasesAndInventory(
        purchases,
        inventory,
        input.decisions,
        nowIso
      );

      if (result.appliedLinesCount === 0) {
        return {
          appliedLinesCount: 0,
          touchedPurchasesCount: 0,
          touchedInventoryCount: 0,
          syncedToSupabase: true,
        };
      }

      const touchedPurchaseSet = new Set(result.touchedPurchaseIds);
      const touchedInventorySet = new Set(result.touchedInventoryIds);

      for (const p of result.nextPurchases) {
        if (touchedPurchaseSet.has(p.id)) {
          savePurchaseMetaEntry(p);
        }
      }

      setInventory(result.nextInventory);
      setPurchases(result.nextPurchases);

      let firstSupabaseError: string | undefined;
      if (enableSync) {
        const touchedInvItems = result.nextInventory.filter((inv) =>
          touchedInventorySet.has(inv.id)
        );
        for (const inv of touchedInvItems) {
          const invRes = await upsertInventoryItemToSupabase(inv, false, true);
          if (!invRes.synced && invRes.error && !firstSupabaseError) {
            firstSupabaseError = invRes.error;
          }
        }

        const touchedPurchases = result.nextPurchases.filter((p) =>
          touchedPurchaseSet.has(p.id)
        );
        for (const p of touchedPurchases) {
          const purRes = await updatePurchaseInSupabase({
            purchase: p,
            updatedInventoryItems: [],
            enableSupabaseSync: true,
          });
          if (!purRes.synced && purRes.error && !firstSupabaseError) {
            firstSupabaseError = purRes.error;
          }
        }
      }

      return {
        appliedLinesCount: result.appliedLinesCount,
        touchedPurchasesCount: result.touchedPurchaseIds.length,
        touchedInventoryCount: result.touchedInventoryIds.length,
        syncedToSupabase: !enableSync || !firstSupabaseError,
        supabaseError: firstSupabaseError,
      };
    },
    [inventory, purchases]
  );

  const submitStockOpname = useCallback(
    async (input: {
      scheduleId: string | null;
      scheduleTitle: string;
      performedById: string;
      performedByName: string;
      notes: string;
      counts: Array<{ inventoryItemId: string; actualStock: number; reason?: string }>;
      enableSupabaseSync?: boolean;
    }): Promise<SubmitStockOpnameResult> => {
      const nowIso = new Date().toISOString();
      const countMap = new Map(input.counts.map((c) => [c.inventoryItemId, c]));
      const details: StockOpnameDetailItem[] = [];

      const nextInventory = inventory.map((inv) => {
        const entry = countMap.get(inv.id);
        if (!entry) return inv;
        const variance = calculateOpnameVariance(inv.current_stock, entry.actualStock);
        details.push({
          inventory_item_id: inv.id,
          item_name: inv.name,
          sku: inv.sku,
          unit: inv.unit,
          system_stock: inv.current_stock,
          actual_stock: entry.actualStock,
          variance,
          unit_price: inv.last_purchase_price,
          reason: entry.reason?.trim() || undefined,
        });
        return {
          ...inv,
          current_stock: entry.actualStock,
          updated_at: nowIso,
        };
      });

      const discrepancyCount = details.filter((d) => d.variance !== 0).length;
      const cleanNotes =
        input.notes.trim() || 'Stock opname selesai dan stok sistem telah disesuaikan.';

      setInventory(nextInventory);

      if (input.scheduleId) {
        setOpnameSchedules((prev) =>
          prev.map((sch) =>
            sch.id === input.scheduleId
              ? { ...sch, is_due_now: false, last_completed_at: nowIso }
              : sch
          )
        );
      }

      const baseLog: StockOpnameLog = {
        id: `oplog-${Date.now()}`,
        schedule_id: input.scheduleId,
        schedule_title: input.scheduleTitle,
        performed_by_name: input.performedByName,
        notes: cleanNotes,
        total_items_checked: details.length,
        discrepancy_count: discrepancyCount,
        completed_at: nowIso,
        details,
      };

      const syncStatus = await persistStockOpnameToSupabase({
        log: baseLog,
        performedById: input.performedById,
        details,
        enableSupabaseSync: input.enableSupabaseSync ?? false,
      });

      // Trigger discrepancy summary report to Owner's WhatsApp
      let whatsappLog: WhatsAppLogEntry | null = null;
      if (settings.whatsappOwnerPhone.trim()) {
        whatsappLog = await sendWhatsAppMessage({
          eventType: 'opname_report',
          targets: [settings.whatsappOwnerPhone],
          data: buildOpnameReportPayload({
            scheduleTitle: input.scheduleTitle,
            performedBy: input.performedByName,
            totalItemsChecked: details.length,
            discrepancyCount,
            notes: cleanNotes,
            details,
          }),
          enableSupabaseSync: input.enableSupabaseSync ?? false,
        });
      }

      const finalLog: StockOpnameLog = {
        ...baseLog,
        id: syncStatus.synced && syncStatus.id ? syncStatus.id : baseLog.id,
        whatsapp_sent: whatsappLog?.status === 'sent',
      };
      setOpnameLogs((prev) => [finalLog, ...prev]);

      return { log: finalLog, whatsappLog, syncStatus };
    },
    [inventory, settings.whatsappOwnerPhone, sendWhatsAppMessage]
  );

  const addOpnameSchedule = useCallback(
    async (input: {
      title: string;
      frequency: OpnameFrequency;
      execution_time: string;
      day_of_week?: number;
      day_of_month?: number;
      target_category: ItemCategoryType | 'all';
      enableSupabaseSync?: boolean;
    }): Promise<StockOpnameSchedule> => {
      const created: StockOpnameSchedule = {
        id: `sch-${Date.now()}`,
        title: input.title.trim(),
        frequency: input.frequency,
        execution_time: input.execution_time,
        day_of_week: input.frequency === 'weekly' ? input.day_of_week ?? 1 : undefined,
        day_of_month: input.frequency === 'monthly' ? input.day_of_month ?? 1 : undefined,
        target_category: input.target_category,
        is_active: true,
        is_due_now: false,
      };
      setOpnameSchedules((prev) => [created, ...prev]);
      setWatcherNow(new Date());
      const sync = await upsertOpnameScheduleToSupabase(
        created,
        true,
        input.enableSupabaseSync ?? false
      );
      if (sync.synced && sync.id) {
        const persisted = { ...created, id: sync.id };
        setOpnameSchedules((prev) => prev.map((s) => (s.id === created.id ? persisted : s)));
        return persisted;
      }
      return created;
    },
    []
  );

  const toggleOpnameSchedule = useCallback(
    async (scheduleId: string, enableSupabaseSync = false): Promise<void> => {
      const target = opnameSchedules.find((s) => s.id === scheduleId);
      if (!target) return;
      const updated: StockOpnameSchedule = { ...target, is_active: !target.is_active };
      setOpnameSchedules((prev) => prev.map((sch) => (sch.id === scheduleId ? updated : sch)));
      await upsertOpnameScheduleToSupabase(updated, false, enableSupabaseSync);
    },
    [opnameSchedules]
  );

  const deleteOpnameSchedule = useCallback(
    async (scheduleId: string, enableSupabaseSync = false): Promise<void> => {
      setOpnameSchedules((prev) => prev.filter((sch) => sch.id !== scheduleId));
      await deleteOpnameScheduleFromSupabase(scheduleId, enableSupabaseSync);
    },
    []
  );

  // P1-6: Never persist sensitive fields (password_hash, monthly_salary, emergency_contact) to localStorage
  const persistEmployees = useCallback((next: UserProfile[]) => {
    try {
      const sanitized = next.map((emp) => sanitizeEmployeeForLocalCache(emp));
      window.localStorage.setItem(EMPLOYEES_STORAGE_KEY, JSON.stringify(sanitized));
    } catch {
      // Ignore storage quota errors
    }
  }, []);

  // Hydrate ALL operational tables + employees from Supabase when either Supabase Auth OR Username session is active
  const refreshAllFromSupabase = useCallback(async () => {
    if (!supabase) return;
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session && !getAppSessionToken()) {
        // No authenticated session: still hydrate the public catalog so menu
        // prices/photos are never frozen to a stale local snapshot.
        const catalog = await fetchMenuCatalogFromSupabase();
        if (catalog?.categories && catalog.categories.length > 0) {
          setCategories(ensureAllCategoryTab(catalog.categories));
        }
        if (catalog?.menus && inFlightMenuWritesRef.current === 0) {
          const nextMenus = applyBundleMetaToMenus(catalog.menus);
          if (catalog.recipesHydrated === false) {
            setMenus((prev) => {
              const prevRecipesByMenuId = new Map(prev.map((m) => [m.id, m.recipes]));
              const mergedMenus = nextMenus.map((m) => ({
                ...m,
                recipes: prevRecipesByMenuId.get(m.id) ?? m.recipes,
              }));
              persistMenusToStorage(mergedMenus);
              return mergedMenus;
            });
          } else {
            persistMenusToStorage(nextMenus);
            setMenus(nextMenus);
          }
        }
        return;
      }

      const [hydrated, empRpcRes] = await Promise.all([
        hydrateAllTablesFromSupabase(INITIAL_SETTINGS),
        supabase.rpc('get_all_employees_for_owner').then(
          (res) => res,
          () => ({ data: null, error: { message: 'RPC unavailable' } })
        ),
      ]);

      if (hydrated) {
        if (hydrated.categories && hydrated.categories.length > 0) {
          setCategories(ensureAllCategoryTab(hydrated.categories));
        }
        if (hydrated.inventory) {
          setInventory(hydrated.inventory);
          setInventoryCostAccessBlocked(Boolean(hydrated.inventoryCostAccessBlocked));
        }
        if (hydrated.inventoryPrepComponents) {
          setInventoryPrepComponents(hydrated.inventoryPrepComponents);
        }
        if (hydrated.menus && inFlightMenuWritesRef.current === 0) {
          const nextMenus = applyBundleMetaToMenus(hydrated.menus);
          if (hydrated.recipesHydrated === false) {
            setMenus((prev) => {
              const prevRecipesByMenuId = new Map(prev.map((m) => [m.id, m.recipes]));
              const mergedMenus = nextMenus.map((m) => ({
                ...m,
                recipes: prevRecipesByMenuId.get(m.id) ?? m.recipes,
              }));
              persistMenusToStorage(mergedMenus);
              return mergedMenus;
            });
          } else {
            persistMenusToStorage(nextMenus);
            setMenus(nextMenus);
          }
        }
        if (hydrated.customers) setCustomers(hydrated.customers);
        if (hydrated.orders) {
          setOrders((prev) => {
            const remoteOrders = hydrated.orders ?? [];
            const remoteIds = new Set(remoteOrders.map((o) => o.id));
            const remoteNumbers = new Set(remoteOrders.map((o) => o.order_number));
            const unsyncedLocal = prev.filter(
              (o) =>
                (o.sync_status === 'pending_sync' || o.sync_status === 'local') &&
                !remoteIds.has(o.id) &&
                !remoteNumbers.has(o.order_number)
            );
            return unsyncedLocal.length > 0 ? [...unsyncedLocal, ...remoteOrders] : remoteOrders;
          });
        }
        if (hydrated.purchases) setPurchases(applyPurchaseMeta(hydrated.purchases));
        if (hydrated.opnameSchedules) setOpnameSchedules(hydrated.opnameSchedules);
        if (hydrated.opnameLogs) setOpnameLogs(hydrated.opnameLogs);
        if (hydrated.settings) {
          setSettings((prev) => {
            const merged = { ...prev, ...hydrated.settings };
            try {
              window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(merged));
            } catch {
              // Ignore storage quota errors
            }
            return merged;
          });
        }
        if (hydrated.membershipProgram) {
          setMembershipProgram(hydrated.membershipProgram);
          try {
            window.localStorage.setItem(
              MEMBERSHIP_PROGRAM_STORAGE_KEY,
              JSON.stringify(hydrated.membershipProgram)
            );
          } catch {
            // Ignore storage quota errors
          }
        }
        if (hydrated.redemptionLogs) setRedemptionLogs(hydrated.redemptionLogs);
        if (hydrated.storeVideos) {
          setStoreVideos(hydrated.storeVideos);
          persistVideos(hydrated.storeVideos);
        }
        if (hydrated.vouchers) {
          setVouchers(hydrated.vouchers);
          persistVouchers(hydrated.vouchers);
        }
        if (hydrated.vendors) {
          setVendors(hydrated.vendors);
          persistVendors(hydrated.vendors);
        }
        if (hydrated.restockRequests) {
          setRestockRequests(hydrated.restockRequests);
          persistRestockRequests(hydrated.restockRequests);
        }
        if (hydrated.customNotifications) {
          setCustomNotifications(hydrated.customNotifications);
          persistOpsNotifications(hydrated.customNotifications);
        }
        if (hydrated.whatsappLogs) {
          setWhatsappLogs(hydrated.whatsappLogs);
        }
        if (hydrated.loginAuditLogs) {
          setUsernameLoginLogs(hydrated.loginAuditLogs);
        }
        if (hydrated.cashierShifts) {
          setCashierShifts(hydrated.cashierShifts);
          persistCashierShifts(hydrated.cashierShifts);
        }
        if (hydrated.pettyCashTransactions) {
          setPettyCashTransactions(hydrated.pettyCashTransactions);
          persistPettyCashTransactions(hydrated.pettyCashTransactions);
        }
        if (hydrated.pettyCashWeeklyBudgets) {
          setPettyCashWeeklyBudgets(hydrated.pettyCashWeeklyBudgets);
          persistPettyCashBudgets(hydrated.pettyCashWeeklyBudgets);
        }
        if (hydrated.financeIncomes) {
          setFinanceIncomes((prev) => {
            const remoteIncomes = hydrated.financeIncomes ?? [];
            const remoteRefs = new Set(
              remoteIncomes.map((inc) => inc.reference_number.trim().toUpperCase())
            );
            // Jangan buang pemasukan lama yang masih hanya tersimpan di perangkat ini.
            // Data ber-uuid yang tidak ada di remote berarti sudah dihapus di perangkat lain.
            const localOnly = prev.filter(
              (inc) => !isUuid(inc.id) && !remoteRefs.has(inc.reference_number.trim().toUpperCase())
            );
            const merged = [...remoteIncomes, ...localOnly].sort(
              (a, b) => new Date(b.income_date).getTime() - new Date(a.income_date).getTime()
            );
            persistFinanceIncomes(merged);
            return merged;
          });
        }
        if (hydrated.employeeShiftSchedules) {
          setEmployeeShiftSchedules(hydrated.employeeShiftSchedules);
          persistEmployeeShiftSchedules(hydrated.employeeShiftSchedules);
        }
        if (hydrated.employeeAllowanceQuotas) {
          setEmployeeAllowanceQuotas((prev) => {
            const merged = { ...prev, ...hydrated.employeeAllowanceQuotas };
            persistEmployeeAllowanceQuotas(merged);
            return merged;
          });
        }
        if (hydrated.employeeAllowances) {
          setEmployeeAllowances(hydrated.employeeAllowances);
          persistEmployeeAllowances(hydrated.employeeAllowances);
        }
        if (hydrated.shiftCalibrations) {
          setShiftCalibrations(hydrated.shiftCalibrations);
          persistShiftCalibrations(hydrated.shiftCalibrations);
        }
      }

      // Extract employees from SECURITY DEFINER RPC first (works for both Google OAuth & Username sessions).
      // Only fall back to direct table select when RPC returned no data AND a Supabase Auth session exists,
      // preventing unnecessary HTTP 401 console errors on strict RLS / username sessions.
      let remoteEmployeeRows: Array<Record<string, unknown>> | null = null;
      let empFallbackError: string | null = null;
      const rpcPayload = empRpcRes?.data as
        | { ok?: boolean; employees?: Array<Record<string, unknown>> }
        | null;
      if (!empRpcRes?.error && rpcPayload?.ok && Array.isArray(rpcPayload.employees)) {
        remoteEmployeeRows = rpcPayload.employees;
      } else if (session) {
        const empTableRes = await supabase
          .from('employees')
          .select(EMPLOYEE_SAFE_COLUMNS)
          .order('created_at', { ascending: true });
        if (!empTableRes.error && Array.isArray(empTableRes.data) && empTableRes.data.length > 0) {
          remoteEmployeeRows = empTableRes.data as Array<Record<string, unknown>>;
        } else if (empTableRes.error) {
          empFallbackError = empTableRes.error.message;
        }
      }

      if (remoteEmployeeRows && remoteEmployeeRows.length > 0) {
        const mapped: UserProfile[] = remoteEmployeeRows.map((row) => {
          const name = String(row.full_name || 'Karyawan');
          const initials = name
            .split(/\s+/)
            .map((p: string) => p[0])
            .join('')
            .slice(0, 2)
            .toUpperCase();
          return {
            id: String(row.id),
            full_name: name,
            email: String(row.email || ''),
            username: row.username ? normalizeUsername(String(row.username)) : undefined,
            has_password: Boolean(row.has_password || row.password_hash),
            role: normalizeEmployeeRole(row.role),
            phone_number: String(row.phone_number || '-'),
            avatar_initials: initials || 'ST',
            is_active: row.is_active !== false,
            shift: row.shift ? String(row.shift) : undefined,
            position: row.position ? String(row.position) : undefined,
            employment_status: (row.employment_status as EmploymentStatus) || 'Tetap',
            monthly_salary: Number(row.monthly_salary) || 0,
            join_date: row.join_date ? String(row.join_date) : undefined,
            emergency_contact: row.emergency_contact ? String(row.emergency_contact) : '',
            notes: row.notes ? String(row.notes) : '',
            created_at: String(row.created_at || new Date().toISOString()),
          };
        });

        setEmployees((prev) => {
          const merged = mapped.map((remote) => {
            const localMatch = prev.find(
              (item) => item.email.trim().toLowerCase() === remote.email.trim().toLowerCase()
            );
            return {
              ...remote,
              password_hash: localMatch?.password_hash,
              has_password: remote.has_password || Boolean(localMatch?.password_hash),
            };
          });
          persistEmployees(merged);
          return merged;
        });
        setEmployeesSyncStatus('synced');
        setEmployeesSyncError(null);
      } else if (empFallbackError) {
        setEmployeesSyncStatus('error');
        setEmployeesSyncError(empFallbackError);
      }
    } catch {
      // Keep local state intact if remote tables are not yet created
    }
  }, [
    persistEmployees,
    persistVideos,
    persistVouchers,
    persistVendors,
    persistRestockRequests,
    persistOpsNotifications,
    persistCashierShifts,
    persistPettyCashTransactions,
    persistPettyCashBudgets,
    persistEmployeeShiftSchedules,
    persistEmployeeAllowanceQuotas,
    persistEmployeeAllowances,
    persistShiftCalibrations,
  ]);
  
  useEffect(() => {
    if (!supabase) return;
    void refreshAllFromSupabase();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session) {
        void refreshAllFromSupabase();
      }
    });

    return () => {
      subscription.unsubscribe();
    };
  }, [refreshAllFromSupabase]);

  const syncEmployeeToSupabase = useCallback(
    async (
      employee: UserProfile,
      previousEmail?: string
    ): Promise<{ ok: boolean; id?: string; error?: string }> => {
      if (!supabase) return { ok: true };
      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();
        if (!session && !getAppSessionToken()) {
          return {
            ok: false,
            error: 'Sesi Supabase belum aktif. Silakan masuk ulang agar perubahan tersimpan ke database.',
          };
        }

        const cleanEmail = employee.email.trim().toLowerCase();
        const cleanPrevEmail = previousEmail ? previousEmail.trim().toLowerCase() : null;
        const cleanUsername = employee.username ? normalizeUsername(employee.username) : null;

        // 1. Prefer SECURITY DEFINER RPC (works for both Google OAuth & Username sessions cleanly)
        const rpcRes = await supabase.rpc('upsert_employee_by_owner', {
          p_id: isUuid(employee.id) ? employee.id : null,
          p_previous_email: cleanPrevEmail,
          p_full_name: employee.full_name,
          p_email: cleanEmail,
          p_username: cleanUsername,
          p_role: employee.role,
          p_phone_number: employee.phone_number,
          p_is_active: employee.is_active,
          p_shift: employee.shift ?? 'Shift Pagi (07:00 - 15:00)',
          p_position: employee.position ?? 'Barista & Kasir',
          p_employment_status: employee.employment_status ?? 'Kontrak',
          p_monthly_salary: employee.monthly_salary ?? 0,
          p_join_date: employee.join_date || new Date().toISOString().slice(0, 10),
          p_emergency_contact: employee.emergency_contact ?? '',
          p_notes: employee.notes ?? '',
        });

        if (!rpcRes.error && rpcRes.data && typeof rpcRes.data === 'object') {
          const payload = rpcRes.data as {
            ok?: boolean;
            error?: string;
            employee?: { id?: string };
          };
          if (payload.ok) {
            return { ok: true, id: payload.employee?.id ? String(payload.employee.id) : undefined };
          }
          return {
            ok: false,
            error: payload.error || 'Gagal menyimpan data karyawan ke Supabase.',
          };
        }

        // 2. Fallback to direct table update / upsert (when RPC is not yet installed in SQL Editor)
        const rowPayload = {
          full_name: employee.full_name,
          email: cleanEmail,
          username: cleanUsername,
          role: employee.role,
          phone_number: employee.phone_number,
          is_active: employee.is_active,
          shift: employee.shift ?? null,
          position: employee.position ?? null,
          employment_status: employee.employment_status ?? null,
          monthly_salary: employee.monthly_salary ?? 0,
          join_date: employee.join_date || null,
          emergency_contact: employee.emergency_contact ?? '',
          notes: employee.notes ?? '',
        };

        if (isUuid(employee.id)) {
          const { data, error } = await supabase
            .from('employees')
            .update(rowPayload)
            .eq('id', employee.id)
            .select('id')
            .maybeSingle();
          if (!error && data?.id) {
            return { ok: true, id: String(data.id) };
          }
        } else if (cleanPrevEmail && cleanPrevEmail !== cleanEmail) {
          const { data, error } = await supabase
            .from('employees')
            .update(rowPayload)
            .ilike('email', cleanPrevEmail)
            .select('id')
            .maybeSingle();
          if (!error && data?.id) {
            return { ok: true, id: String(data.id) };
          }
        }

        const { data, error } = await supabase
          .from('employees')
          .upsert(rowPayload, { onConflict: 'email' })
          .select('id')
          .maybeSingle();

        if (error) {
          return {
            ok: false,
            error: `Supabase menolak penyimpanan karyawan (${error.message}). Jalankan ulang file SQL supabase/schema_google_oauth_employees.sql terbaru di Supabase SQL Editor.`,
          };
        }
        return { ok: true, id: data?.id ? String(data.id) : undefined };
      } catch (err) {
        return {
          ok: false,
          error:
            err instanceof Error
              ? err.message
              : 'Gagal menyinkronkan data karyawan ke Supabase.',
        };
      }
    },
    []
  );

  const deleteEmployeeFromSupabase = useCallback(
    async (email: string): Promise<{ ok: boolean; error?: string }> => {
      if (!supabase || !email.trim()) return { ok: true };
      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();
        if (!session && !getAppSessionToken()) {
          return { ok: false, error: 'Sesi Supabase belum aktif.' };
        }

        const rpcRes = await supabase.rpc('delete_employee_by_owner', {
          p_email: email.trim().toLowerCase(),
        });
        if (!rpcRes.error && rpcRes.data && typeof rpcRes.data === 'object') {
          const payload = rpcRes.data as { ok?: boolean; error?: string };
          if (payload.ok) return { ok: true };
          return { ok: false, error: payload.error || 'Gagal menghapus karyawan di Supabase.' };
        }

        const { error } = await supabase
          .from('employees')
          .delete()
          .ilike('email', email.trim());
        if (error) {
          return { ok: false, error: error.message };
        }
        return { ok: true };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Gagal menghapus karyawan di Supabase.',
        };
      }
    },
    []
  );

  const recordUsernameLoginLog = useCallback((entry: UsernameLoginAuditLog) => {
    setUsernameLoginLogs((prev) => {
      const next = [entry, ...prev].slice(0, 50);
      try {
        window.localStorage.setItem(USERNAME_LOGIN_LOGS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage quota restrictions
      }
      return next;
    });
  }, []);

  const addEmployee = useCallback(
    async (input: {
      full_name: string;
      email: string;
      username?: string;
      password?: string;
      role: UserRole;
      phone_number: string;
      shift: string;
      position?: string;
      employment_status?: EmploymentStatus;
      monthly_salary?: number;
      join_date?: string;
      emergency_contact?: string;
      notes?: string;
    }): Promise<{ ok: boolean; error?: string; syncedToSupabase?: boolean }> => {
      const initials = input.full_name
        .trim()
        .split(/\s+/)
        .map((p) => p[0])
        .join('')
        .slice(0, 2)
        .toUpperCase();
      const normalizedUser = input.username ? normalizeUsername(input.username) : undefined;
      const trimmedPass = input.password?.trim() || '';
      const passwordHash = trimmedPass ? await hashPasswordLocal(trimmedPass) : undefined;

      const created: UserProfile = {
        id: `emp-${Date.now()}`,
        full_name: input.full_name.trim(),
        email: input.email.trim().toLowerCase(),
        username: normalizedUser || undefined,
        has_password: Boolean(passwordHash),
        password_hash: passwordHash,
        role: input.role,
        phone_number: input.phone_number.trim(),
        avatar_initials: initials || 'ST',
        is_active: true,
        shift: input.shift.trim() || 'Shift Pagi (07:00 - 15:00)',
        position: input.position?.trim() || 'Barista & Kasir',
        employment_status: input.employment_status ?? 'Kontrak',
        monthly_salary: input.monthly_salary ?? 0,
        join_date: input.join_date || new Date().toISOString().slice(0, 10),
        emergency_contact: input.emergency_contact?.trim() || '',
        notes: input.notes?.trim() || '',
        created_at: new Date().toISOString(),
      };

      const syncRes = await syncEmployeeToSupabase(created);
      const savedEmployee: UserProfile =
        syncRes.ok && syncRes.id ? { ...created, id: syncRes.id } : created;

      setEmployees((prev) => {
        const next = [...prev, savedEmployee];
        persistEmployees(next);
        return next;
      });

      if (!syncRes.ok) {
        return {
          ok: false,
          syncedToSupabase: false,
          error:
            syncRes.error ||
            'Karyawan hanya tersimpan lokal dan belum masuk ke Supabase employees. Jalankan ulang SQL supabase/schema_google_oauth_employees.sql.',
        };
      }

      if (supabase && normalizedUser && trimmedPass) {
        try {
          const { data, error } = await supabase.rpc('set_employee_username_credentials', {
            p_email: savedEmployee.email.trim().toLowerCase(),
            p_username: normalizedUser,
            p_password: trimmedPass,
          });
          if (error) {
            return {
              ok: false,
              syncedToSupabase: false,
              error: `Karyawan tersimpan, tetapi gagal menyimpan kata sandi ke Supabase (${error.message}).`,
            };
          }
          if (data && typeof data === 'object' && (data as { ok?: boolean }).ok === false) {
            return {
              ok: false,
              syncedToSupabase: false,
              error: String(
                (data as { error?: string }).error ||
                  'Karyawan tersimpan, tetapi gagal menyimpan username & kata sandi ke Supabase.'
              ),
            };
          }
        } catch (err) {
          return {
            ok: false,
            syncedToSupabase: false,
            error:
              err instanceof Error
                ? err.message
                : 'Gagal menyimpan username & kata sandi ke Supabase.',
          };
        }
      }

      setEmployeesSyncStatus('synced');
      setEmployeesSyncError(null);
      return { ok: true, syncedToSupabase: Boolean(supabase) };
    },
    [persistEmployees, syncEmployeeToSupabase]
  );

  const setEmployeeCredentials = useCallback(
    async (
      employeeId: string,
      usernameInput: string,
      passwordInput?: string
    ): Promise<{ ok: boolean; error?: string }> => {
      const target = employees.find((emp) => emp.id === employeeId);
      if (!target) {
        return { ok: false, error: 'Data karyawan tidak ditemukan.' };
      }

      const trimmedUsername = usernameInput.trim();
      let normalizedUser: string | undefined;
      if (trimmedUsername) {
        const checkUser = validateUsername(trimmedUsername);
        if (!checkUser.valid) {
          return { ok: false, error: checkUser.error };
        }
        normalizedUser = checkUser.normalized;
        const duplicate = employees.some(
          (other) =>
            other.id !== employeeId &&
            other.username &&
            normalizeUsername(other.username) === normalizedUser
        );
        if (duplicate) {
          return {
            ok: false,
            error: `Username "@${normalizedUser}" sudah dipakai karyawan lain.`,
          };
        }
      }

      const trimmedPass = (passwordInput ?? '').trim();
      if (trimmedPass) {
        const checkPass = validatePassword(trimmedPass);
        if (!checkPass.valid) {
          return { ok: false, error: checkPass.error };
        }
      } else if (normalizedUser && !target.has_password && !target.password_hash) {
        return {
          ok: false,
          error: 'Atur kata sandi (minimal 8 karakter) saat pertama kali mengaktifkan username login.',
        };
      }

      const nextHash = trimmedPass ? await hashPasswordLocal(trimmedPass) : target.password_hash;
      const updatedTarget: UserProfile = {
        ...target,
        username: normalizedUser,
        password_hash: normalizedUser ? nextHash : undefined,
        has_password: Boolean(normalizedUser && (nextHash || target.has_password)),
      };

      // Ensure employee row exists in Supabase `public.employees` BEFORE updating password_hash via RPC
      if (supabase) {
        const ensureRowRes = await syncEmployeeToSupabase(updatedTarget);
        if (!ensureRowRes.ok) {
          return {
            ok: false,
            error:
              ensureRowRes.error ||
              'Gagal menyinkronkan data karyawan ke tabel employees di Supabase.',
          };
        }
        if (ensureRowRes.id) {
          updatedTarget.id = ensureRowRes.id;
        }

        try {
          const { data, error } = await supabase.rpc('set_employee_username_credentials', {
            p_email: updatedTarget.email.trim().toLowerCase(),
            p_username: normalizedUser ?? '',
            p_password: trimmedPass || null,
          });
          if (error) {
            return {
              ok: false,
              error: `Gagal menyimpan username & kata sandi ke Supabase (${error.message}).`,
            };
          }
          if (data && typeof data === 'object' && (data as { ok?: boolean }).ok === false) {
            return {
              ok: false,
              error: String(
                (data as { error?: string }).error || 'Gagal menyimpan kredensial ke Supabase.'
              ),
            };
          }
        } catch (err) {
          return {
            ok: false,
            error:
              err instanceof Error ? err.message : 'Gagal menyimpan kredensial ke Supabase.',
          };
        }
      }

      setEmployees((prev) => {
        const next = prev.map((emp) => (emp.id === employeeId ? updatedTarget : emp));
        persistEmployees(next);
        return next;
      });

      return { ok: true };
    },
    [employees, persistEmployees, syncEmployeeToSupabase]
  );

  const updateEmployee = useCallback(
    async (
      employeeId: string,
      patch: Partial<UserProfile>
    ): Promise<{ ok: boolean; error?: string }> => {
      const existing = employees.find((emp) => emp.id === employeeId);
      if (!existing) {
        return { ok: false, error: 'Data karyawan tidak ditemukan.' };
      }

      const previousEmail = existing.email;
      const nextName =
        patch.full_name !== undefined
          ? patch.full_name.trim() || existing.full_name
          : existing.full_name;
      const nextInitials =
        patch.full_name !== undefined
          ? nextName
              .split(/\s+/)
              .map((p) => p[0])
              .join('')
              .slice(0, 2)
              .toUpperCase() || existing.avatar_initials
          : existing.avatar_initials;

      const updatedRecord: UserProfile = {
        ...existing,
        ...patch,
        full_name: nextName,
        avatar_initials: nextInitials,
        email: patch.email !== undefined ? patch.email.trim().toLowerCase() : existing.email,
        phone_number:
          patch.phone_number !== undefined ? patch.phone_number.trim() : existing.phone_number,
        shift: patch.shift !== undefined ? patch.shift.trim() : existing.shift,
        position: patch.position !== undefined ? patch.position.trim() : existing.position,
        emergency_contact:
          patch.emergency_contact !== undefined
            ? patch.emergency_contact.trim()
            : existing.emergency_contact,
        notes: patch.notes !== undefined ? patch.notes.trim() : existing.notes,
      };

      setEmployees((prev) => {
        const next = prev.map((emp) => (emp.id === employeeId ? updatedRecord : emp));
        persistEmployees(next);
        return next;
      });

      const syncRes = await syncEmployeeToSupabase(updatedRecord, previousEmail);
      if (syncRes.ok && syncRes.id && syncRes.id !== updatedRecord.id) {
        setEmployees((prev) => {
          const next = prev.map((emp) =>
            emp.id === employeeId ? { ...emp, id: syncRes.id! } : emp
          );
          persistEmployees(next);
          return next;
        });
      }
      return { ok: syncRes.ok, error: syncRes.error };
    },
    [employees, persistEmployees, syncEmployeeToSupabase]
  );

  const deleteEmployee = useCallback(
    async (employeeId: string): Promise<{ ok: boolean; error?: string }> => {
      const target = employees.find((emp) => emp.id === employeeId);
      const removedEmail = target?.email ?? '';
      setEmployees((prev) => {
        const next = prev.filter((emp) => emp.id !== employeeId);
        persistEmployees(next);
        return next;
      });
      if (removedEmail) {
        return deleteEmployeeFromSupabase(removedEmail);
      }
      return { ok: true };
    },
    [employees, persistEmployees, deleteEmployeeFromSupabase]
  );

  const revokeAllEmployeeSessions = useCallback(
    async (
      employeeId: string
    ): Promise<{ ok: boolean; revokedCount?: number; error?: string }> => {
      if (!supabase || !isUuid(employeeId)) {
        return {
          ok: false,
          error: 'Sesi hanya dapat dicabut untuk akun karyawan yang tersinkron di Supabase.',
        };
      }
      try {
        const { data, error } = await supabase.rpc('revoke_all_employee_sessions', {
          p_employee_id: employeeId,
        });
        if (error) {
          return { ok: false, error: error.message };
        }
        const payload = data as { ok?: boolean; revoked_count?: number; error?: string } | null;
        if (payload?.ok) {
          return { ok: true, revokedCount: payload.revoked_count ?? 0 };
        }
        return {
          ok: false,
          error: payload?.error || 'Gagal mencabut sesi aktif karyawan di Supabase.',
        };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Gagal mencabut sesi karyawan.',
        };
      }
    },
    []
  );

  const updateEmployeeRole = useCallback(
    async (employeeId: string, role: UserRole): Promise<{ ok: boolean; error?: string }> => {
      const existing = employees.find((emp) => emp.id === employeeId);
      if (!existing) return { ok: false, error: 'Data karyawan tidak ditemukan.' };
      const updatedRecord: UserProfile = { ...existing, role };
      setEmployees((prev) => {
        const next = prev.map((emp) => (emp.id === employeeId ? updatedRecord : emp));
        persistEmployees(next);
        return next;
      });
      const syncRes = await syncEmployeeToSupabase(updatedRecord, existing.email);
      return { ok: syncRes.ok, error: syncRes.error };
    },
    [employees, persistEmployees, syncEmployeeToSupabase]
  );

  const updateSettings = useCallback(
    async (
      patch: Partial<StoreSettings>,
      enableSupabaseSync = false
    ): Promise<{ ok: boolean; error?: string }> => {
      const next: StoreSettings = { ...settings, ...patch };
      setSettings(next);
      try {
        window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore quota errors (e.g. very large logo data URL)
      }
      const sync = await persistStoreSettingsToSupabase(next, enableSupabaseSync);
      if (!sync.synced) {
        return {
          ok: false,
          error: sync.error || 'Gagal menyimpan pengaturan toko ke Supabase.',
        };
      }
      return { ok: true };
    },
    [settings]
  );

  // Sinkronkan email Owner aktif dari Data Karyawan ke store_settings agar notifikasi login
  // (termasuk login Kasir/Manajer di server) selalu mengirim ke email Owner terdaftar.
  useEffect(() => {
    const activeOwnerEmails = resolveRegisteredOwnerEmails(employees, '');
    if (activeOwnerEmails.length === 0) return;
    const syncedValue = activeOwnerEmails.join(', ');
    if ((settings.ownerLoginAlertEmail || '').trim().toLowerCase() === syncedValue.toLowerCase()) {
      return;
    }
    const nextSettings: StoreSettings = {
      ...settings,
      ownerLoginAlertEmail: syncedValue,
    };
    setSettings(nextSettings);
    try {
      window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(nextSettings));
    } catch {
      // Ignore storage quota errors
    }
    void persistStoreSettingsToSupabase(nextSettings, true);
  }, [employees, settings]);

  const addVoucher = useCallback(
    async (
      input: Omit<VoucherRecord, 'id' | 'used_count' | 'created_at'>
    ): Promise<{ ok: boolean; voucher?: VoucherRecord; error?: string }> => {
      const code = normalizeVoucherCode(input.code);
      if (!code || code.length < 3) {
        return { ok: false, error: 'Kode voucher minimal 3 karakter huruf/angka.' };
      }
      if (vouchers.some((v) => normalizeVoucherCode(v.code) === code)) {
        return { ok: false, error: `Kode voucher "${code}" sudah terdaftar.` };
      }

      const newVoucher: VoucherRecord = {
        ...input,
        id: `vch-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        code,
        used_count: 0,
        created_at: new Date().toISOString(),
      };

      setVouchers((prev) => {
        const next = [newVoucher, ...prev];
        persistVouchers(next);
        return next;
      });

      const sync = await upsertVoucherToSupabase(newVoucher);
      if (sync.synced && sync.id) {
        const persistedId = sync.id;
        setVouchers((prev) => {
          const next = prev.map((v) => (v.id === newVoucher.id ? { ...v, id: persistedId } : v));
          persistVouchers(next);
          return next;
        });
        return { ok: true, voucher: { ...newVoucher, id: persistedId } };
      }

      return { ok: true, voucher: newVoucher };
    },
    [vouchers, persistVouchers]
  );

  const addVoucherBatch = useCallback(
    async (
      codes: string[],
      template: Omit<VoucherRecord, 'id' | 'code' | 'used_count' | 'created_at'>
    ): Promise<{ ok: boolean; count: number; vouchers: VoucherRecord[] }> => {
      const existingSet = new Set(vouchers.map((v) => normalizeVoucherCode(v.code)));
      const nowIso = new Date().toISOString();
      const created: VoucherRecord[] = [];

      for (let i = 0; i < codes.length; i += 1) {
        const code = normalizeVoucherCode(codes[i]);
        if (!code || code.length < 3 || existingSet.has(code)) continue;
        existingSet.add(code);
        created.push({
          ...template,
          id: `vch-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 5)}`,
          code,
          used_count: 0,
          created_at: nowIso,
        });
      }

      if (created.length === 0) {
        return { ok: false, count: 0, vouchers: [] };
      }

      setVouchers((prev) => {
        const next = [...created, ...prev];
        persistVouchers(next);
        return next;
      });

      void Promise.all(
        created.map(async (voucher) => {
          const sync = await upsertVoucherToSupabase(voucher);
          if (sync.synced && sync.id) {
            setVouchers((prev) => {
              const next = prev.map((v) => (v.id === voucher.id ? { ...v, id: sync.id! } : v));
              persistVouchers(next);
              return next;
            });
          }
        })
      );

      return { ok: true, count: created.length, vouchers: created };
    },
    [vouchers, persistVouchers]
  );

  const updateVoucher = useCallback(
    async (
      voucherId: string,
      patch: Partial<Omit<VoucherRecord, 'id' | 'created_at'>>
    ): Promise<{ ok: boolean; error?: string }> => {
      const current = vouchers.find((v) => v.id === voucherId);
      if (!current) return { ok: false, error: 'Voucher tidak ditemukan.' };

      const nextCode = patch.code !== undefined ? normalizeVoucherCode(patch.code) : current.code;
      if (!nextCode || nextCode.length < 3) {
        return { ok: false, error: 'Kode voucher minimal 3 karakter.' };
      }
      if (
        nextCode !== current.code &&
        vouchers.some((v) => v.id !== voucherId && normalizeVoucherCode(v.code) === nextCode)
      ) {
        return { ok: false, error: `Kode voucher "${nextCode}" sudah digunakan.` };
      }

      const updated: VoucherRecord = {
        ...current,
        ...patch,
        code: nextCode,
      };

      setVouchers((prev) => {
        const next = prev.map((v) => (v.id === voucherId ? updated : v));
        persistVouchers(next);
        return next;
      });

      void upsertVoucherToSupabase(updated);
      return { ok: true };
    },
    [vouchers, persistVouchers]
  );

  const toggleVoucherActive = useCallback(
    (voucherId: string) => {
      const existing = vouchers.find((v) => v.id === voucherId);
      if (!existing) return;
      const updatedVoucher: VoucherRecord = { ...existing, is_active: !existing.is_active };
      setVouchers((prev) => {
        const next = prev.map((v) => (v.id === voucherId ? updatedVoucher : v));
        persistVouchers(next);
        return next;
      });
      void upsertVoucherToSupabase(updatedVoucher);
    },
    [vouchers, persistVouchers]
  );

  const deleteVoucher = useCallback(
    (voucherId: string) => {
      const target = vouchers.find((v) => v.id === voucherId);
      setVouchers((prev) => {
        const next = prev.filter((v) => v.id !== voucherId);
        persistVouchers(next);
        return next;
      });
      void deleteVoucherFromSupabase(voucherId, target?.code);
    },
    [vouchers, persistVouchers]
  );

  const startCashierShift = useCallback(
    (input: {
      cashierId: string;
      cashierName: string;
      cashierRole: UserRole;
      shiftLabel?: string;
      openingCash: number;
      notes?: string;
    }): CashierShiftRecord => {
      const existingOpen = cashierShifts.find((s) => s.status === 'open');
      if (existingOpen) {
        return existingOpen;
      }
      const nowDate = new Date();
      const openingCash = Math.max(0, Math.round(Number(input.openingCash) || 0));
      const created: CashierShiftRecord = {
        id: `shift-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        shift_number: generateShiftNumber(cashierShifts, nowDate),
        cashier_id: input.cashierId,
        cashier_name: input.cashierName.trim() || 'Kasir',
        cashier_role: input.cashierRole,
        shift_label: input.shiftLabel?.trim() || getDefaultShiftLabel(nowDate),
        status: 'open',
        started_at: nowDate.toISOString(),
        opening_cash: openingCash,
        has_cash_sales: false,
        expected_cash_total: openingCash,
        notes: input.notes?.trim() || undefined,
      };
      setCashierShifts((prev) => {
        const next = [created, ...prev].slice(0, 120);
        persistCashierShifts(next);
        return next;
      });
      void upsertCashierShiftToSupabase(created).then((sync) => {
        if (sync.synced && sync.id) {
          setCashierShifts((prev) => {
            const next = prev.map((s) =>
              s.shift_number === created.shift_number ? { ...s, id: sync.id! } : s
            );
            persistCashierShifts(next);
            return next;
          });
        }
      });

      if (settings.whatsappAutoShiftAlert) {
        const liveSync = Boolean(isSupabaseConfigured && supabase);
        const ownerPhone = settings.whatsappOwnerPhone?.trim();
        if (ownerPhone || liveSync) {
          void sendWhatsAppMessage({
            eventType: 'shift_started',
            targets: ownerPhone ? [ownerPhone] : [],
            data: buildShiftStartedPayload(created),
            enableSupabaseSync: liveSync,
          });
        }
      }

      return created;
    },
    [
      cashierShifts,
      persistCashierShifts,
      sendWhatsAppMessage,
      settings.whatsappAutoShiftAlert,
      settings.whatsappOwnerPhone,
    ]
  );

  const closeCashierShift = useCallback(
    (input: {
      shiftId: string;
      countedCashTotal: number | null;
      denominations?: CashDenominationCount[];
      notes?: string;
    }): { ok: boolean; shift?: CashierShiftRecord; error?: string } => {
      const target = cashierShifts.find((s) => s.id === input.shiftId);
      if (!target) {
        return { ok: false, error: 'Shift kasir tidak ditemukan.' };
      }
      if (target.status === 'closed') {
        return { ok: true, shift: target };
      }

      const closedAt = new Date().toISOString();
      const summary = computeShiftFinancialSnapshot({
        shift: target,
        orders,
        purchases,
        financeIncomes,
        pettyCashTransactions,
        closedAt,
      });

      const reconciliation = evaluateCashReconciliation({
        openingCash: target.opening_cash,
        shiftCashSales: summary.shiftCashSales,
        shiftCashOrderCount: summary.shiftCashOrderCount,
        countedCashInput: input.countedCashTotal,
        shiftCashExpenses: summary.shiftCashExpenses,
        shiftCashNonSalesIncome: summary.shiftCashNonSalesIncome,
      });

      if (!reconciliation.isValidToClose) {
        return {
          ok: false,
          error:
            reconciliation.validationError ??
            'Kasir wajib menghitung uang tunai fisik sebelum mengakhiri shift.',
        };
      }

      const closedShift: CashierShiftRecord = {
        ...target,
        status: 'closed',
        ended_at: closedAt,
        has_cash_sales: reconciliation.requiresCashCount,
        expected_cash_total: reconciliation.expectedCashTotal,
        counted_cash_total: reconciliation.countedCashTotal ?? undefined,
        cash_discrepancy: reconciliation.discrepancy ?? undefined,
        cash_reconciliation_status: reconciliation.status,
        denominations:
          input.denominations && input.denominations.length > 0
            ? input.denominations.filter((d) => d.count > 0)
            : undefined,
        notes: input.notes?.trim() || target.notes,
        summary,
      };

      setCashierShifts((prev) => {
        const next = prev.map((s) => (s.id === target.id ? closedShift : s));
        persistCashierShifts(next);
        return next;
      });
      void upsertCashierShiftToSupabase(closedShift).then((sync) => {
        if (sync.synced && sync.id) {
          setCashierShifts((prev) => {
            const next = prev.map((s) =>
              s.shift_number === closedShift.shift_number ? { ...s, id: sync.id! } : s
            );
            persistCashierShifts(next);
            return next;
          });
        }
      });

      const hasCashVariance =
        reconciliation.status === 'short' || reconciliation.status === 'over';
      const reconLabel = getCashReconciliationLabel(
        reconciliation.status,
        reconciliation.discrepancy ?? undefined
      );
      pushOperationalNotification({
        title: hasCashVariance
          ? `Tutup Shift ${closedShift.shift_number} · Selisih Kas Tunai`
          : `Tutup Shift ${closedShift.shift_number} Selesai`,
        message: `${closedShift.cashier_name} (${closedShift.shift_label}) menutup shift. Penjualan shift ${formatRupiah(summary.shiftTotalSales)} (${summary.shiftOrderCount} trx). Status Kas Tunai: ${reconLabel}.`,
        type: hasCashVariance ? 'owner_message' : 'info',
        targetPage: 'dashboard',
        targetRoles: ['owner', 'manager'],
        senderName: closedShift.cashier_name,
        senderRole: closedShift.cashier_role,
      });

      if (settings.whatsappAutoShiftAlert) {
        const liveSync = Boolean(isSupabaseConfigured && supabase);
        const ownerPhone = settings.whatsappOwnerPhone?.trim();
        if (ownerPhone || liveSync) {
          void sendWhatsAppMessage({
            eventType: 'shift_ended',
            targets: ownerPhone ? [ownerPhone] : [],
            data: buildShiftEndedPayload(closedShift),
            enableSupabaseSync: liveSync,
          });
        }
      }

      return { ok: true, shift: closedShift };
    },
    [
      cashierShifts,
      orders,
      purchases,
      financeIncomes,
      pettyCashTransactions,
      persistCashierShifts,
      pushOperationalNotification,
      sendWhatsAppMessage,
      settings.whatsappAutoShiftAlert,
      settings.whatsappOwnerPhone,
    ]
  );

  const setWeeklyPettyCashBudget = useCallback(
    (input: {
      weekStart: string;
      allocatedAmount: number;
      openingBalance?: number;
      notes?: string;
      actor: FinanceAuditActor;
    }): { ok: boolean; budget?: PettyCashWeeklyBudget; error?: string } => {
      const amount = Math.round(Number(input.allocatedAmount) || 0);
      const opening = Math.max(0, Math.round(Number(input.openingBalance) || 0));
      if (amount < 0) {
        return { ok: false, error: 'Nominal alokasi petty cash tidak boleh negatif.' };
      }
      const bounds = getWeekBounds(input.weekStart);
      const budget: PettyCashWeeklyBudget = {
        week_start: bounds.weekStart,
        week_end: bounds.weekEnd,
        allocated_amount: amount,
        opening_balance: opening,
        set_by_id: input.actor.id,
        set_by_name: input.actor.name,
        set_by_role: input.actor.role,
        notes: input.notes?.trim() || undefined,
        updated_at: new Date().toISOString(),
      };

      setPettyCashWeeklyBudgets((prev) => {
        const filtered = prev.filter((b) => b.week_start !== bounds.weekStart);
        const next = [budget, ...filtered].sort((a, b) => b.week_start.localeCompare(a.week_start));
        persistPettyCashBudgets(next);
        return next;
      });
      void upsertPettyCashWeeklyBudgetToSupabase(budget);

      pushOperationalNotification({
        title: `Petty Cash Mingguan Ditetapkan · ${bounds.shortLabel}`,
        message: `${input.actor.name} menetapkan anggaran petty cash mingguan sebesar ${formatRupiah(amount)}${opening > 0 ? ` (saldo awal ${formatRupiah(opening)})` : ''}.`,
        type: 'info',
        targetPage: 'petty-cash',
        targetRoles: ['owner', 'manager'],
        senderName: input.actor.name,
        senderRole: input.actor.role,
      });

      return { ok: true, budget };
    },
    [persistPettyCashBudgets, pushOperationalNotification]
  );

  const addPettyCashTransaction = useCallback(
    (input: {
      entryType: PettyCashEntryType;
      category: PettyCashCategoryId;
      title: string;
      recipient?: string;
      amount: number;
      transactionDate?: string;
      receiptNote?: string;
      notes?: string;
      actor: FinanceAuditActor;
    }): { ok: boolean; transaction?: PettyCashTransaction; error?: string } => {
      const cleanTitle = input.title.trim();
      const amount = Math.round(Number(input.amount) || 0);
      if (!cleanTitle) {
        return { ok: false, error: 'Keperluan / deskripsi transaksi petty cash wajib diisi.' };
      }
      if (amount <= 0) {
        return { ok: false, error: 'Nominal petty cash harus lebih dari Rp 0.' };
      }

      const txDate = input.transactionDate ? new Date(input.transactionDate) : new Date();
      const safeDate = Number.isNaN(txDate.getTime()) ? new Date() : txDate;
      const initialApprovalStatus = getInitialPettyCashApprovalStatus(input.actor.role);
      const nowIso = new Date().toISOString();

      const created: PettyCashTransaction = {
        id: `pc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        reference_number: generatePettyCashRefNumber(pettyCashTransactions, safeDate),
        entry_type: input.entryType,
        category: input.entryType === 'topup' ? 'lainnya' : input.category,
        title: cleanTitle,
        recipient: input.recipient?.trim() || undefined,
        amount,
        transaction_date: safeDate.toISOString(),
        recorded_by_id: input.actor.id,
        recorded_by_name: input.actor.name,
        recorded_by_role: input.actor.role,
        receipt_note: input.receiptNote?.trim() || undefined,
        notes: input.notes?.trim() || undefined,
        finance_approval_status: initialApprovalStatus,
        finance_confirmed_by_name: initialApprovalStatus === 'confirmed' ? input.actor.name : undefined,
        finance_confirmed_at: initialApprovalStatus === 'confirmed' ? nowIso : undefined,
      };

      const nextList = [created, ...pettyCashTransactions].sort(
        (a, b) => new Date(b.transaction_date).getTime() - new Date(a.transaction_date).getTime()
      );
      setPettyCashTransactions(nextList);
      persistPettyCashTransactions(nextList);
      void insertPettyCashTransactionToSupabase(created).then((sync) => {
        if (sync.synced && sync.id) {
          setPettyCashTransactions((prev) => {
            const next = prev.map((tx) =>
              tx.reference_number === created.reference_number ? { ...tx, id: sync.id! } : tx
            );
            persistPettyCashTransactions(next);
            return next;
          });
        }
      });

      // Notify Owner in Keuangan whenever Kasir / Barista / Manager inputs Petty Cash expense or top-up
      if (initialApprovalStatus === 'pending') {
        const typeText = created.entry_type === 'topup' ? 'Penambahan Saldo' : 'Pengeluaran';
        pushOperationalNotification({
          title: `Konfirmasi Petty Cash (${typeText}) · ${created.reference_number}`,
          message: `${input.actor.name} mencatat ${typeText.toLowerCase()} "${created.title}" sebesar ${formatRupiah(amount)}. Buka menu Keuangan → Konfirmasi Petty Cash untuk verifikasi.`,
          type: 'purchase',
          targetPage: 'purchasing',
          targetRoles: ['owner'],
          senderName: input.actor.name,
          senderRole: input.actor.role,
        });
      }

      // Alert Owner & Manager if weekly petty cash reaches >= 85% or exceeds budget
      if (created.entry_type === 'expense') {
        const bounds = getWeekBounds(safeDate);
        const weekStats = calculateWeeklyPettyCashReport({
          weekStart: bounds.weekStart,
          transactions: nextList,
          weeklyBudgets: pettyCashWeeklyBudgets,
          defaultWeeklyBudget: DEFAULT_WEEKLY_PETTY_CASH_BUDGET,
        });
        if (weekStats.isOverBudget || weekStats.usagePercent >= 85) {
          pushOperationalNotification({
            title: weekStats.isOverBudget
              ? `Petty Cash Melebihi Batas Mingguan (${bounds.shortLabel})`
              : `Penggunaan Petty Cash Mencapai ${weekStats.usagePercent}%`,
            message: `${input.actor.name} mencatat ${getPettyCashCategoryLabel(created.category)} sebesar ${formatRupiah(amount)}. Total minggu ini ${formatRupiah(weekStats.totalExpense)} dari dana ${formatRupiah(weekStats.totalAvailableFunds)}.`,
            type: weekStats.isOverBudget ? 'owner_message' : 'purchase',
            targetPage: 'petty-cash',
            targetRoles: ['owner', 'manager'],
            senderName: input.actor.name,
            senderRole: input.actor.role,
          });
        }
      }

      return { ok: true, transaction: created };
    },
    [
      pettyCashTransactions,
      pettyCashWeeklyBudgets,
      persistPettyCashTransactions,
      pushOperationalNotification,
    ]
  );

  const confirmPettyCashTransaction = useCallback(
    async (input: {
      transactionId: string;
      decision: 'confirmed' | 'rejected';
      note?: string;
      actor: FinanceAuditActor;
      enableSupabaseSync?: boolean;
    }): Promise<{ ok: boolean; error?: string; linkedPurchaseId?: string }> => {
      if (input.actor.role !== 'owner') {
        return {
          ok: false,
          error: 'Hanya Owner yang dapat mengonfirmasi atau menolak pencatatan Petty Cash.',
        };
      }

      const target = pettyCashTransactions.find((tx) => tx.id === input.transactionId);
      if (!target) {
        return { ok: false, error: 'Transaksi petty cash tidak ditemukan.' };
      }

      const currentStatus = resolvePettyCashApprovalStatus(target);
      if (currentStatus === input.decision) {
        return { ok: true, linkedPurchaseId: target.linked_finance_record_id };
      }

      const nowIso = new Date().toISOString();
      let linkedPurchaseId = target.linked_finance_record_id;

      // When Owner confirms a Petty Cash Expense, record it cleanly in Finance Expenses (non-inventory)
      if (input.decision === 'confirmed' && target.entry_type === 'expense' && !linkedPurchaseId) {
        const existingLinked = purchases.find(
          (p) => p.invoice_number.trim().toLowerCase() === target.reference_number.trim().toLowerCase()
        );
        if (existingLinked) {
          linkedPurchaseId = existingLinked.id;
        } else {
          const noteParts = [
            `[Konfirmasi Petty Cash ${target.reference_number}]`,
            `Kategori: ${getPettyCashCategoryLabel(target.category)}`,
            `Dicatat oleh: ${target.recorded_by_name}`,
            target.receipt_note ? `Nota: ${target.receipt_note}` : '',
            target.notes ? target.notes : '',
            input.note?.trim() ? `Catatan Owner: ${input.note.trim()}` : '',
          ].filter(Boolean);

          const createdPurchase = await createPurchase({
            expense_category: mapPettyCashCategoryToExpenseCategory(target.category),
            supplier_name: target.recipient || 'Petty Cash Operasional',
            invoice_number: target.reference_number,
            purchase_date: target.transaction_date,
            payment_method: 'cash',
            payee_type: 'individual',
            payment_source: 'kas_cafe',
            payment_term: 'cash_immediate',
            payment_status: 'paid',
            paid_at: nowIso,
            paid_by_name: input.actor.name,
            notes: noteParts.join(' · '),
            purchased_by_id: target.recorded_by_id || input.actor.id,
            purchased_by_name: target.recorded_by_name || input.actor.name,
            items: [
              {
                inventory_item_id: null,
                item_name: target.title,
                unit: 'transaksi',
                quantity: 1,
                unit_price: target.amount,
              },
            ],
            enableSupabaseSync: input.enableSupabaseSync ?? true,
          });
          linkedPurchaseId = createdPurchase.purchase.id;
        }
      }

      const updatedTx: PettyCashTransaction = {
        ...target,
        finance_approval_status: input.decision,
        finance_confirmed_by_name: input.actor.name,
        finance_confirmed_at: nowIso,
        finance_confirmation_note: input.note?.trim() || undefined,
        linked_finance_record_id: linkedPurchaseId,
      };

      setPettyCashTransactions((prev) => {
        const next = prev.map((tx) => (tx.id === target.id ? updatedTx : tx));
        persistPettyCashTransactions(next);
        return next;
      });

      const sync = await updatePettyCashConfirmationInSupabase(updatedTx);

      const typeLabel = target.entry_type === 'topup' ? 'Penambahan Saldo Petty Cash' : 'Pengeluaran Petty Cash';
      const decisionLabel = input.decision === 'confirmed' ? 'Dikonfirmasi' : 'Ditolak';
      const logEntry = createFinanceActivityLogEntry({
        action: 'edit',
        targetType: target.entry_type === 'topup' ? 'income' : 'expense',
        recordId: linkedPurchaseId || target.id,
        referenceNumber: target.reference_number,
        recordTitle: `${typeLabel} · ${target.title}`,
        amountBefore: target.amount,
        amountAfter: input.decision === 'confirmed' ? target.amount : 0,
        summary: `${decisionLabel} oleh Owner (${input.actor.name})${
          input.decision === 'confirmed' && target.entry_type === 'expense'
            ? ' dan dicatat ke Pengeluaran Keuangan'
            : input.decision === 'confirmed'
              ? ' sebagai alokasi saldo kas kecil'
              : ''
        }${input.note?.trim() ? ` — ${input.note.trim()}` : ''}.`,
        actor: input.actor,
        createdAt: nowIso,
      });
      appendFinanceActivityLog(logEntry);

      pushOperationalNotification({
        title: `Petty Cash ${decisionLabel} · ${target.reference_number}`,
        message: `${input.actor.name} (Owner) telah ${decisionLabel.toLowerCase()} ${typeLabel.toLowerCase()} "${target.title}" (${formatRupiah(target.amount)}).${
          input.note?.trim() ? ` Catatan: ${input.note.trim()}` : ''
        }`,
        type: input.decision === 'confirmed' ? 'info' : 'owner_message',
        targetPage: 'petty-cash',
        targetRoles: ['cashier', 'head_barista', 'manager'],
        senderName: input.actor.name,
        senderRole: input.actor.role,
      });

      if (!sync.synced && sync.error) {
        return {
          ok: true,
          linkedPurchaseId,
          error: `Tersimpan lokal, namun sinkronisasi kolom konfirmasi Supabase belum lengkap (${sync.error}). Jalankan update SQL terbaru.`,
        };
      }

      return { ok: true, linkedPurchaseId };
    },
    [
      pettyCashTransactions,
      purchases,
      createPurchase,
      persistPettyCashTransactions,
      appendFinanceActivityLog,
      pushOperationalNotification,
    ]
  );

  const deletePettyCashTransaction = useCallback(
    (input: {
      transactionId: string;
      actor: FinanceAuditActor;
    }): { ok: boolean; error?: string } => {
      const target = pettyCashTransactions.find((tx) => tx.id === input.transactionId);
      if (!target) {
        return { ok: false, error: 'Transaksi petty cash tidak ditemukan.' };
      }
      if (
        input.actor.role === 'cashier' &&
        target.recorded_by_id !== input.actor.id &&
        target.recorded_by_id !== 'cashier-seed'
      ) {
        return {
          ok: false,
          error: 'Kasir hanya dapat menghapus transaksi petty cash yang dicatat sendiri.',
        };
      }
      setPettyCashTransactions((prev) => {
        const next = prev.filter((tx) => tx.id !== input.transactionId);
        persistPettyCashTransactions(next);
        return next;
      });
      void deletePettyCashTransactionFromSupabase(target.id, target.reference_number);
      return { ok: true };
    },
    [pettyCashTransactions, persistPettyCashTransactions]
  );

  const value = useMemo<StoreContextValue>(
    () => ({
      categories,
      menus,
      inventory,
      orders,
      cashierShifts,
      activeCashierShift,
      shiftModalMode,
      setShiftModalMode,
      customers,
      membershipProgram,
      redemptionLogs,
      storeVideos,
      vouchers,
      vendors,
      restockRequests,
      prefilledPurchaseVendorId,
      setPrefilledPurchaseVendorId,
      purchases,
      financeIncomes,
      financeActivityLogs,
      pettyCashTransactions,
      pettyCashWeeklyBudgets,
      defaultWeeklyPettyCashBudget: DEFAULT_WEEKLY_PETTY_CASH_BUDGET,
      opnameSchedules,
      dueOpnameSchedules,
      opnameLogs,
      whatsappLogs,
      usernameLoginLogs,
      employees,
      employeeAllowances,
      employeeAllowanceQuotas,
      employeeShiftSchedules,
      shiftCalibrations,
      employeesSyncStatus,
      employeesSyncError,
      settings,
      notifications,
      hasDueOpname,
      lowStockItems,
      inventoryPrepComponents,
      saveInventoryPrepComponents,
      pendingOfflineOrdersCount,
      isSyncingOfflineQueue,
      syncOfflineQueueNow,
      addVendor,
      updateVendor,
      deleteVendor,
      submitRestockRequest,
      updateRestockRequestStatus,
      deleteRestockRequest,
      deleteAllRestockRequests,
      sendOperationalMessage,
      isLocallyDispatchedNotification,
      markNotificationRead,
      markAllNotificationsRead,
      deleteNotification,
      deleteAllNotifications,
      addVoucher,
      addVoucherBatch,
      updateVoucher,
      toggleVoucherActive,
      deleteVoucher,
      inventoryCostAccessBlocked,
      refreshAllFromSupabase,
      refreshOpnameWatcher,
      sendWhatsAppMessage,
      lastPeriodicRecapAt,
      sendPeriodicRecapWhatsApp,
      createOrder,
      startCashierShift,
      closeCashierShift,
      deleteDraftOrder,
      cancelOrder,
      importOrdersBulk,
      importFinanceBulk,
      unlinkedFinanceInventorySummary,
      financeInventorySyncError,
      syncPurchasesToInventory,
      addCustomer,
      adjustCustomerPoints,
      updateMembershipLimits,
      updateMembershipTier,
      addRedeemableReward,
      updateRedeemableReward,
      deleteRedeemableReward,
      addMembershipPromo,
      updateMembershipPromo,
      deleteMembershipPromo,
      redeemMemberReward,
      claimMemberPromo,
      addStoreVideo,
      deleteStoreVideo,
      toggleStoreVideo,
      moveStoreVideo,
      addMenuItem,
      updateMenuItem,
      deleteMenuItem,
      toggleMenuAvailability,
      updateMenuRecipes,
      restoreMissingCatalog80sRecipes,
      importClientCatalog80s,
      addInventoryItem,
      updateInventoryItem,
      deleteInventoryItem,
      updateAssetCondition,
      createPurchase,
      updatePurchase,
      updatePurchasePaymentStatus,
      applyPurchaseUnitConversions,
      deletePurchase,
      setEmployeeAllowanceQuota,
      recordEmployeeAllowance,
      recordEmployeeAllowanceBatch,
      deleteEmployeeAllowance,
      addEmployeeShift,
      updateEmployeeShift,
      deleteEmployeeShift,
      swapEmployeeShifts,
      copyPreviousWeekShifts,
      recordShiftCalibration,
      deleteShiftCalibration,
      addFinanceIncome,
      updateFinanceIncome,
      deleteFinanceIncome,
      submitStockOpname,
      addOpnameSchedule,
      toggleOpnameSchedule,
      deleteOpnameSchedule,
      addEmployee,
      updateEmployee,
      setEmployeeCredentials,
      recordUsernameLoginLog,
      deleteEmployee,
      revokeAllEmployeeSessions,
      updateEmployeeRole,
      setWeeklyPettyCashBudget,
      addPettyCashTransaction,
      confirmPettyCashTransaction,
      deletePettyCashTransaction,
      updateSettings,
    }),
    [
      categories,
      menus,
      inventory,
      orders,
      cashierShifts,
      activeCashierShift,
      shiftModalMode,
      customers,
      membershipProgram,
      redemptionLogs,
      storeVideos,
      vouchers,
      vendors,
      restockRequests,
      prefilledPurchaseVendorId,
      purchases,
      financeIncomes,
      financeActivityLogs,
      pettyCashTransactions,
      pettyCashWeeklyBudgets,
      opnameSchedules,
      dueOpnameSchedules,
      opnameLogs,
      whatsappLogs,
      usernameLoginLogs,
      employees,
      employeeAllowances,
      employeeAllowanceQuotas,
      employeeShiftSchedules,
      shiftCalibrations,
      employeesSyncStatus,
      employeesSyncError,
      settings,
      notifications,
      hasDueOpname,
      lowStockItems,
      inventoryPrepComponents,
      saveInventoryPrepComponents,
      pendingOfflineOrdersCount,
      isSyncingOfflineQueue,
      syncOfflineQueueNow,
      addVendor,
      updateVendor,
      deleteVendor,
      submitRestockRequest,
      updateRestockRequestStatus,
      deleteRestockRequest,
      deleteAllRestockRequests,
      sendOperationalMessage,
      isLocallyDispatchedNotification,
      markNotificationRead,
      markAllNotificationsRead,
      deleteNotification,
      deleteAllNotifications,
      addVoucher,
      addVoucherBatch,
      updateVoucher,
      toggleVoucherActive,
      deleteVoucher,
      inventoryCostAccessBlocked,
      refreshAllFromSupabase,
      refreshOpnameWatcher,
      sendWhatsAppMessage,
      lastPeriodicRecapAt,
      sendPeriodicRecapWhatsApp,
      createOrder,
      startCashierShift,
      closeCashierShift,
      deleteDraftOrder,
      cancelOrder,
      importOrdersBulk,
      importFinanceBulk,
      unlinkedFinanceInventorySummary,
      financeInventorySyncError,
      syncPurchasesToInventory,
      addCustomer,
      adjustCustomerPoints,
      updateMembershipLimits,
      updateMembershipTier,
      addRedeemableReward,
      updateRedeemableReward,
      deleteRedeemableReward,
      addMembershipPromo,
      updateMembershipPromo,
      deleteMembershipPromo,
      redeemMemberReward,
      claimMemberPromo,
      addStoreVideo,
      deleteStoreVideo,
      toggleStoreVideo,
      moveStoreVideo,
      addMenuItem,
      updateMenuItem,
      deleteMenuItem,
      toggleMenuAvailability,
      updateMenuRecipes,
      restoreMissingCatalog80sRecipes,
      importClientCatalog80s,
      addInventoryItem,
      updateInventoryItem,
      deleteInventoryItem,
      updateAssetCondition,
      createPurchase,
      updatePurchase,
      updatePurchasePaymentStatus,
      applyPurchaseUnitConversions,
      deletePurchase,
      setEmployeeAllowanceQuota,
      recordEmployeeAllowance,
      recordEmployeeAllowanceBatch,
      deleteEmployeeAllowance,
      addEmployeeShift,
      updateEmployeeShift,
      deleteEmployeeShift,
      swapEmployeeShifts,
      copyPreviousWeekShifts,
      recordShiftCalibration,
      deleteShiftCalibration,
      addFinanceIncome,
      updateFinanceIncome,
      deleteFinanceIncome,
      submitStockOpname,
      addOpnameSchedule,
      toggleOpnameSchedule,
      deleteOpnameSchedule,
      addEmployee,
      updateEmployee,
      setEmployeeCredentials,
      recordUsernameLoginLog,
      deleteEmployee,
      revokeAllEmployeeSessions,
      updateEmployeeRole,
      setWeeklyPettyCashBudget,
      addPettyCashTransaction,
      confirmPettyCashTransaction,
      deletePettyCashTransaction,
      updateSettings,
    ]
  );

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore(): StoreContextValue {
  const ctx = useContext(StoreContext);
  if (!ctx) {
    throw new Error('useStore harus digunakan di dalam StoreProvider.');
  }
  return ctx;
}
