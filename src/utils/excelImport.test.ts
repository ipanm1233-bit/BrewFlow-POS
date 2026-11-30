import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TEST_INVENTORY as INITIAL_INVENTORY,
  TEST_MENUS as INITIAL_MENUS,
} from '../testFixtures/sampleData';
import { buildXlsxBytes } from './ooxmlWriter';
import { parseXlsxBytes } from './ooxmlReader';
import {
  buildFinanceImportTemplatePayload,
  buildOrdersImportTemplatePayload,
  parseFinanceWorkbook,
  parseFlexibleDateToIso,
  parseFlexibleNumber,
  parseOrdersWorkbook,
} from './excelImport';

test('parseFlexibleNumber parses Indonesian Rupiah, thousands dots, and decimals accurately', () => {
  assert.equal(parseFlexibleNumber('Rp 28.000'), 28000);
  assert.equal(parseFlexibleNumber('1.250.000'), 1250000);
  assert.equal(parseFlexibleNumber('1,250,000.50'), 1250000.5);
  assert.equal(parseFlexibleNumber('28000'), 28000);
  assert.equal(parseFlexibleNumber(''), 0);
});

test('parseFlexibleDateToIso supports ISO, DD/MM/YYYY, Indonesian month names, and Excel serials', () => {
  const iso1 = parseFlexibleDateToIso('2026-11-01 09:15');
  assert.ok(iso1 && iso1.startsWith('2026-11-01'));

  const iso2 = parseFlexibleDateToIso('05/11/2026');
  assert.ok(iso2 && new Date(iso2).getFullYear() === 2026 && new Date(iso2).getMonth() === 10 && new Date(iso2).getDate() === 5);

  const iso3 = parseFlexibleDateToIso('12 Nov 2026 14:30');
  assert.ok(iso3 && new Date(iso3).getDate() === 12);

  const iso4 = parseFlexibleDateToIso('46351');
  assert.ok(iso4 && !Number.isNaN(new Date(iso4).getTime()));
});

test('Orders import template round-trips cleanly and groups multi-item rows by No. Order', async () => {
  const template = buildOrdersImportTemplatePayload('Kedai Uji');
  assert.equal(template.sheets.length, 2);
  assert.equal(template.sheets[0].name, 'Data_Pesanan');
  assert.equal(template.sheets[1].name, 'Panduan_Pengisian');

  const bytes = buildXlsxBytes(template.sheets);
  const workbook = await parseXlsxBytes(bytes);

  const parsed = parseOrdersWorkbook(workbook, {
    existingOrderNumbers: ['BF-EXISTING-001'],
    menus: INITIAL_MENUS,
    inventory: INITIAL_INVENTORY,
    defaultCashierId: 'emp-owner',
    defaultCashierName: 'Owner Uji',
  });

  assert.equal(parsed.issues.length, 0);
  assert.equal(parsed.duplicateOrderNumbers.length, 0);
  // 3 template rows -> 2 grouped orders (MIG-20261101-001 has 2 items, MIG-20261101-002 has 1 item)
  assert.equal(parsed.orders.length, 2);

  const multiItemOrder = parsed.orders.find((o) => o.order_number === 'MIG-20261101-001');
  assert.ok(multiItemOrder);
  assert.equal(multiItemOrder.items.length, 2);
  // Subtotal = 2*28000 + 1*30000 = 86000; discount = 5600 (not doubled!); tax = 8040 (not doubled!)
  assert.equal(multiItemOrder.subtotal, 86000);
  assert.equal(multiItemOrder.discount_amount, 5600);
  assert.equal(multiItemOrder.tax_amount, 8040);
  assert.equal(multiItemOrder.total_amount, 88440);
  // Matched against INITIAL_MENUS to link menu_id & historical HPP
  assert.ok(multiItemOrder.items[0].unit_hpp && multiItemOrder.items[0].unit_hpp > 0);
});

test('Orders import skips duplicate order numbers and reports invalid rows cleanly', async () => {
  const bytes = buildXlsxBytes([
    {
      name: 'Data_Pesanan',
      rows: [
        {
          'No. Order': 'BF-EXISTING-001',
          Tanggal: '2026-11-01',
          'Nama Menu': 'Iced Americano',
          Qty: 1,
          'Harga Satuan': 24000,
        },
        {
          'No. Order': 'MIG-BAD-DATE',
          Tanggal: 'tanggal-salah',
          'Nama Menu': 'Iced Americano',
          Qty: 1,
          'Harga Satuan': 24000,
        },
        {
          'No. Order': 'MIG-OK-001',
          Tanggal: '2026-11-05 15:00',
          'Nama Menu': 'Caramel Macchiato',
          Qty: 2,
          'Harga Satuan': 34000,
        },
      ],
    },
  ]);

  const workbook = await parseXlsxBytes(bytes);
  const parsed = parseOrdersWorkbook(workbook, {
    existingOrderNumbers: ['BF-EXISTING-001'],
    menus: INITIAL_MENUS,
    inventory: INITIAL_INVENTORY,
    defaultCashierId: 'emp-1',
    defaultCashierName: 'Kasir Uji',
  });

  assert.equal(parsed.orders.length, 1);
  assert.equal(parsed.orders[0].order_number, 'MIG-OK-001');
  assert.equal(parsed.orders[0].total_amount, 68000);
  assert.deepEqual(parsed.duplicateOrderNumbers, ['BF-EXISTING-001']);
  assert.equal(parsed.issues.length, 1);
  assert.equal(parsed.issues[0].rowNumber, 3);
});

test('Finance import template round-trips BOTH Pengeluaran_Pembelian and Pemasukan_Non_Penjualan accurately', async () => {
  const template = buildFinanceImportTemplatePayload('Kedai Uji');
  assert.equal(template.sheets.length, 3);
  assert.equal(template.sheets[0].name, 'Pengeluaran_Pembelian');
  assert.equal(template.sheets[1].name, 'Pemasukan_Non_Penjualan');

  const bytes = buildXlsxBytes(template.sheets);
  const workbook = await parseXlsxBytes(bytes);

  const parsed = parseFinanceWorkbook(workbook, {
    existingInvoiceNumbers: [],
    existingIncomeRefs: [],
    inventory: INITIAL_INVENTORY,
    defaultRecordedByName: 'Owner Uji',
  });

  assert.equal(parsed.issues.length, 0);
  assert.equal(parsed.purchases.length, 3);
  assert.equal(parsed.incomes.length, 2);

  // Verify marketplace discounts, voucher, shipping, service fee on INV-MIG-002
  const mpPurchase = parsed.purchases.find((p) => p.invoice_number === 'INV-MIG-002');
  assert.ok(mpPurchase);
  assert.equal(mpPurchase.purchase_channel, 'marketplace');
  assert.equal(mpPurchase.marketplace_name, 'Shopee');
  assert.equal(mpPurchase.total_item_discount, 25000);
  assert.equal(mpPurchase.marketplace_voucher_discount, 15000);
  assert.equal(mpPurchase.shipping_cost, 18000);
  assert.equal(mpPurchase.service_fee, 2000);
  // net line 450000 - voucher 15000 + ongkir 18000 + admin 2000 = 455000
  assert.equal(mpPurchase.total_cost, 455000);

  // Verify non-sales income categories and totals
  assert.equal(parsed.totalIncomeAmount, 17500000);
  const modalInc = parsed.incomes.find((i) => i.reference_number === 'INC-MIG-001');
  assert.ok(modalInc);
  assert.equal(modalInc.category, 'tambahan_modal');
  assert.equal(modalInc.amount, 15000000);

  // Verify matched inventory item linking (Biji Kopi House Blend Arabica exists in INITIAL_INVENTORY)
  assert.ok(parsed.matchedInventoryItemsCount >= 1);
});
