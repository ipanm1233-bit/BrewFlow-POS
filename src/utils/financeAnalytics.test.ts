import test from 'node:test';
import assert from 'node:assert/strict';
import type {
  EmployeeAllowanceLog,
  FinanceIncomeRecord,
  InventoryItem,
  MenuItem,
  OrderRecord,
  PurchaseRecord,
} from '../types';
import {
  buildUnifiedIncomeLedger,
  calculateFinanceDashboardMetrics,
  getFinanceIncomeCategoryLabel,
} from './financeAnalytics';

const NOW = new Date('2026-11-29T12:00:00Z');

const SAMPLE_INVENTORY: InventoryItem[] = [
  {
    id: 'inv-beans',
    sku: 'RM-01',
    name: 'Biji Kopi Arabica',
    category_type: 'raw_material',
    unit: 'gr',
    current_stock: 2000,
    min_stock_threshold: 500,
    last_purchase_price: 250, // Rp 500.000
    updated_at: '2026-11-29T00:00:00Z',
  },
  {
    id: 'inv-cup',
    sku: 'PK-01',
    name: 'Cup 16oz',
    category_type: 'packaging',
    unit: 'pcs',
    current_stock: 100,
    min_stock_threshold: 150, // low stock!
    last_purchase_price: 800, // Rp 80.000
    updated_at: '2026-11-29T00:00:00Z',
  },
  {
    id: 'inv-espresso',
    sku: 'AS-01',
    name: 'Mesin Espresso 2 Group',
    category_type: 'asset',
    unit: 'unit',
    current_stock: 1,
    min_stock_threshold: 1,
    last_purchase_price: 45000000, // Rp 45.000.000
    updated_at: '2026-11-29T00:00:00Z',
  },
  {
    id: 'inv-tissue',
    sku: 'OP-01',
    name: 'Tissue Bar',
    category_type: 'operational',
    unit: 'pack',
    current_stock: 10,
    min_stock_threshold: 2,
    last_purchase_price: 12000, // Rp 120.000
    updated_at: '2026-11-29T00:00:00Z',
  },
];

const SAMPLE_MENUS: MenuItem[] = [
  {
    id: 'menu-1',
    name: 'Es Kopi Susu',
    description: 'Signature iced coffee',
    category_id: 'cat-1',
    selling_price: 28000,
    is_available: true,
    visual_tone: 'latte',
    image_url: '',
    recipes: [{ id: 'rec-1', menu_id: 'menu-1', inventory_item_id: 'inv-beans', quantity_needed: 20 }], // HPP = 20 * 250 = 5.000
  },
];

const SAMPLE_ORDERS: OrderRecord[] = [
  {
    id: 'ord-1',
    order_number: 'BF-261129-001',
    cashier_id: 'emp-1',
    cashier_name: 'Dimas',
    customer_id: null,
    customer_name: null,
    order_type: 'dine_in',
    table_number: 'Meja 01',
    subtotal: 56000,
    discount_amount: 0,
    tax_amount: 5600,
    total_amount: 61600,
    payment_method: 'qris',
    status: 'completed',
    notes: '',
    items: [
      {
        id: 'oi-1',
        menu_id: 'menu-1',
        menu_name: 'Es Kopi Susu',
        quantity: 2,
        unit_price: 28000,
        unit_hpp: 5000,
        subtotal: 56000,
      },
    ],
    created_at: '2026-11-29T08:00:00Z',
  },
  {
    id: 'ord-draft',
    order_number: 'BF-261129-002',
    cashier_id: 'emp-1',
    cashier_name: 'Dimas',
    customer_id: null,
    customer_name: null,
    order_type: 'takeaway',
    table_number: '',
    subtotal: 28000,
    discount_amount: 0,
    tax_amount: 0,
    total_amount: 28000,
    payment_method: 'cash',
    status: 'draft', // must be excluded
    notes: '',
    items: [],
    created_at: '2026-11-29T09:00:00Z',
  },
  {
    id: 'ord-cancelled',
    order_number: 'BF-261129-003',
    cashier_id: 'emp-1',
    cashier_name: 'Dimas',
    customer_id: null,
    customer_name: null,
    order_type: 'takeaway',
    table_number: '',
    subtotal: 28000,
    discount_amount: 0,
    tax_amount: 0,
    total_amount: 28000,
    payment_method: 'cash',
    status: 'cancelled', // must be excluded
    notes: '',
    items: [],
    created_at: '2026-11-29T10:00:00Z',
  },
];

const SAMPLE_PURCHASES: PurchaseRecord[] = [
  {
    id: 'pur-1',
    expense_category: 'pembelian_bahan_baku',
    supplier_name: 'Roastery Nusantara',
    invoice_number: 'INV-01',
    total_cost: 480000,
    total_item_discount: 20000,
    marketplace_voucher_discount: 10000,
    purchased_by_name: 'Owner',
    purchase_date: '2026-11-28T10:00:00Z',
    items: [],
  },
  {
    id: 'pur-2',
    expense_category: 'listrik_air_internet',
    supplier_name: 'PLN',
    invoice_number: 'PLN-11',
    total_cost: 20000,
    purchased_by_name: 'Owner',
    purchase_date: '2026-11-28T11:00:00Z',
    items: [],
  },
];

const SAMPLE_INCOMES: FinanceIncomeRecord[] = [
  {
    id: 'inc-1',
    category: 'investor',
    source_name: 'Investor A',
    reference_number: 'INV-CAP-01',
    amount: 5000000,
    payment_method: 'transfer',
    recorded_by_name: 'Owner',
    income_date: '2026-11-25T10:00:00Z',
  },
  {
    id: 'inc-2',
    category: 'catering_event',
    source_name: 'PT Maju Bersama',
    reference_number: 'EVT-02',
    amount: 300000,
    payment_method: 'transfer',
    recorded_by_name: 'Owner',
    income_date: '2026-11-29T11:00:00Z',
  },
];

const SAMPLE_ALLOWANCES: EmployeeAllowanceLog[] = [
  {
    id: 'alw-1',
    employee_id: 'emp-1',
    employee_name: 'Dimas',
    menu_id: 'menu-1',
    menu_name: 'Es Kopi Susu',
    category_kind: 'drink',
    quantity: 1,
    unit_hpp: 5000,
    total_hpp: 5000,
    selling_price_value: 28000,
    recorded_by_name: 'Owner',
    consumed_at: '2026-11-29T07:00:00Z',
  },
];

test('calculateFinanceDashboardMetrics integrates POS sales, manual income, expenses, P&L, and real-time asset/raw material valuations', () => {
  const m = calculateFinanceDashboardMetrics({
    orders: SAMPLE_ORDERS,
    purchases: SAMPLE_PURCHASES,
    financeIncomes: SAMPLE_INCOMES,
    inventory: SAMPLE_INVENTORY,
    menus: SAMPLE_MENUS,
    employeeAllowances: SAMPLE_ALLOWANCES,
    periodFilter: { preset: 'month', now: NOW },
  });

  // Only completed order counted (draft & cancelled ignored)
  assert.equal(m.posSalesCount, 1);
  assert.equal(m.posSalesNetIncome, 61600);
  assert.equal(m.posSalesTax, 5600);
  assert.equal(m.salesHppCost, 10000); // 2 * 5000
  assert.equal(m.grossSalesProfit, 46000); // (61600 - 5600) - 10000

  // Manual income split properly between operating (catering) and capital (investor)
  assert.equal(m.manualOperatingIncome, 300000);
  assert.equal(m.manualCapitalIncome, 5000000);
  assert.equal(m.manualTotalIncome, 5300000);
  assert.equal(m.totalCashInflow, 5361600);

  // Expenses & savings
  assert.equal(m.rawMaterialPurchases, 480000);
  assert.equal(m.operatingExpenses, 20000);
  assert.equal(m.totalCashOutflow, 500000);
  assert.equal(m.totalPurchaseDiscountSaved, 30000);
  assert.equal(m.employeeAllowanceHpp, 5000);

  // Operating P&L = 56000 (ex tax) + 300000 (catering) - 10000 (HPP) - 20000 (opex) - 5000 (allowance) = 321000
  assert.equal(m.operatingNetProfit, 321000);
  // Net Cash Flow = 5361600 - 500000 = 4861600
  assert.equal(m.netCashFlow, 4861600);

  // Real-time Inventory & Asset Valuations
  assert.equal(m.totalAssetValue, 45000000);
  assert.equal(m.assetSkuCount, 1);
  assert.equal(m.totalRawMaterialValue, 500000);
  assert.equal(m.rawMaterialSkuCount, 1);
  assert.equal(m.totalPackagingValue, 80000);
  assert.equal(m.totalOperationalStockValue, 120000);
  assert.equal(m.totalInventoryValuation, 45700000);
  assert.equal(m.lowStockSkuCount, 1); // cup (100 <= 150); asset excluded from low-stock count
});

test('buildUnifiedIncomeLedger merges completed POS orders and manual incomes sorted newest first', () => {
  const rows = buildUnifiedIncomeLedger({
    orders: SAMPLE_ORDERS,
    financeIncomes: SAMPLE_INCOMES,
    periodFilter: { preset: 'month', now: NOW },
  });

  assert.equal(rows.length, 3); // 1 completed order + 2 manual incomes
  assert.equal(rows[0].sourceType, 'manual');
  assert.equal(rows[0].reference, 'EVT-02');
  assert.equal(rows[1].sourceType, 'pos_auto');
  assert.equal(rows[1].reference, 'BF-261129-001');
  assert.equal(rows[2].categoryLabel, getFinanceIncomeCategoryLabel('investor'));
});
