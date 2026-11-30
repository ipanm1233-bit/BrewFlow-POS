import type {
  Category,
  Customer,
  InventoryItem,
  MenuItem,
  OrderRecord,
  PurchaseRecord,
  StockOpnameLog,
} from '../types';

export const TEST_CATEGORIES: Category[] = [
  { id: 'all', name: 'Semua', icon_name: 'grid', sort_order: 0 },
  { id: 'cat-coffee', name: 'Kopi', icon_name: 'coffee', sort_order: 1 },
  { id: 'cat-non-coffee', name: 'Non-Kopi', icon_name: 'cup-soda', sort_order: 2 },
  { id: 'cat-food', name: 'Makanan', icon_name: 'utensils', sort_order: 3 },
  { id: 'cat-snack', name: 'Snack', icon_name: 'cookie', sort_order: 4 },
];

export const TEST_INVENTORY: InventoryItem[] = [
  {
    id: 'inv-beans',
    name: 'Biji Kopi House Blend Arabica',
    sku: 'RM-KOP-01',
    category_type: 'raw_material',
    unit: 'gr',
    current_stock: 4200,
    min_stock_threshold: 1000,
    last_purchase_price: 260,
    updated_at: '2026-11-25T07:30:00Z',
  },
  {
    id: 'inv-milk',
    name: 'Susu Fresh Milk Full Cream',
    sku: 'RM-SUS-01',
    category_type: 'raw_material',
    unit: 'ml',
    current_stock: 1800,
    min_stock_threshold: 3000,
    last_purchase_price: 24,
    updated_at: '2026-11-25T07:30:00Z',
  },
  {
    id: 'inv-aren',
    name: 'Sirup Gula Aren Organik',
    sku: 'RM-SYR-01',
    category_type: 'raw_material',
    unit: 'ml',
    current_stock: 1650,
    min_stock_threshold: 500,
    last_purchase_price: 45,
    updated_at: '2026-11-25T07:30:00Z',
  },
  {
    id: 'inv-cup-iced',
    name: 'Cup PET 16oz + Flat Lid',
    sku: 'PK-CUP-16',
    category_type: 'packaging',
    unit: 'pcs',
    current_stock: 85,
    min_stock_threshold: 100,
    last_purchase_price: 950,
    updated_at: '2026-11-25T07:15:00Z',
  },
  {
    id: 'inv-croissant',
    name: 'Butter Croissant Bake-off',
    sku: 'RM-PST-01',
    category_type: 'raw_material',
    unit: 'pcs',
    current_stock: 22,
    min_stock_threshold: 10,
    last_purchase_price: 11500,
    updated_at: '2026-11-25T06:00:00Z',
  },
];

export const TEST_MENUS: MenuItem[] = [
  {
    id: 'menu-1',
    category_id: 'cat-coffee',
    name: 'Es Kopi Susu Gula Aren',
    description: 'Double ristretto, susu segar dingin, dan gula aren organik',
    selling_price: 28000,
    is_available: true,
    visual_tone: 'latte',
    recipes: [
      { id: 'rec-1a', menu_id: 'menu-1', inventory_item_id: 'inv-beans', quantity_needed: 18 },
      { id: 'rec-1b', menu_id: 'menu-1', inventory_item_id: 'inv-milk', quantity_needed: 120 },
      { id: 'rec-1c', menu_id: 'menu-1', inventory_item_id: 'inv-aren', quantity_needed: 25 },
      { id: 'rec-1d', menu_id: 'menu-1', inventory_item_id: 'inv-cup-iced', quantity_needed: 1 },
    ],
  },
  {
    id: 'menu-2',
    category_id: 'cat-coffee',
    name: 'Iced Americano',
    description: 'Espresso Arabica 100% dengan air mineral dingin',
    selling_price: 24000,
    is_available: true,
    visual_tone: 'espresso',
    recipes: [
      { id: 'rec-2a', menu_id: 'menu-2', inventory_item_id: 'inv-beans', quantity_needed: 18 },
      { id: 'rec-2b', menu_id: 'menu-2', inventory_item_id: 'inv-cup-iced', quantity_needed: 1 },
    ],
  },
  {
    id: 'menu-3',
    category_id: 'cat-snack',
    name: 'French Butter Croissant',
    description: 'Croissant mentega renyah',
    selling_price: 26000,
    is_available: true,
    visual_tone: 'pastry',
    recipes: [
      { id: 'rec-3a', menu_id: 'menu-3', inventory_item_id: 'inv-croissant', quantity_needed: 1 },
    ],
  },
];

export const TEST_CUSTOMERS: Customer[] = [
  {
    id: 'cust-test-1',
    name: 'Pelanggan Uji',
    phone_number: '081200001111',
    email: 'pelanggan@example.com',
    points: 420,
    tier: 'Gold',
    total_spent: 4280000,
    created_at: '2025-07-12T10:20:00Z',
  },
];

export const TEST_ORDERS: OrderRecord[] = [
  {
    id: 'ord-test-1',
    order_number: 'BF-261125-004',
    cashier_id: 'emp-01',
    cashier_name: 'Kasir Uji',
    customer_id: 'cust-test-1',
    customer_name: 'Pelanggan Uji',
    order_type: 'dine_in',
    table_number: 'Meja 04',
    subtotal: 82000,
    discount_amount: 8200,
    tax_amount: 7380,
    total_amount: 81180,
    payment_method: 'qris',
    status: 'completed',
    notes: '',
    items: [
      {
        id: 'oi-1',
        menu_id: 'menu-1',
        menu_name: 'Es Kopi Susu Gula Aren',
        quantity: 2,
        unit_price: 28000,
        subtotal: 56000,
      },
      {
        id: 'oi-2',
        menu_id: 'menu-3',
        menu_name: 'French Butter Croissant',
        quantity: 1,
        unit_price: 26000,
        subtotal: 26000,
      },
    ],
    created_at: '2026-11-25T10:15:00Z',
  },
];

export const TEST_PURCHASES: PurchaseRecord[] = [
  {
    id: 'po-test-1',
    expense_category: 'pembelian_bahan_baku',
    supplier_name: 'Supplier Uji',
    invoice_number: 'INV-TEST-001',
    total_cost: 1300000,
    payment_method: 'transfer',
    purchased_by_name: 'Owner Uji',
    purchase_date: '2026-11-24T11:30:00Z',
    items: [
      {
        inventory_item_id: 'inv-beans',
        item_name: 'Biji Kopi House Blend Arabica',
        unit: 'gr',
        quantity: 5000,
        unit_price: 260,
      },
    ],
  },
];

export const TEST_OPNAME_LOGS: StockOpnameLog[] = [
  {
    id: 'oplog-test-1',
    schedule_title: 'Opname Harian Uji',
    performed_by_name: 'Manager Uji',
    notes: 'Pemeriksaan rutin',
    total_items_checked: 5,
    discrepancy_count: 1,
    completed_at: '2026-11-24T21:45:00Z',
  },
];
