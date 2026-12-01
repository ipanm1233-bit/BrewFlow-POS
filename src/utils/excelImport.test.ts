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
  parseImportedFundingSource,
  parseImportedPayeeType,
  parseImportedPaymentStatus,
  parseImportedPaymentTerm,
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
  assert.equal(parsed.purchases.length, 4);
  assert.equal(parsed.incomes.length, 2);

  // Verify INV-MIG-001 (Kas Cafe, Sudah Dibayar, Langsung Lunas, Supplier)
  const p1 = parsed.purchases.find((p) => p.invoice_number === 'INV-MIG-001');
  assert.ok(p1);
  assert.equal(p1.payee_type, 'supplier');
  assert.equal(p1.payment_term, 'cash_immediate');
  assert.equal(p1.payment_status, 'paid');
  assert.equal(p1.payment_source, 'kas_cafe');
  assert.equal(p1.paid_by_name, 'Neny Andrika');

  // Verify marketplace discounts, voucher, shipping, service fee & Dana Talang on INV-MIG-002
  const mpPurchase = parsed.purchases.find((p) => p.invoice_number === 'INV-MIG-002');
  assert.ok(mpPurchase);
  assert.equal(mpPurchase.purchase_channel, 'marketplace');
  assert.equal(mpPurchase.marketplace_name, 'Shopee');
  assert.equal(mpPurchase.payment_source, 'dana_talang');
  assert.equal(mpPurchase.payment_status, 'paid');
  assert.equal(mpPurchase.paid_by_name, 'Pak Budi (Owner)');
  assert.equal(mpPurchase.total_item_discount, 25000);
  assert.equal(mpPurchase.marketplace_voucher_discount, 15000);
  assert.equal(mpPurchase.shipping_cost, 18000);
  assert.equal(mpPurchase.service_fee, 2000);
  // net line 450000 - voucher 15000 + ongkir 18000 + admin 2000 = 455000
  assert.equal(mpPurchase.total_cost, 455000);

  // Verify EXP-MIG-003 (Keuntungan Cafe)
  const p3 = parsed.purchases.find((p) => p.invoice_number === 'EXP-MIG-003');
  assert.ok(p3);
  assert.equal(p3.payment_source, 'keuntungan_cafe');
  assert.equal(p3.payment_status, 'paid');

  // Verify EXP-MIG-004 (Perorangan, Tempo, Belum Dibayar, Owner Lain, Jatuh Tempo, Perawatan Mesin)
  const p4 = parsed.purchases.find((p) => p.invoice_number === 'EXP-MIG-004');
  assert.ok(p4);
  assert.equal(p4.expense_category, 'perawatan_mesin');
  assert.equal(p4.items[0].inventory_item_id, null);
  assert.equal(p4.payee_type, 'individual');
  assert.equal(p4.payment_term, 'tempo');
  assert.equal(p4.payment_status, 'unpaid');
  assert.equal(p4.payment_source, 'owner_lain');
  assert.equal(p4.paid_by_name, 'Partner Owner');
  assert.ok(p4.due_date && p4.due_date.startsWith('2026-11-22'));
  assert.equal(p4.paid_at, undefined);

  // Verify non-sales income categories and totals
  assert.equal(parsed.totalIncomeAmount, 17500000);
  const modalInc = parsed.incomes.find((i) => i.reference_number === 'INC-MIG-001');
  assert.ok(modalInc);
  assert.equal(modalInc.category, 'tambahan_modal');
  assert.equal(modalInc.amount, 15000000);

  // Verify matched inventory item linking (Biji Kopi House Blend Arabica exists in INITIAL_INVENTORY)
  assert.ok(parsed.matchedInventoryItemsCount >= 1);
  // Cup Plastik 16oz + Tutup (Kemasan & Perlengkapan) should be planned if not in INITIAL_INVENTORY
  assert.ok(parsed.inventorySyncItemCount >= 2);
});

test('Finance import into empty inventory creates raw_material and packaging items ready for Inventory, Menu HPP, and Stock Opname', async () => {
  const bytes = buildXlsxBytes([
    {
      name: 'Pengeluaran_Pembelian',
      rows: [
        {
          Tanggal: '2026-11-01',
          'No. Invoice': 'INV-CLEAN-001',
          'Kategori Pengeluaran': 'Pembelian Bahan Baku',
          'Supplier / Penerima': 'Roastery Nusantara',
          'Nama Item / Keterangan': 'Biji Kopi Arabica Gayo',
          Qty: 1000,
          Satuan: 'gr',
          'Harga Satuan': 250,
          'Total Biaya': 250000,
        },
        {
          Tanggal: '2026-11-02',
          'No. Invoice': 'INV-CLEAN-002',
          'Kategori Pengeluaran': 'Kemasan & Perlengkapan',
          'Supplier / Penerima': 'Toko Packaging',
          'Nama Item / Keterangan': 'Cup Plastik 16oz + Lid',
          Qty: 500,
          Satuan: 'pcs',
          'Harga Satuan': 900,
          'Total Biaya': 450000,
        },
        {
          Tanggal: '2026-11-03',
          'No. Invoice': 'INV-CLEAN-003',
          'Kategori Pengeluaran': 'Pembelian Bahan Baku',
          'Supplier / Penerima': 'Roastery Nusantara',
          'Nama Item / Keterangan': 'biji kopi arabica gayo',
          Qty: 500,
          Satuan: 'gr',
          'Harga Satuan': 270,
          'Total Biaya': 135000,
        },
        {
          Tanggal: '2026-11-04',
          'No. Invoice': 'EXP-LISTRIK-001',
          'Kategori Pengeluaran': 'Listrik, Air & Internet',
          'Supplier / Penerima': 'PLN',
          'Nama Item / Keterangan': 'Listrik November',
          Qty: 1,
          Satuan: 'bulan',
          'Harga Satuan': 1500000,
          'Total Biaya': 1500000,
        },
      ],
    },
  ]);

  const workbook = await parseXlsxBytes(bytes);
  const parsed = parseFinanceWorkbook(workbook, {
    existingInvoiceNumbers: [],
    existingIncomeRefs: [],
    inventory: [],
    defaultRecordedByName: 'Owner BrewFlow',
  });

  assert.equal(parsed.issues.length, 0);
  assert.equal(parsed.purchases.length, 4);
  // 2 unique inventory items created (duplicate Biji Kopi Arabica Gayo merged; Listrik excluded!)
  assert.equal(parsed.newInventoryItems.length, 2);
  assert.equal(parsed.inventorySyncItemCount, 2);

  const rawItem = parsed.newInventoryItems.find((i) => i.name === 'Biji Kopi Arabica Gayo');
  const packItem = parsed.newInventoryItems.find((i) => i.name === 'Cup Plastik 16oz + Lid');
  assert.ok(rawItem);
  assert.ok(packItem);
  assert.equal(rawItem.category_type, 'raw_material');
  assert.equal(rawItem.unit, 'gr');
  assert.equal(rawItem.last_purchase_price, 270); // newer invoice price
  assert.equal(packItem.category_type, 'packaging');
  assert.equal(packItem.unit, 'pcs');
  assert.equal(packItem.last_purchase_price, 900);

  // Both Biji Kopi purchases link to the exact same new inventory_item_id
  const po1 = parsed.purchases.find((p) => p.invoice_number === 'INV-CLEAN-001');
  const po3 = parsed.purchases.find((p) => p.invoice_number === 'INV-CLEAN-003');
  const poListrik = parsed.purchases.find((p) => p.invoice_number === 'EXP-LISTRIK-001');
  assert.equal(po1?.items[0].inventory_item_id, rawItem.id);
  assert.equal(po3?.items[0].inventory_item_id, rawItem.id);
  assert.equal(poListrik?.items[0].inventory_item_id, null);

  // Legacy spreadsheet without new columns defaults cleanly to supplier / paid / kas_cafe
  assert.equal(po1?.payee_type, 'supplier');
  assert.equal(po1?.payment_term, 'cash_immediate');
  assert.equal(po1?.payment_status, 'paid');
  assert.equal(po1?.payment_source, 'kas_cafe');
  assert.equal(po1?.paid_by_name, 'Owner BrewFlow');
});

test('Finance import parsers handle Indonesian/English funding source, status, payee, and tempo aliases accurately', () => {
  assert.equal(parseImportedFundingSource('Dana Talang'), 'dana_talang');
  assert.equal(parseImportedFundingSource('talangan pribadi'), 'dana_talang');
  assert.equal(parseImportedFundingSource('reimburse kasir'), 'dana_talang');
  assert.equal(parseImportedFundingSource('Owner Lain'), 'owner_lain');
  assert.equal(parseImportedFundingSource('Dana Partner'), 'owner_lain');
  assert.equal(parseImportedFundingSource('Keuntungan Caffee'), 'keuntungan_cafe');
  assert.equal(parseImportedFundingSource('Profit / Laba Cafe'), 'keuntungan_cafe');
  assert.equal(parseImportedFundingSource('Kas Caffee'), 'kas_cafe');
  assert.equal(parseImportedFundingSource(''), 'kas_cafe');

  assert.equal(parseImportedPaymentStatus('Sudah Dibayar'), 'paid');
  assert.equal(parseImportedPaymentStatus('Lunas'), 'paid');
  assert.equal(parseImportedPaymentStatus('Belum Dibayar'), 'unpaid');
  assert.equal(parseImportedPaymentStatus('Belum Lunas'), 'unpaid');
  assert.equal(parseImportedPaymentStatus(''), undefined);

  assert.equal(parseImportedPayeeType('Perorangan'), 'individual');
  assert.equal(parseImportedPayeeType('Supplier / Vendor'), 'supplier');
  assert.equal(parseImportedPaymentTerm('Tempo (Hutang)'), 'tempo');
  assert.equal(parseImportedPaymentTerm('Langsung Lunas'), 'cash_immediate');
});

test('Finance import validates invalid Jatuh Tempo date and infers unpaid status for Tempo without payment date', async () => {
  const bytes = buildXlsxBytes([
    {
      name: 'Pengeluaran_Pembelian',
      rows: [
        {
          Tanggal: '2026-11-10',
          'No. Invoice': 'EXP-TEMPO-AUTO',
          'Kategori Pengeluaran': 'Pembelian Bahan Baku',
          'Supplier / Penerima': 'Supplier Susu Segar',
          'Nama Item / Keterangan': 'Susu Fresh Milk 1L',
          Qty: 10,
          Satuan: 'liter',
          'Total Biaya': 350000,
          'Sistem Pembayaran': 'Tempo',
          'Sumber Dana': 'Talangan',
          'Dibayarkan Oleh': 'Pak Hendra',
          'Jatuh Tempo': '2026-11-25',
        },
        {
          Tanggal: '2026-11-11',
          'No. Invoice': 'EXP-BAD-DUE',
          'Kategori Pengeluaran': 'Biaya Lain-lain',
          'Supplier / Penerima': 'Vendor AC',
          'Nama Item / Keterangan': 'Cuci AC',
          Qty: 1,
          Satuan: 'unit',
          'Total Biaya': 150000,
          'Jatuh Tempo': 'bukan-tanggal',
        },
      ],
    },
  ]);

  const workbook = await parseXlsxBytes(bytes);
  const parsed = parseFinanceWorkbook(workbook, {
    existingInvoiceNumbers: [],
    existingIncomeRefs: [],
    inventory: [],
    defaultRecordedByName: 'Neny Andrika',
  });

  assert.equal(parsed.purchases.length, 1);
  assert.equal(parsed.issues.length, 1);
  assert.equal(parsed.issues[0].rowNumber, 3);
  assert.match(parsed.issues[0].message, /Jatuh Tempo/i);

  const po = parsed.purchases[0];
  assert.equal(po.invoice_number, 'EXP-TEMPO-AUTO');
  assert.equal(po.payment_term, 'tempo');
  assert.equal(po.payment_status, 'unpaid');
  assert.equal(po.payment_source, 'dana_talang');
  assert.equal(po.paid_by_name, 'Pak Hendra');
  assert.ok(po.due_date && po.due_date.startsWith('2026-11-25'));
});
