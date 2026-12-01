import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { FinanceIncomeRecord, InventoryItem, PurchaseRecord } from '../types';
import {
  applyPurchaseEditDeltaToInventory,
  buildIncomeEditSummary,
  buildPurchaseEditSummary,
  createFinanceActivityLogEntry,
  reversePurchaseFromInventory,
} from './financeAuditLog.ts';

const SAMPLE_INVENTORY: InventoryItem[] = [
  {
    id: 'inv-kopi',
    name: 'Biji Kopi Arabica',
    sku: 'BB-KOP-001',
    category_type: 'raw_material',
    unit: 'gr',
    current_stock: 2000,
    min_stock_threshold: 400,
    last_purchase_price: 250,
    updated_at: '2026-11-01T10:00:00.000Z',
  },
];

const SAMPLE_PURCHASE: PurchaseRecord = {
  id: 'po-1',
  expense_category: 'pembelian_bahan_baku',
  supplier_name: 'Kopi Nusantara',
  invoice_number: 'INV-001',
  total_cost: 500000,
  payment_method: 'transfer',
  notes: 'Pembelian awal',
  purchased_by_name: 'Owner BrewFlow',
  purchase_date: '2026-11-01T10:00:00.000Z',
  items: [
    {
      inventory_item_id: 'inv-kopi',
      item_name: 'Biji Kopi Arabica',
      unit: 'gr',
      quantity: 2000,
      unit_price: 250,
      net_line_total: 500000,
    },
  ],
};

describe('financeAuditLog helpers', () => {
  it('buildPurchaseEditSummary describes modified invoice, supplier, total, and item updates', () => {
    const updated: PurchaseRecord = {
      ...SAMPLE_PURCHASE,
      supplier_name: 'Roastery Mandiri',
      total_cost: 600000,
      notes: 'Harga terbaru',
      items: [
        {
          ...SAMPLE_PURCHASE.items[0],
          quantity: 2400,
          net_line_total: 600000,
        },
      ],
    };
    const summary = buildPurchaseEditSummary(SAMPLE_PURCHASE, updated);
    assert.ok(summary.includes('Supplier "Kopi Nusantara" → "Roastery Mandiri"'));
    assert.ok(summary.includes('Rp 500.000 → Rp 600.000'));
    assert.ok(summary.includes('Catatan diperbarui'));
  });

  it('buildIncomeEditSummary describes modified source, category, and nominal', () => {
    const before: FinanceIncomeRecord = {
      id: 'inc-1',
      category: 'investor',
      source_name: 'Bpk. Hendra',
      reference_number: 'INC-001',
      amount: 10000000,
      payment_method: 'transfer',
      notes: 'Termin 1',
      recorded_by_name: 'Owner BrewFlow',
      income_date: '2026-11-02T10:00:00.000Z',
    };
    const after: FinanceIncomeRecord = {
      ...before,
      category: 'tambahan_modal',
      amount: 12500000,
    };
    const summary = buildIncomeEditSummary(before, after);
    assert.ok(summary.includes('Nominal Rp 10.000.000 → Rp 12.500.000'));
    assert.ok(summary.includes('Kategori'));
  });

  it('createFinanceActivityLogEntry stamps actor name and role accurately', () => {
    const entry = createFinanceActivityLogEntry({
      action: 'delete',
      targetType: 'expense',
      recordId: 'po-1',
      referenceNumber: 'INV-001',
      recordTitle: 'Kopi Nusantara · Pembelian Bahan Baku',
      amountBefore: 500000,
      summary: 'Data pengeluaran dihapus permanen dari keuangan.',
      actor: { id: 'emp-owner', name: 'Paris Rama', role: 'owner' },
    });
    assert.equal(entry.action, 'delete');
    assert.equal(entry.target_type, 'expense');
    assert.equal(entry.actor_name, 'Paris Rama');
    assert.equal(entry.actor_role, 'owner');
    assert.equal(entry.amount_before, 500000);
  });

  it('applyPurchaseEditDeltaToInventory adjusts stock delta and latest unit price cleanly', () => {
    const edited: PurchaseRecord = {
      ...SAMPLE_PURCHASE,
      total_cost: 675000,
      items: [
        {
          ...SAMPLE_PURCHASE.items[0],
          quantity: 2500,
          unit_price: 270,
          net_line_total: 675000,
        },
      ],
    };
    const { updatedInventory, touchedIds } = applyPurchaseEditDeltaToInventory(
      SAMPLE_INVENTORY,
      SAMPLE_PURCHASE,
      edited
    );
    assert.deepEqual(touchedIds, ['inv-kopi']);
    assert.equal(updatedInventory[0].current_stock, 2500);
    assert.equal(updatedInventory[0].last_purchase_price, 270);
  });

  it('reversePurchaseFromInventory subtracts deleted purchase quantity clamped at 0', () => {
    const { updatedInventory, touchedIds } = reversePurchaseFromInventory(
      SAMPLE_INVENTORY,
      SAMPLE_PURCHASE
    );
    assert.deepEqual(touchedIds, ['inv-kopi']);
    assert.equal(updatedInventory[0].current_stock, 0);
  });
});
