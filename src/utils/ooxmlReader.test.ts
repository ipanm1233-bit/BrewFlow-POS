import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { buildXlsxBytes } from './ooxmlWriter';
import { excelSerialToDateString, parseCsvText, parseXlsxBytes } from './ooxmlReader';

test('ooxmlReader round-trips multi-sheet workbooks produced by buildXlsxBytes', async () => {
  const bytes = buildXlsxBytes([
    {
      name: 'Data_Pesanan',
      rows: [
        {
          'No. Order': 'MIG-001',
          Tanggal: '2026-11-25 09:30',
          'Nama Menu': 'Es Kopi Susu Gula Aren',
          Qty: 2,
          'Harga Satuan': 28000,
        },
      ],
    },
    {
      name: 'Panduan_Pengisian',
      rows: [{ Kolom: 'No. Order', Keterangan: 'Nomor transaksi unik' }],
    },
  ]);

  const parsed = await parseXlsxBytes(bytes);
  assert.equal(parsed.fileType, 'xlsx');
  assert.equal(parsed.sheets.length, 2);
  assert.equal(parsed.sheets[0].name, 'Data_Pesanan');
  assert.equal(parsed.sheets[0].rows.length, 1);
  assert.equal(parsed.sheets[0].rows[0].values['No. Order'], 'MIG-001');
  assert.equal(parsed.sheets[0].rows[0].values['Nama Menu'], 'Es Kopi Susu Gula Aren');
  assert.equal(parsed.sheets[0].rows[0].values['Qty'], '2');
  assert.equal(parsed.sheets[0].rows[0].values['Harga Satuan'], '28000');
});

test('ooxmlReader decodes DEFLATE-compressed xlsx with sharedStrings and Excel serial dates', async () => {
  // Build a minimal real Excel-style DEFLATE zip with sharedStrings.xml & styles.xml date format
  const encoder = new TextEncoder();
  const entriesData: Array<{ name: string; xml: string }> = [
    {
      name: 'xl/workbook.xml',
      xml:
        '<?xml version="1.0" encoding="UTF-8"?>' +
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
        '<sheets><sheet name="Pengeluaran_Pembelian" sheetId="1" r:id="rId1"/></sheets></workbook>',
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      xml:
        '<?xml version="1.0" encoding="UTF-8"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
        '</Relationships>',
    },
    {
      name: 'xl/sharedStrings.xml',
      xml:
        '<?xml version="1.0" encoding="UTF-8"?>' +
        '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="4" uniqueCount="4">' +
        '<si><t>Tanggal</t></si>' +
        '<si><t>Supplier</t></si>' +
        '<si><t>Total Biaya</t></si>' +
        '<si><r><t>Kopi Nusantara</t></r></si>' +
        '</sst>',
    },
    {
      name: 'xl/styles.xml',
      xml:
        '<?xml version="1.0" encoding="UTF-8"?>' +
        '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
        '<cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs>' +
        '</styleSheet>',
    },
    {
      name: 'xl/worksheets/sheet1.xml',
      xml:
        '<?xml version="1.0" encoding="UTF-8"?>' +
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
        '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>' +
        '<row r="2"><c r="A2" s="1"><v>46351</v></c><c r="B2" t="s"><v>3</v></c><c r="C2"><v>450000</v></c></row>' +
        '</sheetData></worksheet>',
    },
  ];

  // Build DEFLATE (method 8) ZIP bytes
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const item of entriesData) {
    const nameBytes = encoder.encode(item.name);
    const uncompressed = encoder.encode(item.xml);
    const compressed = new Uint8Array(deflateRawSync(uncompressed));

    const lh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(8, 8, true); // DEFLATE
    lv.setUint32(18, compressed.length, true);
    lv.setUint32(22, uncompressed.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lh.set(nameBytes, 30);
    localParts.push(lh, compressed);

    const ch = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(10, 8, true); // DEFLATE
    cv.setUint32(20, compressed.length, true);
    cv.setUint32(24, uncompressed.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    ch.set(nameBytes, 46);
    centralParts.push(ch);

    offset += lh.length + compressed.length;
  }

  const centralSize = centralParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entriesData.length, true);
  ev.setUint16(10, entriesData.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);

  const zipBytes = new Uint8Array(offset + centralSize + 22);
  let pos = 0;
  for (const p of [...localParts, ...centralParts, eocd]) {
    zipBytes.set(p, pos);
    pos += p.length;
  }

  const parsed = await parseXlsxBytes(zipBytes);
  assert.equal(parsed.sheets.length, 1);
  assert.equal(parsed.sheets[0].name, 'Pengeluaran_Pembelian');
  assert.equal(parsed.sheets[0].rows[0].values['Tanggal'], excelSerialToDateString(46351));
  assert.equal(parsed.sheets[0].rows[0].values['Supplier'], 'Kopi Nusantara');
  assert.equal(parsed.sheets[0].rows[0].values['Total Biaya'], '450000');
});

test('parseCsvText handles semicolon delimiters, BOM, and quoted values', () => {
  const csv = '\uFEFFNo. Order;Nama Menu;Harga Satuan\nMIG-01;"Kopi Susu; Spesial";28000\n';
  const parsed = parseCsvText(csv);
  assert.equal(parsed.fileType, 'csv');
  assert.equal(parsed.sheets[0].rows.length, 1);
  assert.equal(parsed.sheets[0].rows[0].values['No. Order'], 'MIG-01');
  assert.equal(parsed.sheets[0].rows[0].values['Nama Menu'], 'Kopi Susu; Spesial');
  assert.equal(parsed.sheets[0].rows[0].values['Harga Satuan'], '28000');
});
