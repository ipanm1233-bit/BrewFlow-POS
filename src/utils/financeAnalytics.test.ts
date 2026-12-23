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
  calculateFinanceGroundedValuation,
  computeSafeInventoryItemValuation,
  getFinanceIncomeCategoryLabel,
  isOrderCancelled,
  isOrderRevenueEligible,
  normalizeOrderStatus,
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

  // Finance-grounded Aset & Stok Valuation (anchored to Data Keuangan pur-1 = Rp 480.000)
  assert.equal(m.valuationSource, 'finance_purchases');
  assert.equal(m.totalAssetValue, 0);
  assert.equal(m.assetSkuCount, 0);
  assert.equal(m.totalRawMaterialValue, 480000);
  assert.equal(m.rawMaterialSkuCount, 1);
  assert.equal(m.totalPackagingValue, 0);
  assert.equal(m.totalOperationalStockValue, 0);
  assert.equal(m.totalInventoryValuation, 480000);
  assert.equal(m.lowStockSkuCount, 1); // cup (100 <= 150); asset excluded from low-stock count
});

test('kas keluar hanya menghitung pembelian yang sudah dibayar (tempo belum lunas tidak mengurangi kas)', () => {
  const unpaidTempo: PurchaseRecord = {
    id: 'pur-tempo-unpaid',
    expense_category: 'pembelian_bahan_baku',
    supplier_name: 'Supplier Tempo',
    invoice_number: 'INV-TEMPO-01',
    total_cost: 250000,
    purchased_by_name: 'Owner',
    purchase_date: '2026-11-27T10:00:00Z',
    payment_term: 'tempo',
    payment_status: 'unpaid',
    due_date: '2026-12-11',
    items: [],
  };

  const settledThisMonth: PurchaseRecord = {
    id: 'pur-tempo-settled',
    expense_category: 'pembelian_bahan_baku',
    supplier_name: 'Supplier Tempo',
    invoice_number: 'INV-TEMPO-02',
    total_cost: 300000,
    purchased_by_name: 'Owner',
    purchase_date: '2026-10-20T10:00:00Z', // nota bulan lalu
    payment_term: 'tempo',
    payment_status: 'paid',
    paid_at: '2026-11-05T09:00:00Z', // dibayar bulan ini
    items: [],
  };

  const m = calculateFinanceDashboardMetrics({
    orders: SAMPLE_ORDERS,
    purchases: [...SAMPLE_PURCHASES, unpaidTempo, settledThisMonth],
    financeIncomes: SAMPLE_INCOMES,
    inventory: SAMPLE_INVENTORY,
    menus: SAMPLE_MENUS,
    employeeAllowances: SAMPLE_ALLOWANCES,
    periodFilter: { preset: 'month', now: NOW },
  });

  // Beban akrual tetap lengkap (Laba Rugi), tetapi kas keluar hanya yang sudah dibayar.
  assert.equal(m.rawMaterialPurchases, 730000); // 480.000 + 250.000 (nota bulan ini)
  assert.equal(m.totalPurchaseAccrual, 750000); // + opex 20.000
  assert.equal(m.unpaidPurchaseTotal, 250000);
  // Kas keluar = 500.000 (lunas bulan ini) + 300.000 (tempo bulan lalu yang dibayar bulan ini).
  assert.equal(m.totalCashOutflow, 800000);
  assert.equal(m.netCashFlow, m.totalCashInflow - 800000);
});

test('calculateFinanceGroundedValuation prevents multi-billion inflation from ml/gr stock × package price mismatch', () => {
  // Simulates the exact real-world bug: 190,000 ml (10 galon) × stale Rp 20.000/galon = Rp 3,8 Miliar
  // and 12,000 ml (12 susu) × stale Rp 20.000/pcs = Rp 240 Juta if multiplied blindly!
  const corruptedInventory: InventoryItem[] = [
    {
      id: 'inv-galon',
      sku: 'BB-GLN-001',
      name: 'Air Galon 19L',
      category_type: 'raw_material',
      unit: 'ml',
      current_stock: 190000,
      min_stock_threshold: 19000,
      last_purchase_price: 20000, // corrupted per-galon price on ml item!
      updated_at: '2026-11-29T00:00:00Z',
    },
    {
      id: 'inv-susu',
      sku: 'BB-SSU-001',
      name: 'Susu Fresh Milk',
      category_type: 'raw_material',
      unit: 'ml',
      current_stock: 12000,
      min_stock_threshold: 2000,
      last_purchase_price: 20000, // corrupted per-liter price on ml item!
      updated_at: '2026-11-29T00:00:00Z',
    },
    {
      id: 'inv-mesin',
      sku: 'AS-001',
      name: 'Mesin Espresso',
      category_type: 'asset',
      unit: 'unit',
      current_stock: 2,
      min_stock_threshold: 0,
      last_purchase_price: 25000000,
      updated_at: '2026-11-29T00:00:00Z',
    },
  ];

  const realFinancePurchases: PurchaseRecord[] = [
    {
      id: 'po-asset-1',
      expense_category: 'pembelian_asset',
      supplier_name: 'Mesin Kopi ID',
      invoice_number: 'AST-001',
      total_cost: 25000000,
      purchased_by_name: 'Owner',
      purchase_date: '2026-10-01T10:00:00Z', // earlier month — still counted cumulatively!
      items: [
        {
          inventory_item_id: 'inv-mesin',
          item_name: 'Mesin Espresso',
          unit: 'unit',
          quantity: 1,
          unit_price: 25000000,
          net_line_total: 25000000,
        },
      ],
    },
    {
      id: 'po-raw-1',
      expense_category: 'pembelian_bahan_baku',
      supplier_name: 'Depot Air & Susu',
      invoice_number: 'BB-001',
      total_cost: 440000, // 200k galon + 240k susu
      purchased_by_name: 'Owner',
      purchase_date: '2026-11-28T10:00:00Z',
      items: [
        {
          inventory_item_id: 'inv-galon',
          item_name: 'Air Galon 19L',
          unit: 'pcs',
          quantity: 10,
          unit_price: 20000,
          net_line_total: 200000,
        },
        {
          inventory_item_id: 'inv-susu',
          item_name: 'Susu Fresh Milk',
          unit: 'pcs',
          quantity: 12,
          unit_price: 20000,
          net_line_total: 240000,
        },
      ],
    },
    {
      id: 'po-pack-1',
      expense_category: 'kemasan_perlengkapan',
      supplier_name: 'Supplier Cup',
      invoice_number: 'KM-001',
      total_cost: 160000,
      purchased_by_name: 'Owner',
      purchase_date: '2026-11-28T11:00:00Z',
      items: [],
    },
    {
      id: 'po-opex-1',
      expense_category: 'listrik_air_internet',
      supplier_name: 'PLN',
      invoice_number: 'PLN-001',
      total_cost: 1500000, // Opex must NOT be added to Aset & Stok!
      purchased_by_name: 'Owner',
      purchase_date: '2026-11-28T12:00:00Z',
      items: [],
    },
  ];

  const val = calculateFinanceGroundedValuation(realFinancePurchases, corruptedInventory);
  assert.equal(val.valuationSource, 'finance_purchases');
  assert.equal(val.totalAssetValue, 25000000);
  assert.equal(val.totalRawMaterialValue, 440000);
  assert.equal(val.totalPackagingValue, 160000);
  assert.equal(val.totalInventoryValuation, 25600000); // Exact Rp 25,6 jt, NOT Rp 4,09 Miliar!

  // Per-item safe valuation also protects against unit mismatch
  assert.equal(computeSafeInventoryItemValuation(corruptedInventory[0], realFinancePurchases), 200000);
  assert.equal(computeSafeInventoryItemValuation(corruptedInventory[1], realFinancePurchases), 240000);
  assert.equal(computeSafeInventoryItemValuation(corruptedInventory[2], realFinancePurchases), 25000000);
});

test('calculateFinanceGroundedValuation falls back to inventory snapshot when no Finance stock/asset purchases exist', () => {
  const val = calculateFinanceGroundedValuation(
    [SAMPLE_PURCHASES[1]], // only PLN opex, zero stock/asset purchases
    SAMPLE_INVENTORY
  );
  assert.equal(val.valuationSource, 'inventory_fallback');
  assert.equal(val.totalAssetValue, 45000000);
  assert.equal(val.totalRawMaterialValue, 500000);
  assert.equal(val.totalPackagingValue, 80000);
  assert.equal(val.totalOperationalStockValue, 120000);
  assert.equal(val.totalInventoryValuation, 45700000);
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

test('normalizeOrderStatus, isOrderCancelled, and isOrderRevenueEligible detect standard, localized, and legacy note-marked cancellations', () => {
  assert.equal(normalizeOrderStatus('completed', ''), 'completed');
  assert.equal(normalizeOrderStatus('draft', ''), 'draft');
  assert.equal(normalizeOrderStatus('cancelled', ''), 'cancelled');
  assert.equal(normalizeOrderStatus('CANCELLED', ''), 'cancelled');
  assert.equal(normalizeOrderStatus('canceled', ''), 'cancelled');
  assert.equal(normalizeOrderStatus('batal', ''), 'cancelled');
  assert.equal(normalizeOrderStatus('Dibatalkan', ''), 'cancelled');
  assert.equal(normalizeOrderStatus('void', ''), 'cancelled');
  assert.equal(normalizeOrderStatus('refunded', ''), 'cancelled');
  // Legacy row where DB status stayed completed but notes stamped [DIBATALKAN ...]
  assert.equal(
    normalizeOrderStatus('completed', '[DIBATALKAN oleh Owner: Salah input item]'),
    'cancelled'
  );

  const legacyCancelled = {
    ...SAMPLE_ORDERS[0],
    id: 'ord-legacy-cancel',
    order_number: 'BF-261129-099',
    status: 'completed' as const,
    notes: 'Meja 3 · [DIBATALKAN oleh Manager: Batal pelanggan]',
  };
  assert.equal(isOrderCancelled(legacyCancelled), true);
  assert.equal(isOrderRevenueEligible(legacyCancelled), false);
  assert.equal(isOrderRevenueEligible(SAMPLE_ORDERS[0]), true);
  assert.equal(isOrderRevenueEligible(SAMPLE_ORDERS[1]), false); // draft
  assert.equal(isOrderRevenueEligible(SAMPLE_ORDERS[2]), false); // cancelled
});

test('calculateFinanceDashboardMetrics and buildUnifiedIncomeLedger strictly exclude legacy-cancelled, non-standard cancelled, and cancelled-order-referenced manual incomes', () => {
  const ordersWithEdgeCases: OrderRecord[] = [
    ...SAMPLE_ORDERS,
    {
      ...SAMPLE_ORDERS[0],
      id: 'ord-legacy-note-cancel',
      order_number: 'BF-261129-004',
      total_amount: 120000,
      subtotal: 120000,
      tax_amount: 0,
      status: 'completed',
      notes: '[DIBATALKAN oleh Owner: Salah klik]',
    },
    {
      ...SAMPLE_ORDERS[0],
      id: 'ord-upper-cancel',
      order_number: 'BF-261129-005',
      total_amount: 95000,
      subtotal: 95000,
      tax_amount: 0,
      status: 'CANCELLED' as unknown as OrderRecord['status'],
      notes: '',
    },
  ];

  const incomesWithCancelledRef: FinanceIncomeRecord[] = [
    ...SAMPLE_INCOMES,
    {
      id: 'inc-stale-cancelled-ref',
      category: 'pendapatan_lainnya',
      source_name: 'Sinkron Manual Pesanan Batal',
      reference_number: 'BF-261129-003', // matches ord-cancelled!
      amount: 28000,
      payment_method: 'cash',
      recorded_by_name: 'Owner',
      income_date: '2026-11-29T10:05:00Z',
    },
  ];

  const metrics = calculateFinanceDashboardMetrics({
    orders: ordersWithEdgeCases,
    purchases: SAMPLE_PURCHASES,
    financeIncomes: incomesWithCancelledRef,
    inventory: SAMPLE_INVENTORY,
    menus: SAMPLE_MENUS,
    employeeAllowances: SAMPLE_ALLOWANCES,
    periodFilter: { preset: 'month', now: NOW },
  });

  // Only the 1 truly completed order (Rp 61.600) is counted; none of the cancelled orders or stale manual ref
  assert.equal(metrics.posSalesCount, 1);
  assert.equal(metrics.posSalesNetIncome, 61600);
  assert.equal(metrics.manualTotalIncome, 5300000);
  assert.equal(metrics.totalCashInflow, 5361600);

  const ledger = buildUnifiedIncomeLedger({
    orders: ordersWithEdgeCases,
    financeIncomes: incomesWithCancelledRef,
    periodFilter: { preset: 'month', now: NOW },
  });
  assert.equal(ledger.length, 3);
  assert.equal(ledger.some((r) => r.reference === 'BF-261129-003'), false);
  assert.equal(ledger.some((r) => r.reference === 'BF-261129-004'), false);
  assert.equal(ledger.some((r) => r.reference === 'BF-261129-005'), false);
});

test('HPP order memakai fallback resep bila snapshot unit_hpp 0/kosong (tidak dianggap HPP Rp 0)', () => {
  const legacyOrder: OrderRecord = {
    ...SAMPLE_ORDERS[0],
    id: 'ord-legacy-zero-hpp',
    order_number: 'BF-261129-099',
    items: [
      {
        id: 'oi-legacy',
        menu_id: 'menu-1',
        menu_name: 'Es Kopi Susu',
        quantity: 2,
        unit_price: 28000,
        unit_hpp: 0, // snapshot lama belum terisi
        subtotal: 56000,
      },
    ],
  };
  const m = calculateFinanceDashboardMetrics({
    orders: [legacyOrder],
    purchases: [],
    financeIncomes: [],
    inventory: SAMPLE_INVENTORY,
    menus: SAMPLE_MENUS,
    periodFilter: { preset: 'month', now: NOW },
  });
  assert.equal(m.salesHppCost, 10000); // 2 x (20 gr x Rp 250) = 10.000, bukan 0
  assert.equal(m.grossSalesProfit, 46000);
});

test('petty cash kasir: pembelian hasil konfirmasi tidak dihitung dobel, petty expense masuk opex & kas keluar', () => {
  const linkedPurchase: PurchaseRecord = {
    id: 'pur-from-petty',
    expense_category: 'pembelian_bahan_baku', // mapping kategori petty lama
    supplier_name: 'Petty Cash Operasional',
    invoice_number: 'PC-261129-001',
    total_cost: 50000,
    payment_method: 'cash',
    payment_term: 'cash_immediate',
    payment_status: 'paid',
    paid_at: '2026-11-29T09:00:00Z',
    purchased_by_name: 'Kasir',
    purchase_date: '2026-11-29T09:00:00Z',
    items: [],
  };
  const pettyBase = {
    title: 'Belanja',
    recorded_by_id: 'cashier-1',
    recorded_by_name: 'Kasir',
    recorded_by_role: 'cashier' as const,
    transaction_date: '2026-11-29T09:00:00Z',
  };
  const petty = [
    {
      ...pettyBase,
      id: 'pc-1',
      reference_number: 'PC-261129-001',
      entry_type: 'expense' as const,
      category: 'bahan_darurat' as const,
      amount: 50000,
      finance_approval_status: 'pending' as const,
    },
    {
      ...pettyBase,
      id: 'pc-2',
      reference_number: 'PC-261129-002',
      entry_type: 'expense' as const,
      category: 'utilitas_darurat' as const,
      amount: 20000,
      finance_approval_status: 'confirmed' as const,
    },
    {
      ...pettyBase,
      id: 'pc-3',
      reference_number: 'PC-261129-003',
      entry_type: 'expense' as const,
      category: 'lainnya' as const,
      amount: 30000,
      finance_approval_status: 'rejected' as const,
    },
    {
      ...pettyBase,
      id: 'pc-topup',
      reference_number: 'PC-TOPUP-001',
      entry_type: 'topup' as const,
      category: 'lainnya' as const,
      amount: 100000,
      finance_approval_status: 'confirmed' as const,
    },
  ];

  const m = calculateFinanceDashboardMetrics({
    orders: SAMPLE_ORDERS,
    purchases: [...SAMPLE_PURCHASES, linkedPurchase],
    financeIncomes: SAMPLE_INCOMES,
    inventory: SAMPLE_INVENTORY,
    menus: SAMPLE_MENUS,
    employeeAllowances: SAMPLE_ALLOWANCES,
    pettyCashTransactions: petty,
    periodFilter: { preset: 'month', now: NOW },
  });

  // Pembelian PC-261129-001 (50rb) dikecualikan dari rekap purchase.
  assert.equal(m.rawMaterialPurchases, 480000);
  assert.equal(m.purchaseCount, SAMPLE_PURCHASES.length);
  // Opex = 20.000 (purchase opex) + 50.000 (pending) + 20.000 (confirmed); ditolak & topup diabaikan.
  assert.equal(m.pettyCashExpenseTotal, 70000);
  assert.equal(m.pettyCashExpenseCount, 2);
  assert.equal(m.operatingExpenses, 90000);
  assert.equal(m.totalPurchaseAccrual, 480000 + 90000);
  // Kas keluar = 500.000 pembelian lunas + 70.000 petty cash.
  assert.equal(m.totalCashOutflow, 570000);
  // Laba = 56.000 (penjualan ex-pajak) + 300.000 (catering) - 10.000 (HPP) - 90.000 (opex+petty) - 5.000 (jatah) = 251.000
  assert.equal(m.operatingNetProfit, 251000);
});

test('klaim jatah karyawan via POS: HPP item jatah dipisah dari HPP penjualan (tidak dobel)', () => {
  const orderNumber = 'BF-261129-001';
  const allowanceOrder: OrderRecord = {
    ...SAMPLE_ORDERS[0],
    subtotal: 56000,
    discount_amount: 28000, // 1 porsi ditanggung jatah
    tax_amount: 2800,
    total_amount: 30800,
    notes: '[Jatah Karyawan · Dimas]',
  };
  const linkedLog: EmployeeAllowanceLog = {
    ...SAMPLE_ALLOWANCES[0],
    quantity: 1,
    total_hpp: 5000,
    notes: `Klaim via POS · Order ${orderNumber}`,
  };
  const m = calculateFinanceDashboardMetrics({
    orders: [allowanceOrder],
    purchases: [],
    financeIncomes: [],
    inventory: SAMPLE_INVENTORY,
    menus: SAMPLE_MENUS,
    employeeAllowances: [linkedLog],
    periodFilter: { preset: 'month', now: NOW },
  });

  // Order punya 2 porsi (HPP 10.000), 1 porsi ditanggung jatah -> HPP penjualan 5.000.
  assert.equal(m.salesHppCost, 5000);
  // Seluruh HPP jatah (5.000) tetap menjadi beban jatah karyawan.
  assert.equal(m.employeeAllowanceHpp, 5000);
  assert.equal(m.grossSalesProfit, 28000 - 5000);
  assert.equal(m.operatingNetProfit, 28000 - 5000 - 5000);
});
