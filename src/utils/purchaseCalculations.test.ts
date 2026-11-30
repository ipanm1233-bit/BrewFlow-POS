import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateInvoiceBreakdown,
  getDefaultPackageSizeForUnit,
  toPurchaseItemRecords,
} from './purchaseCalculations';

describe('purchaseCalculations invoice auto-split & marketplace discounts', () => {
  it('splits invoice package count x gramasi and derives accurate Rp/gr unit price', () => {
    const summary = calculateInvoiceBreakdown({
      channel: 'offline',
      lines: [
        {
          inventory_item_id: 'inv-beans',
          item_name: 'Espresso House Blend',
          unit: 'gr',
          package_count: 2,
          package_size: 1000,
          package_label: 'Bag 1kg',
          invoice_line_price: 520000,
          item_discount: 0,
        },
      ],
    });

    assert.equal(summary.subtotal_before_discount, 520000);
    assert.equal(summary.net_invoice_total, 520000);
    assert.equal(summary.lines[0].total_base_quantity, 2000);
    assert.equal(summary.lines[0].effective_unit_price, 260);
  });

  it('records marketplace product discount, voucher, shipping, and service fees accurately', () => {
    const summary = calculateInvoiceBreakdown({
      channel: 'marketplace',
      marketplace_name: 'Shopee',
      lines: [
        {
          inventory_item_id: 'inv-milk',
          item_name: 'Fresh Milk Full Cream',
          unit: 'ml',
          package_count: 10,
          package_size: 1000,
          invoice_line_price: 240000,
          item_discount: 20000, // net 220,000
        },
        {
          inventory_item_id: 'inv-syrup',
          item_name: 'Sirup Gula Aren',
          unit: 'ml',
          package_count: 2,
          package_size: 1000,
          invoice_line_price: 110000,
          item_discount: 0, // net 110,000
        },
      ],
      marketplace_voucher_discount: 30000,
      shipping_cost: 15000,
      service_fee: 3000,
    });

    // Gross: 350,000 | Item disc: 20,000 | After item disc: 330,000
    // Voucher: -30,000 | Shipping: +15,000 | Service: +3,000 => Net: 318,000
    assert.equal(summary.subtotal_before_discount, 350000);
    assert.equal(summary.total_item_discount, 20000);
    assert.equal(summary.marketplace_voucher_discount, 30000);
    assert.equal(summary.total_discount, 50000);
    assert.equal(summary.shipping_cost, 15000);
    assert.equal(summary.service_fee, 3000);
    assert.equal(summary.net_invoice_total, 318000);

    // Line 1 has 2/3 weight of -12,000 adj = -8,000 => 212,000 / 10,000 ml = 21.2 Rp/ml
    assert.equal(summary.lines[0].total_base_quantity, 10000);
    assert.equal(summary.lines[0].allocated_net_total, 212000);
    assert.equal(summary.lines[0].effective_unit_price, 21.2);

    // Line 2 has 1/3 weight of -12,000 adj = -4,000 => 106,000 / 2,000 ml = 53 Rp/ml
    assert.equal(summary.lines[1].total_base_quantity, 2000);
    assert.equal(summary.lines[1].allocated_net_total, 106000);
    assert.equal(summary.lines[1].effective_unit_price, 53);

    const records = toPurchaseItemRecords(summary);
    assert.equal(records[0].quantity, 10000);
    assert.equal(records[0].unit_price, 21.2);
    assert.equal(records[0].package_count, 10);
    assert.equal(records[0].package_size, 1000);
    assert.equal(records[0].item_discount, 20000);
  });

  it('suggests sensible default package sizes for gr/ml vs pcs', () => {
    assert.equal(getDefaultPackageSizeForUnit('gr'), 1000);
    assert.equal(getDefaultPackageSizeForUnit('ml'), 1000);
    assert.equal(getDefaultPackageSizeForUnit('pcs'), 1);
  });
});
