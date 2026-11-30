import type {
  AllowanceCategoryKind,
  CartItem,
  Category,
  EmployeeAllowanceLog,
  EmployeeAllowanceQuota,
  InventoryItem,
  MenuItem,
} from '../types';
import { resolveMenuCategoryId } from './menuCategoryMatcher';
import { calculateMenuHpp } from './posCalculations';

export const DEFAULT_DAILY_FOOD_QUOTA = 1;
export const DEFAULT_DAILY_DRINK_QUOTA = 1;
export const DEFAULT_MONTHLY_ALLOWANCE_BUDGET = 450000;

export function createDefaultAllowanceQuota(employeeId: string): EmployeeAllowanceQuota {
  return {
    employee_id: employeeId,
    daily_food_quota: DEFAULT_DAILY_FOOD_QUOTA,
    daily_drink_quota: DEFAULT_DAILY_DRINK_QUOTA,
    monthly_budget_limit: DEFAULT_MONTHLY_ALLOWANCE_BUDGET,
    is_active: true,
    updated_at: new Date().toISOString(),
  };
}

const FOOD_CATEGORY_OR_NAME_REGEX =
  /food|makan|snack|pastry|bakery|cake|roti|kue|rice|nasi|mie|pasta|croissant|sandwich|burger|waffle|toast|dessert|camilan|cemilan|kitchen|main\s*course|light\s*bite|bowl|katsu|fries|kentang|sosis|nugget|pisang|donat|brownies|cookies/i;

const DRINK_CATEGORY_OR_NAME_REGEX =
  /kopi|coffee|espresso|latte|cappuccino|americano|macchiato|mocha|non[\s-]?(kopi|coffee)|minum|drink|beverage|teh|tea|matcha|chocolate|cokelat|juice|jus|squash|sparkle|frappe|milk|susu|boba|mocktail|manual\s*brew|v60|cold\s*brew|iced|hot\s+/i;

export function inferAllowanceKindFromMenu(
  menu: MenuItem,
  categories?: Category[]
): AllowanceCategoryKind {
  // 1. Check matched Category metadata (handles Supabase UUID category_id & custom Indonesian category names)
  if (categories && categories.length > 0) {
    const resolvedId = resolveMenuCategoryId(menu.category_id, categories);
    const matchedCat =
      categories.find((c) => c.id === menu.category_id) ??
      categories.find((c) => c.id === resolvedId);

    if (matchedCat) {
      if (FOOD_CATEGORY_OR_NAME_REGEX.test(matchedCat.name)) {
        return 'food';
      }
      if (DRINK_CATEGORY_OR_NAME_REGEX.test(matchedCat.name)) {
        return 'drink';
      }
      if (matchedCat.icon_name === 'utensils' || matchedCat.icon_name === 'cookie') {
        return 'food';
      }
      if (matchedCat.icon_name === 'coffee' || matchedCat.icon_name === 'cup-soda') {
        return 'drink';
      }
    }
  }

  // 2. Check raw category_id (seed slugs like cat-food, cat-snack, or readable slugs)
  const catId = String(menu.category_id ?? '').toLowerCase();
  if (FOOD_CATEGORY_OR_NAME_REGEX.test(catId)) {
    return 'food';
  }
  if (
    catId.includes('coffee') ||
    catId.includes('kopi') ||
    catId.includes('drink') ||
    catId.includes('minum')
  ) {
    return 'drink';
  }

  // 3. Fallback: inspect menu name itself when category_id is an unresolved UUID
  if (FOOD_CATEGORY_OR_NAME_REGEX.test(menu.name)) {
    return 'food';
  }
  return 'drink';
}

function toLocalDateKey(isoOrDate: string | Date): string {
  const d = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function toLocalYearMonth(isoOrDate: string | Date): string {
  return toLocalDateKey(isoOrDate).slice(0, 7);
}

export interface EmployeeAllowanceUsage {
  todayFoodUsed: number;
  todayDrinkUsed: number;
  todayFoodRemaining: number;
  todayDrinkRemaining: number;
  monthTotalHpp: number;
  monthTotalSellingValue: number;
  monthFoodCount: number;
  monthDrinkCount: number;
  monthBudgetRemaining: number | null;
}

/**
 * Pure function: calculates daily quota remaining and monthly HPP cost
 * for a given employee based on their allowance quota policy and logs.
 */
export function computeEmployeeAllowanceUsage(
  employeeId: string,
  quota: EmployeeAllowanceQuota,
  logs: EmployeeAllowanceLog[],
  now: Date = new Date()
): EmployeeAllowanceUsage {
  const todayKey = toLocalDateKey(now);
  const monthKey = toLocalYearMonth(now);

  let todayFoodUsed = 0;
  let todayDrinkUsed = 0;
  let monthTotalHpp = 0;
  let monthTotalSellingValue = 0;
  let monthFoodCount = 0;
  let monthDrinkCount = 0;

  for (const log of logs) {
    if (log.employee_id !== employeeId) continue;
    const logDay = toLocalDateKey(log.consumed_at);
    const logMonth = logDay.slice(0, 7);

    if (logDay === todayKey) {
      if (log.category_kind === 'food') todayFoodUsed += log.quantity;
      else todayDrinkUsed += log.quantity;
    }

    if (logMonth === monthKey) {
      monthTotalHpp += log.total_hpp;
      monthTotalSellingValue += log.selling_price_value;
      if (log.category_kind === 'food') monthFoodCount += log.quantity;
      else monthDrinkCount += log.quantity;
    }
  }

  const todayFoodRemaining = Math.max(0, quota.daily_food_quota - todayFoodUsed);
  const todayDrinkRemaining = Math.max(0, quota.daily_drink_quota - todayDrinkUsed);
  const monthBudgetRemaining =
    typeof quota.monthly_budget_limit === 'number' && quota.monthly_budget_limit > 0
      ? Math.max(0, quota.monthly_budget_limit - monthTotalHpp)
      : null;

  return {
    todayFoodUsed,
    todayDrinkUsed,
    todayFoodRemaining,
    todayDrinkRemaining,
    monthTotalHpp: Math.round(monthTotalHpp),
    monthTotalSellingValue: Math.round(monthTotalSellingValue),
    monthFoodCount,
    monthDrinkCount,
    monthBudgetRemaining,
  };
}

export interface AllowanceValidationResult {
  allowed: boolean;
  warning?: string;
}

export function validateAllowanceClaim(params: {
  quota: EmployeeAllowanceQuota;
  usage: EmployeeAllowanceUsage;
  categoryKind: AllowanceCategoryKind;
  quantity: number;
  estimatedTotalHpp: number;
}): AllowanceValidationResult {
  const { quota, usage, categoryKind, quantity, estimatedTotalHpp } = params;
  if (!quota.is_active) {
    return {
      allowed: false,
      warning: 'Jatah makan & minum untuk karyawan ini sedang dinonaktifkan oleh Owner.',
    };
  }
  if (quantity <= 0) {
    return { allowed: false, warning: 'Jumlah porsi harus minimal 1.' };
  }
  if (categoryKind === 'food' && quantity > usage.todayFoodRemaining) {
    return {
      allowed: false,
      warning: `Melebihi sisa jatah makanan hari ini (tersisa ${usage.todayFoodRemaining} porsi dari kuota ${quota.daily_food_quota}/hari).`,
    };
  }
  if (categoryKind === 'drink' && quantity > usage.todayDrinkRemaining) {
    return {
      allowed: false,
      warning: `Melebihi sisa jatah minuman hari ini (tersisa ${usage.todayDrinkRemaining} porsi dari kuota ${quota.daily_drink_quota}/hari).`,
    };
  }
  if (
    usage.monthBudgetRemaining !== null &&
    estimatedTotalHpp > usage.monthBudgetRemaining
  ) {
    return {
      allowed: false,
      warning: `Estimasi HPP (Rp ${Math.round(estimatedTotalHpp).toLocaleString('id-ID')}) melebihi sisa batas anggaran bulanan (Rp ${Math.round(usage.monthBudgetRemaining).toLocaleString('id-ID')}).`,
    };
  }
  return { allowed: true };
}

export function summarizeMonthlyEmployeeAllowances(
  logs: EmployeeAllowanceLog[],
  yearMonth: string
): {
  totalClaims: number;
  totalFoodQty: number;
  totalDrinkQty: number;
  totalHppCost: number;
  totalSellingValue: number;
  filteredLogs: EmployeeAllowanceLog[];
} {
  const filteredLogs = logs.filter((l) => toLocalYearMonth(l.consumed_at) === yearMonth);
  let totalFoodQty = 0;
  let totalDrinkQty = 0;
  let totalHppCost = 0;
  let totalSellingValue = 0;

  for (const log of filteredLogs) {
    if (log.category_kind === 'food') totalFoodQty += log.quantity;
    else totalDrinkQty += log.quantity;
    totalHppCost += log.total_hpp;
    totalSellingValue += log.selling_price_value;
  }

  return {
    totalClaims: filteredLogs.length,
    totalFoodQty,
    totalDrinkQty,
    totalHppCost: Math.round(totalHppCost),
    totalSellingValue: Math.round(totalSellingValue),
    filteredLogs,
  };
}

export type AllowanceExcessReason =
  | 'quota_inactive'
  | 'daily_exhausted'
  | 'monthly_budget_exhausted';

export interface PosAllowanceCartItemSplit {
  menuId: string;
  menuName: string;
  categoryKind: AllowanceCategoryKind;
  totalQty: number;
  coveredQty: number;
  billableQty: number;
  unitPrice: number;
  coveredValue: number;
  billableSubtotal: number;
  excessReason?: AllowanceExcessReason;
}

export interface PosAllowanceCartEvaluation {
  employeeId: string;
  isQuotaActive: boolean;
  dailyFoodQuota: number;
  dailyDrinkQuota: number;
  remainingFoodBefore: number;
  remainingDrinkBefore: number;
  remainingFoodAfter: number;
  remainingDrinkAfter: number;
  totalItemsCount: number;
  coveredItemsCount: number;
  billableItemsCount: number;
  originalSubtotal: number;
  allowanceDiscountAmount: number;
  billableSubtotal: number;
  billableTaxAmount: number;
  billableTotalAmount: number;
  isFullyCovered: boolean;
  hasExcessBill: boolean;
  exhaustedNotice?: string;
  items: PosAllowanceCartItemSplit[];
  coveredItems: Array<{ menuId: string; menuName: string; quantity: number; note?: string }>;
  billableCartItems: CartItem[];
}

/**
 * Pure function: evaluates a POS cart in Employee Allowance mode.
 * Items within remaining daily food/drink quota (and monthly budget limit if set)
 * are covered at Rp 0 (recorded as internal HPP allowance). Any item beyond quota
 * automatically incurs a normal billable charge so the cashier can collect payment.
 */
export function evaluateEmployeePosCartAllowance(params: {
  cart: CartItem[];
  employeeId: string;
  quota: EmployeeAllowanceQuota;
  logs: EmployeeAllowanceLog[];
  inventory: InventoryItem[];
  categories?: Category[];
  taxEnabled: boolean;
  taxPercent: number;
  now?: Date;
}): PosAllowanceCartEvaluation {
  const {
    cart,
    employeeId,
    quota,
    logs,
    inventory,
    categories,
    taxEnabled,
    taxPercent,
    now = new Date(),
  } = params;

  const usage = computeEmployeeAllowanceUsage(employeeId, quota, logs, now);
  let remainingFood = quota.is_active ? usage.todayFoodRemaining : 0;
  let remainingDrink = quota.is_active ? usage.todayDrinkRemaining : 0;
  let remainingBudget =
    quota.is_active && usage.monthBudgetRemaining !== null ? usage.monthBudgetRemaining : null;

  let totalItemsCount = 0;
  let coveredItemsCount = 0;
  let billableItemsCount = 0;
  let originalSubtotal = 0;
  let allowanceDiscountAmount = 0;
  let billableSubtotal = 0;

  let sawInactive = false;
  let sawDailyFoodExhausted = false;
  let sawDailyDrinkExhausted = false;
  let sawMonthlyBudgetExhausted = false;

  const items: PosAllowanceCartItemSplit[] = [];
  const coveredItems: Array<{ menuId: string; menuName: string; quantity: number; note?: string }> =
    [];
  const billableCartItems: CartItem[] = [];

  for (const cartItem of cart) {
    const qty = Math.max(0, Math.round(cartItem.quantity));
    if (qty === 0) continue;

    const categoryKind = inferAllowanceKindFromMenu(cartItem.menu, categories);
    const unitPrice = Math.max(0, Number(cartItem.menu.selling_price) || 0);
    const unitHpp = calculateMenuHpp(unitPrice, cartItem.menu.recipes, inventory).totalHpp;

    let coveredQty = 0;
    let billableQty = 0;
    let excessReason: AllowanceExcessReason | undefined;

    for (let i = 0; i < qty; i += 1) {
      if (!quota.is_active) {
        billableQty += 1;
        sawInactive = true;
        excessReason = 'quota_inactive';
        continue;
      }

      const hasDailyPortion = categoryKind === 'food' ? remainingFood > 0 : remainingDrink > 0;
      if (!hasDailyPortion) {
        billableQty += 1;
        if (categoryKind === 'food') sawDailyFoodExhausted = true;
        else sawDailyDrinkExhausted = true;
        excessReason = 'daily_exhausted';
        continue;
      }

      if (remainingBudget !== null && unitHpp > remainingBudget) {
        billableQty += 1;
        sawMonthlyBudgetExhausted = true;
        excessReason = 'monthly_budget_exhausted';
        continue;
      }

      coveredQty += 1;
      if (categoryKind === 'food') remainingFood -= 1;
      else remainingDrink -= 1;
      if (remainingBudget !== null) {
        remainingBudget = Math.max(0, remainingBudget - unitHpp);
      }
    }

    const lineCoveredValue = coveredQty * unitPrice;
    const lineBillableSubtotal = billableQty * unitPrice;

    totalItemsCount += qty;
    coveredItemsCount += coveredQty;
    billableItemsCount += billableQty;
    originalSubtotal += qty * unitPrice;
    allowanceDiscountAmount += lineCoveredValue;
    billableSubtotal += lineBillableSubtotal;

    items.push({
      menuId: cartItem.menu.id,
      menuName: cartItem.menu.name,
      categoryKind,
      totalQty: qty,
      coveredQty,
      billableQty,
      unitPrice,
      coveredValue: lineCoveredValue,
      billableSubtotal: lineBillableSubtotal,
      excessReason,
    });

    if (coveredQty > 0) {
      coveredItems.push({
        menuId: cartItem.menu.id,
        menuName: cartItem.menu.name,
        quantity: coveredQty,
        note: cartItem.note,
      });
    }
    if (billableQty > 0) {
      billableCartItems.push({
        menu: cartItem.menu,
        quantity: billableQty,
        note: cartItem.note,
      });
    }
  }

  const effectiveTaxRate = taxEnabled && billableSubtotal > 0 ? Math.max(0, taxPercent) / 100 : 0;
  const billableTaxAmount = Math.round(billableSubtotal * effectiveTaxRate);
  const billableTotalAmount = Math.round(billableSubtotal + billableTaxAmount);

  let exhaustedNotice: string | undefined;
  if (billableItemsCount > 0) {
    if (sawInactive) {
      exhaustedNotice =
        'Jatah makan & minum karyawan ini sedang nonaktif — seluruh item dikenakan tagihan normal.';
    } else if (sawMonthlyBudgetExhausted) {
      exhaustedNotice =
        'Batas jatah bulanan karyawan tercapai — item kelebihan otomatis dikenakan tagihan normal.';
    } else if (sawDailyFoodExhausted && sawDailyDrinkExhausted) {
      exhaustedNotice =
        'Jatah makanan & minuman hari ini sudah habis — kelebihan item otomatis dikenakan tagihan nominal.';
    } else if (sawDailyFoodExhausted) {
      exhaustedNotice =
        'Jatah makanan hari ini sudah habis — kelebihan makanan otomatis dikenakan tagihan nominal.';
    } else if (sawDailyDrinkExhausted) {
      exhaustedNotice =
        'Jatah minuman hari ini sudah habis — kelebihan minuman otomatis dikenakan tagihan nominal.';
    }
  }

  return {
    employeeId,
    isQuotaActive: quota.is_active,
    dailyFoodQuota: quota.daily_food_quota,
    dailyDrinkQuota: quota.daily_drink_quota,
    remainingFoodBefore: quota.is_active ? usage.todayFoodRemaining : 0,
    remainingDrinkBefore: quota.is_active ? usage.todayDrinkRemaining : 0,
    remainingFoodAfter: remainingFood,
    remainingDrinkAfter: remainingDrink,
    totalItemsCount,
    coveredItemsCount,
    billableItemsCount,
    originalSubtotal,
    allowanceDiscountAmount,
    billableSubtotal,
    billableTaxAmount,
    billableTotalAmount,
    isFullyCovered: coveredItemsCount > 0 && billableItemsCount === 0,
    hasExcessBill: billableItemsCount > 0 && billableTotalAmount > 0,
    exhaustedNotice,
    items,
    coveredItems,
    billableCartItems,
  };
}

