import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type {
  CartItem,
  EmployeeAllowanceLog,
  EmployeeAllowanceQuota,
  InventoryItem,
  MenuItem,
} from '../types';
import {
  computeEmployeeAllowanceUsage,
  evaluateEmployeePosCartAllowance,
  summarizeMonthlyEmployeeAllowances,
  validateAllowanceClaim,
} from './employeeAllowance';

describe('employeeAllowance pure helpers', () => {
  const quota: EmployeeAllowanceQuota = {
    employee_id: 'emp-1',
    daily_food_quota: 1,
    daily_drink_quota: 2,
    monthly_budget_limit: 100000,
    is_active: true,
    updated_at: '2026-11-01T00:00:00.000Z',
  };

  const refDate = new Date(2026, 10, 29, 10, 0, 0); // 2026-11-29 local

  const logs: EmployeeAllowanceLog[] = [
    {
      id: 'al-1',
      employee_id: 'emp-1',
      employee_name: 'Dimas Pratama',
      menu_id: 'menu-1',
      menu_name: 'Es Kopi Susu Gula Aren',
      category_kind: 'drink',
      quantity: 1,
      unit_hpp: 7500,
      total_hpp: 7500,
      selling_price_value: 28000,
      recorded_by_name: 'Owner BrewFlow',
      consumed_at: new Date(2026, 10, 29, 8, 30, 0).toISOString(),
    },
    {
      id: 'al-2',
      employee_id: 'emp-1',
      employee_name: 'Dimas Pratama',
      menu_id: 'menu-6',
      menu_name: 'Butter Croissant',
      category_kind: 'food',
      quantity: 1,
      unit_hpp: 11000,
      total_hpp: 11000,
      selling_price_value: 32000,
      recorded_by_name: 'Owner BrewFlow',
      consumed_at: new Date(2026, 10, 28, 12, 0, 0).toISOString(),
    },
  ];

  const sampleInventory: InventoryItem[] = [
    {
      id: 'inv-1',
      name: 'Biji Kopi',
      sku: 'RM-01',
      category_type: 'raw_material',
      unit: 'gr',
      current_stock: 1000,
      min_stock_threshold: 200,
      last_purchase_price: 250,
      updated_at: '2026-11-29T00:00:00.000Z',
    },
  ];

  const drinkMenu: MenuItem = {
    id: 'menu-1',
    category_id: 'cat-coffee',
    name: 'Es Kopi Susu Gula Aren',
    description: 'Signature',
    selling_price: 28000,
    is_available: true,
    visual_tone: 'latte',
    recipes: [{ id: 'r1', menu_id: 'menu-1', inventory_item_id: 'inv-1', quantity_needed: 20 }], // HPP 5.000
  };

  const foodMenu: MenuItem = {
    id: 'menu-6',
    category_id: 'cat-food',
    name: 'Butter Croissant',
    description: 'Pastry',
    selling_price: 32000,
    is_available: true,
    visual_tone: 'pastry',
    recipes: [{ id: 'r2', menu_id: 'menu-6', inventory_item_id: 'inv-1', quantity_needed: 10 }], // HPP 2.500
  };

  it('calculates remaining daily food/drink quotas and monthly HPP correctly', () => {
    const usage = computeEmployeeAllowanceUsage('emp-1', quota, logs, refDate);
    assert.equal(usage.todayDrinkUsed, 1);
    assert.equal(usage.todayDrinkRemaining, 1);
    assert.equal(usage.todayFoodUsed, 0);
    assert.equal(usage.todayFoodRemaining, 1);
    assert.equal(usage.monthTotalHpp, 18500);
    assert.equal(usage.monthTotalSellingValue, 60000);
    assert.equal(usage.monthBudgetRemaining, 81500);
  });

  it('blocks claims exceeding daily quota or disabled allowance policy', () => {
    const usage = computeEmployeeAllowanceUsage('emp-1', quota, logs, refDate);

    const okDrink = validateAllowanceClaim({
      quota,
      usage,
      categoryKind: 'drink',
      quantity: 1,
      estimatedTotalHpp: 8000,
    });
    assert.equal(okDrink.allowed, true);

    const exceedDrink = validateAllowanceClaim({
      quota,
      usage,
      categoryKind: 'drink',
      quantity: 2,
      estimatedTotalHpp: 16000,
    });
    assert.equal(exceedDrink.allowed, false);
    assert.match(exceedDrink.warning ?? '', /Melebihi sisa jatah minuman/);

    const disabledCheck = validateAllowanceClaim({
      quota: { ...quota, is_active: false },
      usage,
      categoryKind: 'food',
      quantity: 1,
      estimatedTotalHpp: 10000,
    });
    assert.equal(disabledCheck.allowed, false);
  });

  it('summarizes monthly employee allowance costs for owner report', () => {
    const monthly = summarizeMonthlyEmployeeAllowances(logs, '2026-11');
    assert.equal(monthly.totalClaims, 2);
    assert.equal(monthly.totalFoodQty, 1);
    assert.equal(monthly.totalDrinkQty, 1);
    assert.equal(monthly.totalHppCost, 18500);
    assert.equal(monthly.totalSellingValue, 60000);
  });

  it('evaluates POS cart allowance: Rp 0 when fully covered, and bills excess nominal when quota exhausted', () => {
    // 1) Within remaining quota (1 drink + 1 food remaining today) -> Rp 0
    const coveredCart: CartItem[] = [
      { menu: drinkMenu, quantity: 1 },
      { menu: foodMenu, quantity: 1 },
    ];
    const fullCovered = evaluateEmployeePosCartAllowance({
      cart: coveredCart,
      employeeId: 'emp-1',
      quota,
      logs,
      inventory: sampleInventory,
      taxEnabled: true,
      taxPercent: 10,
      now: refDate,
    });
    assert.equal(fullCovered.isFullyCovered, true);
    assert.equal(fullCovered.hasExcessBill, false);
    assert.equal(fullCovered.coveredItemsCount, 2);
    assert.equal(fullCovered.billableItemsCount, 0);
    assert.equal(fullCovered.billableTotalAmount, 0);
    assert.equal(fullCovered.allowanceDiscountAmount, 60000);
    assert.equal(fullCovered.remainingDrinkAfter, 0);
    assert.equal(fullCovered.remainingFoodAfter, 0);

    // 2) Partial split: 1 drink remaining today, employee orders 2 drinks -> 1 gratis + 1 tagihan (Rp 28.000 + 10% tax = Rp 30.800)
    const partialCart: CartItem[] = [{ menu: drinkMenu, quantity: 2 }];
    const partialEval = evaluateEmployeePosCartAllowance({
      cart: partialCart,
      employeeId: 'emp-1',
      quota,
      logs,
      inventory: sampleInventory,
      taxEnabled: true,
      taxPercent: 10,
      now: refDate,
    });
    assert.equal(partialEval.isFullyCovered, false);
    assert.equal(partialEval.hasExcessBill, true);
    assert.equal(partialEval.coveredItemsCount, 1);
    assert.equal(partialEval.billableItemsCount, 1);
    assert.equal(partialEval.billableSubtotal, 28000);
    assert.equal(partialEval.billableTaxAmount, 2800);
    assert.equal(partialEval.billableTotalAmount, 30800);
    assert.equal(partialEval.coveredItems[0].quantity, 1);
    assert.equal(partialEval.billableCartItems[0].quantity, 1);
    assert.match(partialEval.exhaustedNotice ?? '', /Jatah minuman hari ini sudah habis/);

    // 3) Fully exhausted daily drink quota (quota=1, already used 1 today) -> full billable charge
    const exhaustedEval = evaluateEmployeePosCartAllowance({
      cart: [{ menu: drinkMenu, quantity: 1 }],
      employeeId: 'emp-1',
      quota: { ...quota, daily_drink_quota: 1 },
      logs,
      inventory: sampleInventory,
      taxEnabled: false,
      taxPercent: 10,
      now: refDate,
    });
    assert.equal(exhaustedEval.coveredItemsCount, 0);
    assert.equal(exhaustedEval.billableItemsCount, 1);
    assert.equal(exhaustedEval.billableTotalAmount, 28000);
    assert.equal(exhaustedEval.hasExcessBill, true);
  });

  it('classifies 1 food + 1 drink with Supabase UUID categories as Rp 0 when daily quota is 1 food + 1 drink', () => {
    const supabaseCategories = [
      { id: 'c8f1a001-kopi', name: 'Kopi & Espresso', icon_name: 'coffee' as const, sort_order: 1 },
      { id: 'c8f1a002-makan', name: 'Makanan Berat', icon_name: 'utensils' as const, sort_order: 2 },
    ];
    const uuidDrink: MenuItem = {
      ...drinkMenu,
      id: 'menu-uuid-drink',
      category_id: 'c8f1a001-kopi',
      name: 'Kopi Susu Signature',
    };
    const uuidFood: MenuItem = {
      ...foodMenu,
      id: 'menu-uuid-food',
      category_id: 'c8f1a002-makan',
      name: 'Nasi Ayam Mentai',
    };
    const dailyOneEachQuota: EmployeeAllowanceQuota = {
      employee_id: 'emp-2',
      daily_food_quota: 1,
      daily_drink_quota: 1,
      monthly_budget_limit: 450000,
      is_active: true,
      updated_at: '2026-11-29T00:00:00.000Z',
    };

    const comboEval = evaluateEmployeePosCartAllowance({
      cart: [
        { menu: uuidDrink, quantity: 1 },
        { menu: uuidFood, quantity: 1 },
      ],
      employeeId: 'emp-2',
      quota: dailyOneEachQuota,
      logs: [],
      inventory: sampleInventory,
      categories: supabaseCategories,
      taxEnabled: true,
      taxPercent: 10,
      now: refDate,
    });

    assert.equal(comboEval.isFullyCovered, true);
    assert.equal(comboEval.hasExcessBill, false);
    assert.equal(comboEval.coveredItemsCount, 2);
    assert.equal(comboEval.billableItemsCount, 0);
    assert.equal(comboEval.billableTotalAmount, 0);
    assert.equal(comboEval.remainingFoodAfter, 0);
    assert.equal(comboEval.remainingDrinkAfter, 0);
  });
});

