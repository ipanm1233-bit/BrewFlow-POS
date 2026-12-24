import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decodePurchaseNotesWithMeta,
  encodePurchaseNotesPreservingConversions,
  encodePurchaseNotesWithMeta,
  hydratePurchaseRowFromDb,
  mergePurchaseWithLocalMeta,
  stripPurchaseNotesMeta,
} from './purchaseMetaSync';

test('encodePurchaseNotesWithMeta and decodePurchaseNotesWithMeta round-trip unpaid status cleanly', () => {
  const encoded = encodePurchaseNotesWithMeta({
    notes: 'Beli susu untuk stok weekend',
    payee_type: 'individual',
    payment_source: 'dana_talang',
    payment_term: 'tempo',
    payment_status: 'unpaid',
    due_date: '2026-12-15',
    paid_by_name: 'Owner Budi',
  });

  assert.match(encoded, /^Beli susu untuk stok weekend\n\[BFMETA:/);

  const decoded = decodePurchaseNotesWithMeta(encoded);
  assert.equal(decoded.cleanNotes, 'Beli susu untuk stok weekend');
  assert.equal(decoded.meta?.payment_status, 'unpaid');
  assert.equal(decoded.meta?.payment_source, 'dana_talang');
  assert.equal(decoded.meta?.payment_term, 'tempo');
  assert.equal(decoded.meta?.payee_type, 'individual');
  assert.equal(decoded.meta?.due_date, '2026-12-15');
  assert.equal(decoded.meta?.paid_by_name, 'Owner Budi');
  assert.equal(stripPurchaseNotesMeta(encoded), 'Beli susu untuk stok weekend');
});

test('hydratePurchaseRowFromDb does NOT fabricate paid status when DB columns are missing', () => {
  const hydrated = hydratePurchaseRowFromDb(
    {
      id: 'po-1',
      expense_category: 'pembelian_bahan_baku',
      supplier_name: 'Supplier Kopi',
      invoice_number: 'INV-100',
      total_cost: 350000,
      payment_method: 'transfer',
      notes: 'Catatan biasa',
      purchased_by_name: 'Neny',
      purchase_date: '2026-12-01T10:00:00.000Z',
    },
    []
  );

  // Missing columns remain undefined so local metadata can safely restore unpaid status
  assert.equal(hydrated.payment_status, undefined);
  assert.equal(hydrated.payment_source, undefined);
  assert.equal(hydrated.payment_term, undefined);
  assert.equal(hydrated.payee_type, undefined);
  assert.equal(hydrated.notes, 'Catatan biasa');

  const merged = mergePurchaseWithLocalMeta(hydrated, {
    payment_status: 'unpaid',
    payment_source: 'dana_talang',
    payment_term: 'tempo',
    payee_type: 'individual',
    paid_by_name: 'Neny',
  });

  assert.equal(merged.payment_status, 'unpaid');
  assert.equal(merged.payment_source, 'dana_talang');
  assert.equal(merged.payment_term, 'tempo');
  assert.equal(merged.payee_type, 'individual');
  assert.equal(merged.paid_by_name, 'Neny');
});

test('hydratePurchaseRowFromDb restores unpaid status from BFMETA even when DB column defaulted to paid', () => {
  const encodedNotes = encodePurchaseNotesWithMeta({
    notes: 'Tagihan listrik Desember',
    payment_status: 'unpaid',
    payment_source: 'owner_lain',
    payment_term: 'tempo',
    paid_by_name: 'Owner 2',
  });

  const hydrated = hydratePurchaseRowFromDb(
    {
      id: 'po-2',
      expense_category: 'utilitas',
      supplier_name: 'PLN',
      invoice_number: 'INV-200',
      total_cost: 900000,
      payment_method: 'transfer',
      // Simulates Postgres DEFAULT 'paid' / 'kas_cafe' when fallback insert omitted newer columns
      payment_status: 'paid',
      payment_source: 'kas_cafe',
      notes: encodedNotes,
      purchased_by_name: 'Admin',
      purchase_date: '2026-12-01T10:00:00.000Z',
    },
    []
  );

  assert.equal(hydrated.payment_status, 'unpaid');
  assert.equal(hydrated.payment_source, 'owner_lain');
  assert.equal(hydrated.payment_term, 'tempo');
  assert.equal(hydrated.paid_by_name, 'Owner 2');
  assert.equal(hydrated.paid_at, undefined);
  assert.equal(hydrated.notes, 'Tagihan listrik Desember');
});

test('mergePurchaseWithLocalMeta prefers local unpaid status when fallback_only is true', () => {
  const dbRowWithDefault = hydratePurchaseRowFromDb(
    {
      id: 'po-3',
      expense_category: 'pembelian_bahan_baku',
      supplier_name: 'Roastery',
      invoice_number: 'INV-300',
      total_cost: 450000,
      payment_method: 'transfer',
      payment_status: 'paid',
      payment_source: 'kas_cafe',
      notes: '',
      purchased_by_name: 'Admin',
      purchase_date: '2026-12-01T10:00:00.000Z',
    },
    []
  );

  const merged = mergePurchaseWithLocalMeta(dbRowWithDefault, {
    payment_status: 'unpaid',
    payment_source: 'dana_talang',
    payment_term: 'tempo',
    fallback_only: true,
  });

  assert.equal(merged.payment_status, 'unpaid');
  assert.equal(merged.payment_source, 'dana_talang');
  assert.equal(merged.paid_at, undefined);
});

test('encodePurchaseNotesPreservingConversions & hydratePurchaseRowFromDb round-trip item unit conversions without altering original qty or total_cost', () => {
  const encodedNotes = encodePurchaseNotesPreservingConversions({
    notes: 'Belanja mingguan susu & galon',
    items: [
      {
        inventory_item_id: 'inv-susu',
        item_name: 'Susu Fresh Milk',
        unit: 'pcs',
        quantity: 12,
        unit_price: 20000,
        stock_unit: 'ml',
        stock_conversion_factor: 1000,
        stock_quantity: 12000,
        stock_unit_price: 20,
      },
      {
        inventory_item_id: 'inv-galon',
        item_name: 'Galon Air',
        unit: 'pcs',
        quantity: 2,
        unit_price: 20000,
        stock_unit: 'ml',
        stock_conversion_factor: 19000,
        stock_quantity: 38000,
        stock_unit_price: 1.05,
      },
    ],
  });

  const hydrated = hydratePurchaseRowFromDb(
    {
      id: 'po-conv-1',
      expense_category: 'pembelian_bahan_baku',
      supplier_name: 'Agen Susu',
      invoice_number: 'INV-CONV-1',
      total_cost: 280000,
      payment_method: 'transfer',
      payment_status: 'paid',
      notes: encodedNotes,
      purchased_by_name: 'Owner',
      purchase_date: '2026-12-01T10:00:00.000Z',
    },
    [
      {
        inventory_item_id: 'inv-susu',
        item_name: 'Susu Fresh Milk',
        unit: 'pcs',
        quantity: 12,
        unit_price: 20000,
      },
      {
        inventory_item_id: 'inv-galon',
        item_name: 'Galon Air',
        unit: 'pcs',
        quantity: 2,
        unit_price: 20000,
      },
    ]
  );

  assert.equal(hydrated.notes, 'Belanja mingguan susu & galon');
  assert.equal(hydrated.total_cost, 280000);
  assert.equal(hydrated.items[0].quantity, 12);
  assert.equal(hydrated.items[0].unit, 'pcs');
  assert.equal(hydrated.items[0].stock_unit, 'ml');
  assert.equal(hydrated.items[0].stock_conversion_factor, 1000);
  assert.equal(hydrated.items[0].stock_quantity, 12000);
  assert.equal(hydrated.items[0].stock_unit_price, 20);

  assert.equal(hydrated.items[1].quantity, 2);
  assert.equal(hydrated.items[1].unit, 'pcs');
  assert.equal(hydrated.items[1].stock_unit, 'ml');
  assert.equal(hydrated.items[1].stock_conversion_factor, 19000);
  assert.equal(hydrated.items[1].stock_quantity, 38000);
  assert.equal(hydrated.items[1].stock_unit_price, 1.05);
});

test('encodePurchaseNotesPreservingConversions keeps identity conversion (factor 1, unit sama) across hydration', () => {
  const encodedNotes = encodePurchaseNotesPreservingConversions({
    notes: 'Beli galon',
    items: [
      {
        inventory_item_id: 'inv-galon',
        item_name: 'Galon Air Mineral',
        unit: 'pcs',
        quantity: 2,
        unit_price: 20000,
        net_line_total: 40000,
        stock_unit: 'pcs',
        stock_conversion_factor: 1,
        stock_quantity: 2,
        stock_unit_price: 20000,
      },
    ],
  });
  assert.match(encodedNotes, /\[BFMETA:/);

  const hydrated = hydratePurchaseRowFromDb(
    {
      id: 'po-ident-1',
      expense_category: 'pembelian_bahan_baku',
      supplier_name: 'Depot Air',
      invoice_number: 'INV-IDENT-1',
      total_cost: 40000,
      payment_method: 'transfer',
      payment_status: 'paid',
      notes: encodedNotes,
      purchased_by_name: 'Owner',
      purchase_date: '2026-12-01T10:00:00.000Z',
    },
    [
      {
        inventory_item_id: 'inv-galon',
        item_name: 'Galon Air Mineral',
        unit: 'pcs',
        quantity: 2,
        unit_price: 20000,
      },
    ]
  );
  assert.equal(hydrated.notes, 'Beli galon');
  assert.equal(hydrated.total_cost, 40000);
  assert.equal(hydrated.items[0].quantity, 2);
  assert.equal(hydrated.items[0].unit, 'pcs');
  assert.equal(hydrated.items[0].stock_unit, 'pcs');
  assert.equal(hydrated.items[0].stock_conversion_factor, 1);
  assert.equal(hydrated.items[0].stock_quantity, 2);
  assert.equal(hydrated.items[0].stock_unit_price, 20000);
});

test('encodePurchaseNotesPreservingConversions and hydratePurchaseRowFromDb preserve Input Bebas skip_inventory_sync across reloads', () => {
  const encodedNotes = encodePurchaseNotesPreservingConversions({
    notes: 'Beli mendadak di warung sebelah',
    items: [
      {
        inventory_item_id: null,
        item_name: 'Es Batu Kristal Darurat',
        unit: 'kantong',
        quantity: 1,
        unit_price: 15000,
        skip_inventory_sync: true,
      },
      {
        inventory_item_id: 'inv-susu',
        item_name: 'Susu Fresh Milk',
        unit: 'ml',
        quantity: 2000,
        unit_price: 22,
      },
    ],
  });

  const hydrated = hydratePurchaseRowFromDb(
    {
      id: 'po-free-roundtrip',
      expense_category: 'pembelian_bahan_baku',
      supplier_name: 'Warung Sebelah',
      invoice_number: 'INV-FREE-1',
      total_cost: 59000,
      payment_method: 'cash',
      payment_status: 'paid',
      notes: encodedNotes,
      purchased_by_name: 'Owner',
      purchase_date: '2026-11-15T05:00:00.000Z',
    },
    [
      {
        inventory_item_id: null,
        item_name: 'Es Batu Kristal Darurat',
        unit: 'kantong',
        quantity: 1,
        unit_price: 15000,
      },
      {
        inventory_item_id: 'inv-susu',
        item_name: 'Susu Fresh Milk',
        unit: 'ml',
        quantity: 2000,
        unit_price: 22,
      },
    ]
  );

  assert.equal(hydrated.notes, 'Beli mendadak di warung sebelah');
  assert.equal(hydrated.items[0].skip_inventory_sync, true);
  assert.equal(hydrated.items[1].skip_inventory_sync, undefined);
});

test('hydratePurchaseRowFromDb keeps detached deleted-inventory lines skipped even when PostgreSQL reorders purchase_items rows', () => {
  const encodedNotes = encodePurchaseNotesPreservingConversions({
    notes: 'Belanja mingguan',
    items: [
      {
        id: 'pi-deleted-syrup',
        inventory_item_id: null,
        item_name: 'Sirup Hazelnut Lama',
        unit: 'ml',
        quantity: 1000,
        unit_price: 45,
        skip_inventory_sync: true,
      },
      {
        id: 'pi-other-milk',
        inventory_item_id: null,
        item_name: 'Susu Fresh Milk',
        unit: 'ml',
        quantity: 2000,
        unit_price: 22,
      },
    ],
  });

  // Simulate PostgreSQL MVCC returning rows in reversed order after ON DELETE SET NULL
  const hydrated = hydratePurchaseRowFromDb(
    {
      id: 'po-reordered',
      expense_category: 'pembelian_bahan_baku',
      supplier_name: 'Supplier Kopi',
      invoice_number: 'INV-REORD-1',
      total_cost: 89000,
      payment_method: 'transfer',
      payment_status: 'paid',
      notes: encodedNotes,
      purchased_by_name: 'Owner',
      purchase_date: '2026-12-01T05:00:00.000Z',
    },
    [
      {
        id: 'pi-other-milk',
        inventory_item_id: null,
        item_name: 'Susu Fresh Milk',
        unit: 'ml',
        quantity: 2000,
        unit_price: 22,
      },
      {
        id: 'pi-deleted-syrup',
        inventory_item_id: null,
        item_name: 'Sirup Hazelnut Lama',
        unit: 'ml',
        quantity: 1000,
        unit_price: 45,
      },
    ]
  );

  assert.equal(hydrated.items[0].item_name, 'Susu Fresh Milk');
  assert.equal(hydrated.items[0].skip_inventory_sync, undefined);
  assert.equal(hydrated.items[1].item_name, 'Sirup Hazelnut Lama');
  assert.equal(hydrated.items[1].skip_inventory_sync, true);
});

test('mergePurchaseWithLocalMeta keeps Supabase-detached skip_inventory_sync lines even when localStorage cache has stale inventory_item_id', () => {
  const fromDb = {
    id: 'po-cross-device',
    expense_category: 'pembelian_bahan_baku' as const,
    supplier_name: 'Supplier Kopi',
    invoice_number: 'INV-XD-1',
    total_cost: 45000,
    payment_method: 'transfer' as const,
    payment_status: 'paid' as const,
    purchased_by_name: 'Owner',
    purchase_date: '2026-12-01T05:00:00.000Z',
    items: [
      {
        id: 'pi-syrup-1',
        inventory_item_id: null,
        item_name: 'Sirup Hazelnut',
        unit: 'ml',
        quantity: 1000,
        unit_price: 45,
        skip_inventory_sync: true,
      },
    ],
  };

  const merged = mergePurchaseWithLocalMeta(fromDb, {
    items: [
      {
        id: 'pi-syrup-1',
        inventory_item_id: 'old-deleted-inv-uuid',
        item_name: 'Sirup Hazelnut',
        unit: 'ml',
        quantity: 1000,
        unit_price: 45,
      },
    ],
  });

  assert.equal(merged.items[0].inventory_item_id, null);
  assert.equal(merged.items[0].skip_inventory_sync, true);
});

