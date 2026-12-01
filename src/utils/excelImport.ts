import type {
  ExpenseCategoryId,
  ExpenseFundingSource,
  ExpensePayeeType,
  ExpensePaymentMethod,
  ExpensePaymentStatus,
  ExpensePaymentTerm,
  FinanceIncomeCategoryId,
  FinanceIncomeRecord,
  InventoryItem,
  ItemCategoryType,
  MenuItem,
  OrderItemRecord,
  OrderRecord,
  OrderStatus,
  OrderType,
  PaymentMethod,
  PurchaseChannel,
  PurchaseItemRecord,
  PurchaseRecord,
} from '../types';
import {
  EXPENSE_CATEGORIES,
  getInventoryTypeForExpenseCategory,
  isInventoryLinkedExpenseCategory,
} from './expenseCategories';
import { EXPENSE_FUNDING_SOURCES, parseExpenseFundingSource } from './expenseTempo';
import type { ExcelExportPayload } from './excelExport';
import { FINANCE_INCOME_CATEGORIES } from './financeAnalytics';
import { excelSerialToDateString, type ParsedWorkbook, type ParsedWorksheet } from './ooxmlReader';
import { calculateMenuHpp } from './posCalculations';

export interface ImportValidationIssue {
  sheetName: string;
  rowNumber: number;
  message: string;
}

export interface OrdersImportParseResult {
  orders: OrderRecord[];
  totalSourceRows: number;
  duplicateOrderNumbers: string[];
  issues: ImportValidationIssue[];
  totalRevenue: number;
  detectedSheetName: string;
}

export interface FinanceImportParseResult {
  purchases: PurchaseRecord[];
  incomes: FinanceIncomeRecord[];
  newInventoryItems: InventoryItem[];
  totalExpenseRows: number;
  totalIncomeRows: number;
  duplicateInvoiceNumbers: string[];
  duplicateIncomeRefs: string[];
  issues: ImportValidationIssue[];
  totalExpenseAmount: number;
  totalIncomeAmount: number;
  matchedInventoryItemsCount: number;
  inventorySyncItemCount: number;
}

// ============================================================================
// SHARED NORMALIZATION HELPERS
// ============================================================================

function normalizeKey(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function getField(row: Record<string, string>, aliases: string[]): string {
  const entries = Object.entries(row);
  for (const alias of aliases) {
    const target = normalizeKey(alias);
    for (const [k, v] of entries) {
      if (normalizeKey(k) === target && v.trim() !== '') {
        return v.trim();
      }
    }
  }
  return '';
}

/**
 * Parses Indonesian or standard numeric/currency strings:
 * "Rp 28.000", "28.000", "28,000", "28000", "28.000,50", "1.250.000".
 */
export function parseFlexibleNumber(raw: string | undefined): number {
  if (!raw) return 0;
  let cleaned = raw
    .trim()
    .replace(/^rp\.?\s*/i, '')
    .replace(/idr/i, '')
    .replace(/\s+/g, '');

  if (!cleaned) return 0;

  const isNegative = cleaned.startsWith('-');
  cleaned = cleaned.replace(/^[+-]/, '');

  // Pattern like 1.250.000,50 (Indonesian thousands '.' + decimal ',')
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(cleaned)) {
    cleaned = cleaned.replaceAll('.', '').replace(',', '.');
  } else if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(cleaned)) {
    // Pattern like 1,250,000.50 (US thousands ',' + decimal '.')
    cleaned = cleaned.replaceAll(',', '');
  } else if (/^\d+,\d+$/.test(cleaned) && !cleaned.includes('.')) {
    // Decimal comma e.g. 12,5
    cleaned = cleaned.replace(',', '.');
  } else {
    cleaned = cleaned.replace(/[^0-9.]/g, '');
  }

  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed)) return 0;
  return isNegative ? -parsed : parsed;
}

const MONTH_MAP_ID: Record<string, number> = {
  jan: 1,
  januari: 1,
  january: 1,
  feb: 2,
  februari: 2,
  february: 2,
  mar: 3,
  maret: 3,
  march: 3,
  apr: 4,
  april: 4,
  mei: 5,
  may: 5,
  jun: 6,
  juni: 6,
  june: 6,
  jul: 7,
  juli: 7,
  july: 7,
  agu: 8,
  agt: 8,
  agustus: 8,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  okt: 10,
  oktober: 10,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  des: 12,
  desember: 12,
  dec: 12,
  december: 12,
};

/**
 * Parses YYYY-MM-DD, YYYY-MM-DD HH:mm, DD/MM/YYYY, DD-MM-YYYY, DD MMM YYYY, ISO timestamps,
 * and Excel serial date numbers into an ISO timestamp string.
 */
export function parseFlexibleDateToIso(raw: string | undefined): string | null {
  if (!raw || !raw.trim()) return null;
  const trimmed = raw.trim();

  // Excel serial date number (e.g., 46351 or 46351.3958)
  if (/^\d{5}(\.\d+)?$/.test(trimmed)) {
    const serial = Number(trimmed);
    if (serial > 25000 && serial < 80000) {
      const converted = excelSerialToDateString(serial);
      return parseFlexibleDateToIso(converted);
    }
  }

  // ISO or YYYY-MM-DD [HH:mm[:ss]]
  const ymdMatch = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s](\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?)?/.exec(
    trimmed
  );
  if (ymdMatch) {
    const y = Number(ymdMatch[1]);
    const m = Number(ymdMatch[2]);
    const d = Number(ymdMatch[3]);
    const hh = ymdMatch[4] ? Number(ymdMatch[4]) : 12;
    const mm = ymdMatch[5] ? Number(ymdMatch[5]) : 0;
    const ss = ymdMatch[6] ? Number(ymdMatch[6]) : 0;
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      const dt = new Date(y, m - 1, d, hh, mm, ss);
      if (!Number.isNaN(dt.getTime())) return dt.toISOString();
    }
  }

  // DD/MM/YYYY or DD-MM-YYYY [HH:mm]
  const dmyMatch = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?:[\s,]+(\d{1,2})[:.](\d{2}))?/.exec(
    trimmed
  );
  if (dmyMatch) {
    const d = Number(dmyMatch[1]);
    const m = Number(dmyMatch[2]);
    const y = Number(dmyMatch[3]);
    const hh = dmyMatch[4] ? Number(dmyMatch[4]) : 12;
    const mm = dmyMatch[5] ? Number(dmyMatch[5]) : 0;
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      const dt = new Date(y, m - 1, d, hh, mm, 0);
      if (!Number.isNaN(dt.getTime())) return dt.toISOString();
    }
  }

  // DD MMM YYYY [HH:mm] (Indonesian or English month names, e.g. "25 Nov 2026, 10.15")
  const namedMatch =
    /^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})(?:[,\s]+(\d{1,2})[:.](\d{2}))?/.exec(trimmed);
  if (namedMatch) {
    const d = Number(namedMatch[1]);
    const monthNum = MONTH_MAP_ID[namedMatch[2].toLowerCase()];
    const y = Number(namedMatch[3]);
    const hh = namedMatch[4] ? Number(namedMatch[4]) : 12;
    const mm = namedMatch[5] ? Number(namedMatch[5]) : 0;
    if (monthNum && d >= 1 && d <= 31) {
      const dt = new Date(y, monthNum - 1, d, hh, mm, 0);
      if (!Number.isNaN(dt.getTime())) return dt.toISOString();
    }
  }

  const nativeParsed = new Date(trimmed);
  if (!Number.isNaN(nativeParsed.getTime())) {
    return nativeParsed.toISOString();
  }

  return null;
}

function parseOrderType(raw: string): OrderType {
  const lower = raw.toLowerCase().trim();
  if (lower.includes('take') || lower.includes('bungkus') || lower.includes('bawa')) {
    return 'takeaway';
  }
  if (
    lower.includes('deliv') ||
    lower.includes('gojek') ||
    lower.includes('gofood') ||
    lower.includes('grab') ||
    lower.includes('shopee') ||
    lower.includes('online') ||
    lower.includes('antar')
  ) {
    return 'delivery';
  }
  return 'dine_in';
}

function parseOrderPaymentMethod(raw: string): PaymentMethod {
  const lower = raw.toLowerCase().trim();
  if (lower.includes('qris') || lower.includes('qr') || lower.includes('gopay') || lower.includes('ovo') || lower.includes('dana')) {
    return 'qris';
  }
  if (lower.includes('debit') || lower.includes('kartu') || lower.includes('card') || lower.includes('edc') || lower.includes('transfer') || lower.includes('bca') || lower.includes('mandiri')) {
    return 'debit';
  }
  return 'cash';
}

function parseOrderStatus(raw: string): OrderStatus {
  const lower = raw.toLowerCase().trim();
  if (lower.includes('batal') || lower.includes('cancel') || lower.includes('void')) {
    return 'cancelled';
  }
  if (lower.includes('draft') || lower.includes('pending') || lower.includes('tunda')) {
    return 'draft';
  }
  return 'completed';
}

function parseExpensePaymentMethod(raw: string): ExpensePaymentMethod {
  const lower = raw.toLowerCase().trim();
  if (lower.includes('tunai') || lower.includes('cash') || lower.includes('kas')) return 'cash';
  if (lower.includes('qris') || lower.includes('qr')) return 'qris';
  if (lower.includes('debit') || lower.includes('kartu') || lower.includes('card')) return 'debit';
  return 'transfer';
}

function parseExpenseCategory(raw: string): ExpenseCategoryId {
  const clean = normalizeKey(raw);
  if (!clean) return 'pembelian_bahan_baku';

  for (const cat of EXPENSE_CATEGORIES) {
    if (normalizeKey(cat.id) === clean || normalizeKey(cat.label) === clean) {
      return cat.id;
    }
  }

  if (
    clean.includes('bahan baku') ||
    clean.includes('kopi') ||
    clean.includes('susu') ||
    /\braw\b/.test(clean)
  ) {
    return 'pembelian_bahan_baku';
  }
  if (clean.includes('kemasan') || clean.includes('cup') || clean.includes('packaging') || clean.includes('perlengkapan')) {
    return 'kemasan_perlengkapan';
  }
  if (clean.includes('gaji') || clean.includes('upah') || clean.includes('salary') || clean.includes('karyawan')) {
    return 'gaji_karyawan';
  }
  if (clean.includes('sewa') || clean.includes('rent') || clean.includes('tempat')) {
    return 'sewa_tempat';
  }
  if (clean.includes('listrik') || clean.includes('air') || clean.includes('internet') || clean.includes('wifi') || clean.includes('utilitas')) {
    return 'listrik_air_internet';
  }
  if (clean.includes('gas') || clean.includes('kebersihan') || clean.includes('clean')) {
    return 'gas_kebersihan';
  }
  if (clean.includes('promo') || clean.includes('iklan') || clean.includes('market') || clean.includes('pemasaran')) {
    return 'pemasaran_promo';
  }
  if (clean.includes('komisi') || clean.includes('gofood') || clean.includes('grabfood') || clean.includes('platform')) {
    return 'komisi_platform_online';
  }
  if (clean.includes('perawatan') || clean.includes('servis') || clean.includes('maint') || clean.includes('mesin')) {
    return 'perawatan_mesin';
  }
  if (clean.includes('pajak') || clean.includes('izin') || clean.includes('tax')) {
    return 'pajak_perizinan';
  }
  if (clean.includes('cicilan') || clean.includes('pinjaman') || clean.includes('kredit')) {
    return 'cicilan_pinjaman';
  }
  if (clean.includes('aset') || clean.includes('asset') || clean.includes('alat') || clean.includes('investasi')) {
    return 'pembelian_asset';
  }
  return 'biaya_lain_lain';
}

function parseIncomeCategory(raw: string): FinanceIncomeCategoryId {
  const clean = normalizeKey(raw);
  if (!clean) return 'pendapatan_lainnya';

  for (const cat of FINANCE_INCOME_CATEGORIES) {
    if (normalizeKey(cat.id) === clean || normalizeKey(cat.label) === clean) {
      return cat.id;
    }
  }

  if (clean.includes('investor') || clean.includes('saham') || clean.includes('pendanaan')) {
    return 'investor';
  }
  if (clean.includes('modal') || clean.includes('owner') || clean.includes('setoran')) {
    return 'tambahan_modal';
  }
  if (clean.includes('catering') || clean.includes('event') || clean.includes('acara') || clean.includes('pesanan besar')) {
    return 'catering_event';
  }
  if (clean.includes('biji') || clean.includes('bean') || clean.includes('merch') || clean.includes('tumbler')) {
    return 'penjualan_biji_merch';
  }
  if (clean.includes('sewa') || clean.includes('kolaborasi') || clean.includes('tenant') || clean.includes('space')) {
    return 'sewa_tempat_kolaborasi';
  }
  return 'pendapatan_lainnya';
}

export function parseImportedPayeeType(raw: string): ExpensePayeeType {
  const clean = normalizeKey(raw);
  if (!clean) return 'supplier';
  if (
    clean === 'individual' ||
    clean.includes('perorangan') ||
    clean.includes('individu') ||
    clean.includes('pribadi') ||
    clean.includes('personal') ||
    clean.includes('karyawan') ||
    clean.includes('orang')
  ) {
    return 'individual';
  }
  return 'supplier';
}

export function parseImportedPaymentTerm(raw: string): ExpensePaymentTerm {
  const clean = normalizeKey(raw);
  if (!clean) return 'cash_immediate';
  if (
    clean === 'tempo' ||
    clean.includes('tempo') ||
    clean.includes('hutang') ||
    clean.includes('utang') ||
    clean.includes('kredit') ||
    clean.includes('termin') ||
    clean.includes('cicil')
  ) {
    return 'tempo';
  }
  return 'cash_immediate';
}

export function parseImportedPaymentStatus(raw: string): ExpensePaymentStatus | undefined {
  const clean = normalizeKey(raw);
  if (!clean || clean === '-') return undefined;
  if (
    clean === 'unpaid' ||
    clean.includes('belum') ||
    clean.includes('unpaid') ||
    clean.includes('hutang') ||
    clean.includes('utang') ||
    clean.includes('pending') ||
    clean.includes('menunggu') ||
    clean.includes('tunggak')
  ) {
    return 'unpaid';
  }
  if (
    clean === 'paid' ||
    clean.includes('sudah') ||
    clean.includes('lunas') ||
    clean.includes('terbayar') ||
    clean.includes('dibayar') ||
    clean.includes('paid') ||
    clean.includes('selesai') ||
    clean.includes('done')
  ) {
    return 'paid';
  }
  return undefined;
}

export function parseImportedFundingSource(raw: string): ExpenseFundingSource {
  const exact = parseExpenseFundingSource(raw);
  if (exact) return exact;

  const clean = normalizeKey(raw);
  if (!clean || clean === '-') return 'kas_cafe';

  for (const src of EXPENSE_FUNDING_SOURCES) {
    if (normalizeKey(src.id) === clean || normalizeKey(src.label) === clean) {
      return src.id;
    }
  }

  if (
    clean.includes('talang') ||
    clean.includes('reimburse') ||
    clean.includes('rembes') ||
    clean.includes('ditalangi')
  ) {
    return 'dana_talang';
  }
  if (
    clean.includes('owner') ||
    clean.includes('partner') ||
    clean.includes('pribadi') ||
    clean.includes('pemilik')
  ) {
    return 'owner_lain';
  }
  if (
    clean.includes('keuntungan') ||
    clean.includes('untung') ||
    clean.includes('profit') ||
    clean.includes('laba')
  ) {
    return 'keuntungan_cafe';
  }
  return 'kas_cafe';
}

function sanitizeFilePrefix(shopName?: string): string {
  const base = (shopName || 'BrewFlow').replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  return base || 'BrewFlow';
}

// ============================================================================
// 1. TEMPLATE BUILDERS (DOWNLOADABLE .XLSX)
// ============================================================================

export function buildOrdersImportTemplatePayload(shopName?: string): ExcelExportPayload {
  const prefix = sanitizeFilePrefix(shopName);

  const sampleRows: Array<Record<string, string | number>> = [
    {
      'No. Order': 'MIG-20261101-001',
      Tanggal: '2026-11-01 09:15',
      Pelanggan: 'Alya Rahmawati',
      'Tipe Order': 'Dine-in',
      Meja: 'Meja 03',
      Kasir: 'Dimas Pratama',
      'Nama Menu': 'Es Kopi Susu Gula Aren',
      Qty: 2,
      'Harga Satuan': 28000,
      Diskon: 5600,
      Pajak: 8040,
      'Metode Pembayaran': 'QRIS',
      Status: 'Selesai',
      Catatan: 'Migrasi data dari POS lama (Order 2 item - baris 1)',
    },
    {
      'No. Order': 'MIG-20261101-001',
      Tanggal: '2026-11-01 09:15',
      Pelanggan: 'Alya Rahmawati',
      'Tipe Order': 'Dine-in',
      Meja: 'Meja 03',
      Kasir: 'Dimas Pratama',
      'Nama Menu': 'Butter Croissant Artisan',
      Qty: 1,
      'Harga Satuan': 30000,
      Diskon: 5600,
      Pajak: 8040,
      'Metode Pembayaran': 'QRIS',
      Status: 'Selesai',
      Catatan: 'Baris 2 untuk No. Order yang sama akan otomatis digabung ke 1 struk',
    },
    {
      'No. Order': 'MIG-20261101-002',
      Tanggal: '2026-11-01 11:40',
      Pelanggan: 'Walk-in Guest',
      'Tipe Order': 'Takeaway',
      Meja: 'Takeaway',
      Kasir: 'Dimas Pratama',
      'Nama Menu': 'Iced Americano',
      Qty: 1,
      'Harga Satuan': 24000,
      Diskon: 0,
      Pajak: 2400,
      'Metode Pembayaran': 'Tunai',
      Status: 'Selesai',
      Catatan: 'Contoh pesanan 1 item',
    },
  ];

  const guideRows: Array<Record<string, string | number>> = [
    {
      Kolom: 'No. Order',
      Wajib: 'Ya',
      Format_Contoh: 'MIG-20261101-001',
      Keterangan:
        'Nomor struk/transaksi unik. Jika 1 pesanan terdiri dari beberapa menu, tulis No. Order yang sama pada baris berbeda — sistem otomatis menggabungkannya menjadi 1 pesanan.',
    },
    {
      Kolom: 'Tanggal',
      Wajib: 'Ya',
      Format_Contoh: '2026-11-01 09:15 atau 01/11/2026',
      Keterangan:
        'Tanggal & jam transaksi (YYYY-MM-DD HH:mm, YYYY-MM-DD, atau DD/MM/YYYY). Format tanggal bawaan Excel juga otomatis dikenali.',
    },
    {
      Kolom: 'Pelanggan',
      Wajib: 'Opsional',
      Format_Contoh: 'Walk-in Guest / Nama Pelanggan',
      Keterangan: 'Kosongkan jika pelanggan umum (otomatis diisi Walk-in Guest).',
    },
    {
      Kolom: 'Tipe Order',
      Wajib: 'Opsional',
      Format_Contoh: 'Dine-in | Takeaway | Delivery',
      Keterangan: 'Default: Dine-in jika dikosongkan.',
    },
    {
      Kolom: 'Meja',
      Wajib: 'Opsional',
      Format_Contoh: 'Meja 01 / Takeaway',
      Keterangan: 'Nomor meja atau keterangan pengambilan.',
    },
    {
      Kolom: 'Kasir',
      Wajib: 'Opsional',
      Format_Contoh: 'Dimas Pratama',
      Keterangan: 'Nama kasir yang melayani. Jika kosong, otomatis memakai nama akun Anda saat import.',
    },
    {
      Kolom: 'Nama Menu',
      Wajib: 'Ya',
      Format_Contoh: 'Es Kopi Susu Gula Aren',
      Keterangan:
        'Nama menu yang terjual. Jika sama dengan katalog Menu & HPP, sistem otomatis menautkan ID menu & HPP historisnya.',
    },
    {
      Kolom: 'Qty',
      Wajib: 'Ya',
      Format_Contoh: '2',
      Keterangan: 'Jumlah porsi terjual (angka bulat minimal 1).',
    },
    {
      Kolom: 'Harga Satuan',
      Wajib: 'Ya',
      Format_Contoh: '28000',
      Keterangan: 'Harga jual per 1 porsi dalam Rupiah (boleh angka polos atau format Rp).',
    },
    {
      Kolom: 'Diskon',
      Wajib: 'Opsional',
      Format_Contoh: '5600',
      Keterangan:
        'Total diskon untuk 1 No. Order (Rp). Untuk pesanan multi-baris, cukup diisi sama atau di baris pertama saja (tidak dijumlahkan ganda).',
    },
    {
      Kolom: 'Pajak',
      Wajib: 'Opsional',
      Format_Contoh: '8040',
      Keterangan:
        'Total pajak PB1/PPN untuk 1 No. Order (Rp). Tidak dijumlahkan ganda pada baris tambahan dengan No. Order yang sama.',
    },
    {
      Kolom: 'Metode Pembayaran',
      Wajib: 'Opsional',
      Format_Contoh: 'Tunai | QRIS | Debit',
      Keterangan: 'Default: Tunai jika dikosongkan.',
    },
    {
      Kolom: 'Status',
      Wajib: 'Opsional',
      Format_Contoh: 'Selesai | Draft | Batal',
      Keterangan: 'Default: Selesai. Import pesanan historis TIDAK memotong stok bahan baku saat ini.',
    },
    {
      Kolom: 'Catatan',
      Wajib: 'Opsional',
      Format_Contoh: 'Less sugar / Migrasi POS lama',
      Keterangan: 'Catatan tambahan transaksi.',
    },
  ];

  return {
    fileName: `Template_Import_Pesanan_${prefix}.xlsx`,
    recordCount: sampleRows.length,
    summaryText: 'Template Excel migrasi data pesanan (2 sheet: Data_Pesanan & Panduan_Pengisian).',
    sheets: [
      { name: 'Data_Pesanan', rows: sampleRows },
      { name: 'Panduan_Pengisian', rows: guideRows },
    ],
  };
}

export function buildFinanceImportTemplatePayload(shopName?: string): ExcelExportPayload {
  const prefix = sanitizeFilePrefix(shopName);

  const expenseSampleRows: Array<Record<string, string | number>> = [
    {
      Tanggal: '2026-11-01',
      'No. Invoice': 'INV-MIG-001',
      'Kategori Pengeluaran': 'Pembelian Bahan Baku',
      'Pihak Penerima': 'Supplier / Vendor',
      'Supplier / Penerima': 'Kopi Nusantara Roastery',
      'Nama Item / Keterangan': 'Biji Kopi House Blend Arabica',
      Qty: 2000,
      Satuan: 'gr',
      'Harga Satuan': 260,
      'Total Biaya': 520000,
      'Diskon Item': 0,
      'Voucher Marketplace': 0,
      Ongkir: 0,
      'Biaya Layanan': 0,
      Channel: 'Offline',
      'Nama Marketplace': '',
      'Sistem Pembayaran': 'Langsung Lunas',
      'Status Pembayaran': 'Sudah Dibayar',
      'Sumber Pembayaran': 'Kas Cafe',
      'Dibayarkan Oleh': 'Neny Andrika',
      'Jatuh Tempo': '',
      'Tanggal Pelunasan': '2026-11-01',
      'Metode Pembayaran': 'Transfer Bank',
      Catatan: 'Migrasi pembelian bahan baku awal bulan dari Kas Cafe',
    },
    {
      Tanggal: '2026-11-02',
      'No. Invoice': 'INV-MIG-002',
      'Kategori Pengeluaran': 'Kemasan & Perlengkapan',
      'Pihak Penerima': 'Supplier / Vendor',
      'Supplier / Penerima': 'Toko Packaging Jaya (Shopee)',
      'Nama Item / Keterangan': 'Cup Plastik 16oz + Tutup',
      Qty: 500,
      Satuan: 'pcs',
      'Harga Satuan': 950,
      'Total Biaya': 450000,
      'Diskon Item': 25000,
      'Voucher Marketplace': 15000,
      Ongkir: 18000,
      'Biaya Layanan': 2000,
      Channel: 'Marketplace',
      'Nama Marketplace': 'Shopee',
      'Sistem Pembayaran': 'Langsung Lunas',
      'Status Pembayaran': 'Sudah Dibayar',
      'Sumber Pembayaran': 'Dana Talang',
      'Dibayarkan Oleh': 'Pak Budi (Owner)',
      'Jatuh Tempo': '',
      'Tanggal Pelunasan': '2026-11-02',
      'Metode Pembayaran': 'QRIS',
      Catatan: 'Contoh pembelian marketplace ditalangi terlebih dahulu (Dana Talang)',
    },
    {
      Tanggal: '2026-11-05',
      'No. Invoice': 'EXP-MIG-003',
      'Kategori Pengeluaran': 'Listrik, Air & Internet',
      'Pihak Penerima': 'Supplier / Vendor',
      'Supplier / Penerima': 'PLN & Biznet Fiber',
      'Nama Item / Keterangan': 'Tagihan Listrik & WiFi Kedai Bulan Nov',
      Qty: 1,
      Satuan: 'bulan',
      'Harga Satuan': 1850000,
      'Total Biaya': 1850000,
      'Diskon Item': 0,
      'Voucher Marketplace': 0,
      Ongkir: 0,
      'Biaya Layanan': 0,
      Channel: 'Offline',
      'Nama Marketplace': '',
      'Sistem Pembayaran': 'Langsung Lunas',
      'Status Pembayaran': 'Sudah Dibayar',
      'Sumber Pembayaran': 'Keuntungan Cafe',
      'Dibayarkan Oleh': 'Neny Andrika',
      'Jatuh Tempo': '',
      'Tanggal Pelunasan': '2026-11-05',
      'Metode Pembayaran': 'Transfer Bank',
      Catatan: 'Biaya operasional rutin dibayar dari Keuntungan Cafe',
    },
    {
      Tanggal: '2026-11-08',
      'No. Invoice': 'EXP-MIG-004',
      'Kategori Pengeluaran': 'Perawatan Mesin',
      'Pihak Penerima': 'Perorangan',
      'Supplier / Penerima': 'Pak Hendra (Teknisi Mesin Espresso)',
      'Nama Item / Keterangan': 'Servis Rutin & Ganti Gasket Grouphead',
      Qty: 1,
      Satuan: 'paket',
      'Harga Satuan': 650000,
      'Total Biaya': 650000,
      'Diskon Item': 0,
      'Voucher Marketplace': 0,
      Ongkir: 0,
      'Biaya Layanan': 0,
      Channel: 'Offline',
      'Nama Marketplace': '',
      'Sistem Pembayaran': 'Tempo',
      'Status Pembayaran': 'Belum Dibayar',
      'Sumber Pembayaran': 'Owner Lain',
      'Dibayarkan Oleh': 'Partner Owner',
      'Jatuh Tempo': '2026-11-22',
      'Tanggal Pelunasan': '',
      'Metode Pembayaran': 'Transfer Bank',
      Catatan: 'Contoh tagihan tempo perorangan belum dibayar',
    },
  ];

  const incomeSampleRows: Array<Record<string, string | number>> = [
    {
      Tanggal: '2026-11-01',
      'No. Referensi': 'INC-MIG-001',
      'Kategori Pemasukan': 'Tambahan Modal',
      'Sumber Pemasukan': 'Saldo Kas Awal Migrasi Owner',
      Nominal: 15000000,
      'Metode Pembayaran': 'Transfer Bank',
      Catatan: 'Saldo awal kas masuk saat migrasi sistem',
    },
    {
      Tanggal: '2026-11-10',
      'No. Referensi': 'INC-MIG-002',
      'Kategori Pemasukan': 'Catering & Event',
      'Sumber Pemasukan': 'Coffee Break Kantor PT Maju Bersama',
      Nominal: 2500000,
      'Metode Pembayaran': 'Transfer Bank',
      Catatan: 'Paket 50 cup kopi & snack untuk rapat',
    },
  ];

  const guideRows: Array<Record<string, string | number>> = [
    {
      Sheet: 'Pengeluaran_Pembelian',
      Kolom: 'Tanggal & No. Invoice',
      Wajib: 'Ya',
      Nilai_Didukung: 'YYYY-MM-DD (misal 2026-11-01) · No. Invoice unik per faktur',
      Keterangan:
        'Jika 1 invoice memiliki beberapa item, tulis No. Invoice yang sama pada tiap baris — sistem otomatis mengelompokkannya menjadi 1 transaksi pembelian.',
    },
    {
      Sheet: 'Pengeluaran_Pembelian',
      Kolom: 'Kategori Pengeluaran',
      Wajib: 'Ya',
      Nilai_Didukung: EXPENSE_CATEGORIES.map((c) => c.label).join(' | '),
      Keterangan: 'Gunakan salah satu nama kategori di samping. Jika kosong, default: Pembelian Bahan Baku.',
    },
    {
      Sheet: 'Pengeluaran_Pembelian',
      Kolom: 'Pihak Penerima',
      Wajib: 'Opsional',
      Nilai_Didukung: 'Supplier / Vendor | Perorangan',
      Keterangan: 'Menandai apakah pengeluaran dibayarkan ke supplier/toko atau ke perorangan. Default: Supplier / Vendor.',
    },
    {
      Sheet: 'Pengeluaran_Pembelian',
      Kolom: 'Qty, Harga Satuan, Total Biaya',
      Wajib: 'Ya',
      Nilai_Didukung: 'Angka positif (Rp)',
      Keterangan:
        'Boleh isi Qty + Harga Satuan, atau langsung isi Total Biaya (sistem otomatis menghitung harga satuan jika dikosongkan).',
    },
    {
      Sheet: 'Pengeluaran_Pembelian',
      Kolom: 'Sistem Pembayaran & Jatuh Tempo',
      Wajib: 'Opsional',
      Nilai_Didukung: 'Sistem: Langsung Lunas | Tempo · Jatuh Tempo: YYYY-MM-DD (opsional)',
      Keterangan:
        'Gunakan "Tempo" untuk pengeluaran bertempo/hutang dan isi kolom "Jatuh Tempo" (misal 2026-11-22). Jika kosong, default: Langsung Lunas.',
    },
    {
      Sheet: 'Pengeluaran_Pembelian',
      Kolom: 'Status Pembayaran',
      Wajib: 'Opsional',
      Nilai_Didukung: 'Sudah Dibayar | Belum Dibayar (juga mendukung: Lunas | Belum Lunas)',
      Keterangan:
        'Menandai apakah transaksi sudah dibayarkan atau masih belum dibayar. Jika kosong: Tempo tanpa Tanggal Pelunasan otomatis Belum Dibayar, selain itu Sudah Dibayar.',
    },
    {
      Sheet: 'Pengeluaran_Pembelian',
      Kolom: 'Sumber Pembayaran',
      Wajib: 'Opsional',
      Nilai_Didukung: EXPENSE_FUNDING_SOURCES.map((s) => s.label).join(' | '),
      Keterangan:
        'Sumber dana pembayaran: Kas Cafe, Dana Talang, Owner Lain, atau Keuntungan Cafe. Default: Kas Cafe jika dikosongkan.',
    },
    {
      Sheet: 'Pengeluaran_Pembelian',
      Kolom: 'Dibayarkan Oleh & Tanggal Pelunasan',
      Wajib: 'Opsional',
      Nilai_Didukung: 'Dibayarkan Oleh: Nama orang/owner/kasir · Tanggal Pelunasan: YYYY-MM-DD',
      Keterangan:
        'Nama pihak yang membayarkan atau menalangi pengeluaran (misal: Neny Andrika, Pak Budi). Jika kosong saat Sudah Dibayar, otomatis memakai nama akun pengimport.',
    },
    {
      Sheet: 'Pengeluaran_Pembelian',
      Kolom: 'Channel & Diskon Marketplace',
      Wajib: 'Opsional',
      Nilai_Didukung: 'Channel: Offline | Marketplace (Shopee, Tokopedia, TikTok Shop, dll.)',
      Keterangan:
        'Diskon Item, Voucher Marketplace, Ongkir, dan Biaya Layanan otomatis dihitung ke total invoice bersih.',
    },
    {
      Sheet: 'Pemasukan_Non_Penjualan',
      Kolom: 'Kategori Pemasukan',
      Wajib: 'Ya',
      Nilai_Didukung: FINANCE_INCOME_CATEGORIES.map((c) => c.label).join(' | '),
      Keterangan:
        'Khusus pemasukan di luar penjualan kasir (modal awal, investor, catering, penjualan biji/merch, dll). Penjualan kasir diimport dari menu Pesanan.',
    },
    {
      Sheet: 'Pemasukan_Non_Penjualan',
      Kolom: 'Sumber Pemasukan & Nominal',
      Wajib: 'Ya',
      Nilai_Didukung: 'Teks nama sumber & Nominal > 0 (Rp)',
      Keterangan: 'Akan langsung masuk ke riwayat Pemasukan & Dashboard Laba Rugi menu Keuangan.',
    },
    {
      Sheet: 'Semua Sheet',
      Kolom: 'Metode Pembayaran',
      Wajib: 'Opsional',
      Nilai_Didukung: 'Transfer Bank | Tunai | QRIS | Kartu Debit',
      Keterangan: 'Default: Transfer Bank jika dikosongkan.',
    },
  ];

  return {
    fileName: `Template_Import_Keuangan_${prefix}.xlsx`,
    recordCount: expenseSampleRows.length + incomeSampleRows.length,
    summaryText:
      'Template Excel migrasi keuangan terbaru (Status Pembayaran, Sumber Pembayaran, Dibayarkan Oleh, Tempo, & Pemasukan).',
    sheets: [
      { name: 'Pengeluaran_Pembelian', rows: expenseSampleRows },
      { name: 'Pemasukan_Non_Penjualan', rows: incomeSampleRows },
      { name: 'Panduan_Pengisian', rows: guideRows },
    ],
  };
}

// ============================================================================
// 2. ORDERS WORKBOOK PARSER
// ============================================================================

function findOrdersWorksheet(workbook: ParsedWorkbook): ParsedWorksheet | null {
  if (workbook.sheets.length === 0) return null;

  const byName = workbook.sheets.find((sheet) => {
    const n = normalizeKey(sheet.name);
    return (
      n.includes('data pesanan') ||
      n.includes('detail item') ||
      n.includes('pesanan') ||
      n.includes('order') ||
      n.includes('penjualan')
    );
  });
  if (byName && byName.rows.length > 0) return byName;

  // Fallback: pick first sheet that contains order-like headers (and is not Panduan/Ringkasan)
  const byHeaders = workbook.sheets.find((sheet) => {
    const n = normalizeKey(sheet.name);
    if (n.includes('panduan') || n.includes('guide') || n.includes('ringkasan')) return false;
    const headerStr = sheet.headers.map(normalizeKey).join(' | ');
    return (
      headerStr.includes('no order') ||
      headerStr.includes('nama menu') ||
      headerStr.includes('menu')
    );
  });
  return byHeaders ?? workbook.sheets[0];
}

export function parseOrdersWorkbook(
  workbook: ParsedWorkbook,
  options: {
    existingOrderNumbers: string[];
    menus: MenuItem[];
    inventory: InventoryItem[];
    defaultCashierId: string;
    defaultCashierName: string;
  }
): OrdersImportParseResult {
  const sheet = findOrdersWorksheet(workbook);
  if (!sheet || sheet.rows.length === 0) {
    return {
      orders: [],
      totalSourceRows: 0,
      duplicateOrderNumbers: [],
      issues: [
        {
          sheetName: sheet?.name ?? 'Workbook',
          rowNumber: 1,
          message:
            'Tidak ada baris data pesanan yang ditemukan. Pastikan data diisi pada sheet "Data_Pesanan".',
        },
      ],
      totalRevenue: 0,
      detectedSheetName: sheet?.name ?? '-',
    };
  }

  const existingSet = new Set(options.existingOrderNumbers.map((n) => n.trim().toUpperCase()));
  const menuByLowerName = new Map<string, { menu: MenuItem; unitHpp: number }>();
  for (const menu of options.menus) {
    const hpp = calculateMenuHpp(menu.selling_price, menu.recipes, options.inventory).totalHpp;
    menuByLowerName.set(menu.name.trim().toLowerCase(), { menu, unitHpp: hpp });
  }

  const issues: ImportValidationIssue[] = [];
  const duplicateSet = new Set<string>();

  interface GroupedOrderDraft {
    orderNumber: string;
    createdAtIso: string;
    customerName: string | null;
    orderType: OrderType;
    tableNumber: string;
    cashierName: string;
    discountAmount: number;
    taxAmount: number;
    paymentMethod: PaymentMethod;
    status: OrderStatus;
    notesParts: string[];
    items: OrderItemRecord[];
  }

  const grouped = new Map<string, GroupedOrderDraft>();

  sheet.rows.forEach((row, idx) => {
    const v = row.values;
    const rawOrderNo = getField(v, ['No. Order', 'No Order', 'Order Number', 'Nomor Order', 'Kode Transaksi']);
    const rawDate = getField(v, ['Tanggal', 'Waktu', 'Tanggal Transaksi', 'Date', 'Created At']);
    const rawMenu = getField(v, ['Nama Menu', 'Menu', 'Item', 'Produk', 'Nama Produk']);
    const rawQty = getField(v, ['Qty', 'Jumlah', 'Quantity']);
    const rawUnitPrice = getField(v, ['Harga Satuan', 'Harga Satuan (Rp)', 'Harga', 'Unit Price', 'Price']);
    const rawLineSubtotal = getField(v, ['Subtotal Item (Rp)', 'Subtotal Item', 'Subtotal', 'Subtotal (Rp)', 'Total', 'Total Akhir', 'Total Akhir (Rp)']);

    // Skip obvious empty or summary rows
    if (!rawOrderNo && !rawMenu && !rawDate) return;

    const orderNumber =
      rawOrderNo || `MIG-${new Date().toISOString().slice(2, 10).replaceAll('-', '')}-${String(idx + 1).padStart(3, '0')}`;
    const orderKey = orderNumber.trim().toUpperCase();

    if (existingSet.has(orderKey)) {
      duplicateSet.add(orderNumber.trim());
      return;
    }

    const parsedDate = parseFlexibleDateToIso(rawDate);
    if (!parsedDate) {
      issues.push({
        sheetName: sheet.name,
        rowNumber: row.rowNumber,
        message: `Format tanggal "${rawDate || '(kosong)'}" tidak valid. Gunakan format YYYY-MM-DD atau DD/MM/YYYY.`,
      });
      return;
    }

    if (!rawMenu) {
      issues.push({
        sheetName: sheet.name,
        rowNumber: row.rowNumber,
        message: 'Kolom "Nama Menu" wajib diisi.',
      });
      return;
    }

    const qty = Math.max(0, Math.round(parseFlexibleNumber(rawQty || '1')));
    if (qty <= 0) {
      issues.push({
        sheetName: sheet.name,
        rowNumber: row.rowNumber,
        message: `Qty menu "${rawMenu}" harus lebih dari 0.`,
      });
      return;
    }

    let unitPrice = parseFlexibleNumber(rawUnitPrice);
    const explicitSubtotal = parseFlexibleNumber(rawLineSubtotal);
    if (unitPrice <= 0 && explicitSubtotal > 0) {
      unitPrice = Math.round(explicitSubtotal / qty);
    }
    if (unitPrice < 0) {
      issues.push({
        sheetName: sheet.name,
        rowNumber: row.rowNumber,
        message: `Harga satuan menu "${rawMenu}" tidak boleh negatif.`,
      });
      return;
    }

    const matchedMenu = menuByLowerName.get(rawMenu.toLowerCase());
    const itemSubtotal = Math.round(unitPrice * qty);
    const itemRecord: OrderItemRecord = {
      id: `imp-oi-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
      menu_id: matchedMenu ? matchedMenu.menu.id : `migrated-${normalizeKey(rawMenu).replace(/\s+/g, '-') || idx}`,
      menu_name: rawMenu,
      quantity: qty,
      unit_price: Math.round(unitPrice),
      unit_hpp: matchedMenu ? matchedMenu.unitHpp : 0,
      subtotal: itemSubtotal,
    };

    const rawCustomer = getField(v, ['Pelanggan', 'Customer', 'Nama Pelanggan']);
    const rawType = getField(v, ['Tipe Order', 'Tipe', 'Order Type', 'Jenis Pesanan']);
    const rawTable = getField(v, ['Meja', 'No. Meja', 'Table']);
    const rawCashier = getField(v, ['Kasir', 'Cashier', 'Nama Kasir']);
    const rawDiscount = getField(v, ['Diskon', 'Diskon (Rp)', 'Discount']);
    const rawTax = getField(v, ['Pajak', 'Pajak (Rp)', 'Tax', 'PB1']);
    const rawPayment = getField(v, ['Metode Pembayaran', 'Pembayaran', 'Payment Method', 'Payment']);
    const rawStatus = getField(v, ['Status', 'Order Status']);
    const rawNotes = getField(v, ['Catatan', 'Notes', 'Keterangan']);

    const existingGroup = grouped.get(orderKey);
    if (existingGroup) {
      existingGroup.items.push(itemRecord);
      if (rawNotes && !existingGroup.notesParts.includes(rawNotes)) {
        existingGroup.notesParts.push(rawNotes);
      }
      if (existingGroup.discountAmount === 0 && rawDiscount) {
        existingGroup.discountAmount = Math.max(0, Math.round(parseFlexibleNumber(rawDiscount)));
      }
      if (existingGroup.taxAmount === 0 && rawTax) {
        existingGroup.taxAmount = Math.max(0, Math.round(parseFlexibleNumber(rawTax)));
      }
      return;
    }

    const orderType = parseOrderType(rawType);
    grouped.set(orderKey, {
      orderNumber: orderNumber.trim(),
      createdAtIso: parsedDate,
      customerName:
        rawCustomer && rawCustomer.toLowerCase() !== 'walk-in guest' ? rawCustomer : null,
      orderType,
      tableNumber:
        rawTable ||
        (orderType === 'takeaway' ? 'Takeaway' : orderType === 'delivery' ? 'Delivery' : 'Meja 01'),
      cashierName: rawCashier || options.defaultCashierName,
      discountAmount: Math.max(0, Math.round(parseFlexibleNumber(rawDiscount))),
      taxAmount: Math.max(0, Math.round(parseFlexibleNumber(rawTax))),
      paymentMethod: parseOrderPaymentMethod(rawPayment),
      status: parseOrderStatus(rawStatus),
      notesParts: rawNotes ? [rawNotes] : [],
      items: [itemRecord],
    });
  });

  const orders: OrderRecord[] = [];
  let seq = 0;
  for (const draft of grouped.values()) {
    seq += 1;
    const subtotal = draft.items.reduce((sum, it) => sum + it.subtotal, 0);
    const discountAmount = Math.min(subtotal, draft.discountAmount);
    const totalAmount = Math.max(0, Math.round(subtotal - discountAmount + draft.taxAmount));
    orders.push({
      id: `imp-ord-${Date.now()}-${seq}-${Math.random().toString(36).slice(2, 6)}`,
      order_number: draft.orderNumber,
      cashier_id: options.defaultCashierId,
      cashier_name: draft.cashierName,
      customer_id: null,
      customer_name: draft.customerName,
      order_type: draft.orderType,
      table_number: draft.tableNumber,
      subtotal,
      discount_amount: discountAmount,
      tax_amount: draft.taxAmount,
      total_amount: totalAmount,
      payment_method: draft.paymentMethod,
      status: draft.status,
      sync_status: 'local',
      notes: draft.notesParts.join(' · ') || 'Migrasi Excel',
      items: draft.items,
      created_at: draft.createdAtIso,
    });
  }

  // Sort newest first
  orders.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

  const totalRevenue = orders
    .filter((o) => o.status === 'completed')
    .reduce((sum, o) => sum + o.total_amount, 0);

  return {
    orders,
    totalSourceRows: sheet.rows.length,
    duplicateOrderNumbers: Array.from(duplicateSet),
    issues,
    totalRevenue,
    detectedSheetName: sheet.name,
  };
}

// ============================================================================
// 3. FINANCE WORKBOOK PARSER (PENGELUARAN/PEMBELIAN + PEMASUKAN NON-PENJUALAN)
// ============================================================================

function classifyFinanceSheet(sheet: ParsedWorksheet): 'expense' | 'income' | 'ignore' {
  const n = normalizeKey(sheet.name);
  if (n.includes('panduan') || n.includes('guide') || n.includes('ringkasan') || n.includes('laba rugi')) {
    return 'ignore';
  }
  if (n.includes('pemasukan') || n.includes('income')) {
    return 'income';
  }
  if (n.includes('pengeluaran') || n.includes('pembelian') || n.includes('expense') || n.includes('purchase')) {
    return 'expense';
  }

  // Fallback header inspection (for single-sheet CSV or renamed sheets)
  const headerStr = sheet.headers.map(normalizeKey).join(' | ');
  if (
    headerStr.includes('sumber pemasukan') ||
    headerStr.includes('kategori pemasukan') ||
    headerStr.includes('no referensi')
  ) {
    return 'income';
  }
  if (
    headerStr.includes('no invoice') ||
    headerStr.includes('supplier') ||
    headerStr.includes('kategori pengeluaran') ||
    headerStr.includes('total biaya') ||
    headerStr.includes('sumber pembayaran') ||
    headerStr.includes('dibayarkan oleh')
  ) {
    return 'expense';
  }
  return 'ignore';
}

function generateUniqueImportedSku(
  itemName: string,
  categoryType: ItemCategoryType,
  usedSkus: Set<string>,
  seq: number
): string {
  const prefix =
    categoryType === 'raw_material'
      ? 'BB'
      : categoryType === 'packaging'
        ? 'KM'
        : categoryType === 'asset'
          ? 'AS'
          : 'OP';
  const cleanWords = itemName
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const code =
    cleanWords.length >= 2
      ? `${cleanWords[0].slice(0, 2)}${cleanWords[1].slice(0, 2)}`.slice(0, 4)
      : (cleanWords[0] ?? 'ITEM').slice(0, 4);

  let counter = seq;
  let candidate = `${prefix}-${code}-${String(counter).padStart(3, '0')}`;
  while (usedSkus.has(candidate.toUpperCase())) {
    counter += 1;
    candidate = `${prefix}-${code}-${String(counter).padStart(3, '0')}`;
  }
  usedSkus.add(candidate.toUpperCase());
  return candidate;
}

export function parseFinanceWorkbook(
  workbook: ParsedWorkbook,
  options: {
    existingInvoiceNumbers: string[];
    existingIncomeRefs: string[];
    inventory: InventoryItem[];
    defaultRecordedByName: string;
  }
): FinanceImportParseResult {
  const existingInvSet = new Set(options.existingInvoiceNumbers.map((x) => x.trim().toUpperCase()));
  const existingIncSet = new Set(options.existingIncomeRefs.map((x) => x.trim().toUpperCase()));
  const inventoryByLowerName = new Map<string, InventoryItem>(
    options.inventory.map((inv) => [inv.name.trim().toLowerCase(), inv])
  );
  const usedSkus = new Set<string>(options.inventory.map((inv) => inv.sku.trim().toUpperCase()));
  const plannedNewInventoryByLowerName = new Map<string, InventoryItem>();
  const touchedUniqueInventoryIds = new Set<string>();

  const issues: ImportValidationIssue[] = [];
  const dupInvoices = new Set<string>();
  const dupIncomes = new Set<string>();

  const expenseSheets: ParsedWorksheet[] = [];
  const incomeSheets: ParsedWorksheet[] = [];

  for (const sheet of workbook.sheets) {
    const kind = classifyFinanceSheet(sheet);
    if (kind === 'expense') expenseSheets.push(sheet);
    else if (kind === 'income') incomeSheets.push(sheet);
  }

  if (expenseSheets.length === 0 && incomeSheets.length === 0) {
    return {
      purchases: [],
      incomes: [],
      newInventoryItems: [],
      totalExpenseRows: 0,
      totalIncomeRows: 0,
      duplicateInvoiceNumbers: [],
      duplicateIncomeRefs: [],
      issues: [
        {
          sheetName: workbook.sheets[0]?.name ?? 'Workbook',
          rowNumber: 1,
          message:
            'Format sheet tidak dikenali. Gunakan template resmi dengan sheet "Pengeluaran_Pembelian" dan/atau "Pemasukan_Non_Penjualan".',
        },
      ],
      totalExpenseAmount: 0,
      totalIncomeAmount: 0,
      matchedInventoryItemsCount: 0,
      inventorySyncItemCount: 0,
    };
  }

  // --- Parse Pengeluaran / Pembelian ---
  interface PurchaseGroupDraft {
    invoiceNumber: string;
    purchaseDateIso: string;
    expenseCategory: ExpenseCategoryId;
    payeeType: ExpensePayeeType;
    supplierName: string;
    paymentMethod: ExpensePaymentMethod;
    paymentTerm: ExpensePaymentTerm;
    paymentStatus: ExpensePaymentStatus;
    paymentSource: ExpenseFundingSource;
    paidByName?: string;
    dueDateIso?: string;
    paidAtIso?: string;
    channel: PurchaseChannel;
    marketplaceName?: string;
    voucherDiscount: number;
    shippingCost: number;
    serviceFee: number;
    notesParts: string[];
    items: PurchaseItemRecord[];
    grossSubtotal: number;
    totalItemDiscount: number;
  }

  const purchaseGroups = new Map<string, PurchaseGroupDraft>();
  let totalExpenseRows = 0;
  let matchedInventoryItemsCount = 0;

  for (const sheet of expenseSheets) {
    totalExpenseRows += sheet.rows.length;
    sheet.rows.forEach((row, idx) => {
      const v = row.values;
      const rawDate = getField(v, ['Tanggal', 'Tanggal & Jam', 'Tanggal Pembelian', 'Date']);
      const rawInvoice = getField(v, ['No. Invoice', 'No Invoice', 'Invoice', 'Nomor Invoice', 'Faktur']);
      const rawCategory = getField(v, ['Kategori Pengeluaran', 'Kategori', 'Category']);
      const rawPayeeType = getField(v, ['Pihak Penerima', 'Tipe Pihak Penerima', 'Tipe Penerima', 'Payee Type']);
      const rawSupplier = getField(v, ['Supplier / Penerima', 'Supplier', 'Vendor', 'Penerima', 'Toko']);
      const rawItemName = getField(v, ['Nama Item / Keterangan', 'Nama Item / Deskripsi', 'Nama Item', 'Item', 'Keterangan', 'Deskripsi']);
      const rawQty = getField(v, ['Qty', 'Jumlah', 'Quantity']);
      const rawUnit = getField(v, ['Satuan', 'Unit']);
      const rawUnitPrice = getField(v, ['Harga Satuan', 'Harga Satuan (Rp)', 'Harga']);
      const rawTotal = getField(v, [
        'Total Biaya',
        'Total Biaya (Rp)',
        'Total Netto Dibayar (Rp)',
        'Total',
        'Total (Rp)',
        'Nominal',
        'Subtotal',
      ]);
      const rawItemDiscount = getField(v, ['Diskon Item', 'Diskon Produk', 'Diskon Produk (Rp)', 'Diskon', 'Diskon (Rp)']);
      const rawVoucher = getField(v, ['Voucher Marketplace', 'Voucher Marketplace (Rp)', 'Voucher', 'Diskon Voucher']);
      const rawShipping = getField(v, ['Ongkir', 'Ongkos Kirim', 'Ongkos Kirim (Rp)', 'Biaya Kirim']);
      const rawService = getField(v, ['Biaya Layanan', 'Biaya Layanan (Rp)', 'Admin', 'Biaya Admin']);
      const rawChannel = getField(v, ['Channel', 'Channel Pembelian', 'Kanal', 'Tipe Pembelian']);
      const rawMarketplace = getField(v, ['Nama Marketplace', 'Marketplace', 'Platform']);
      const rawPayment = getField(v, ['Metode Pembayaran', 'Metode Bayar', 'Pembayaran', 'Payment']);
      const rawPaymentTerm = getField(v, ['Sistem Pembayaran', 'Tipe Pembayaran', 'Termin', 'Payment Term']);
      const rawPaymentStatus = getField(v, ['Status Pembayaran', 'Status Bayar', 'Status', 'Payment Status']);
      const rawPaymentSource = getField(v, [
        'Sumber Pembayaran',
        'Sumber Pembayaran / Dana',
        'Sumber Dana',
        'Funding Source',
        'Payment Source',
      ]);
      const rawPaidBy = getField(v, ['Dibayarkan Oleh', 'Pembayar', 'Yang Membayar', 'Paid By']);
      const rawDueDate = getField(v, ['Jatuh Tempo', 'Tanggal Jatuh Tempo', 'Due Date']);
      const rawPaidAt = getField(v, ['Tanggal Pelunasan', 'Tanggal Bayar', 'Tanggal Dibayar', 'Paid At']);
      const rawNotes = getField(v, ['Catatan', 'Notes']);

      if (!rawDate && !rawSupplier && !rawItemName && !rawTotal) return;

      const invoiceNumber =
        rawInvoice ||
        `EXP-MIG-${new Date().toISOString().slice(2, 10).replaceAll('-', '')}-${String(idx + 1).padStart(3, '0')}`;
      const invKey = invoiceNumber.trim().toUpperCase();

      if (existingInvSet.has(invKey)) {
        dupInvoices.add(invoiceNumber.trim());
        return;
      }

      const parsedDate = parseFlexibleDateToIso(rawDate);
      if (!parsedDate) {
        issues.push({
          sheetName: sheet.name,
          rowNumber: row.rowNumber,
          message: `Tanggal "${rawDate || '(kosong)'}" tidak valid. Gunakan format YYYY-MM-DD atau DD/MM/YYYY.`,
        });
        return;
      }

      const itemName = rawItemName || rawCategory || rawSupplier;
      if (!itemName) {
        issues.push({
          sheetName: sheet.name,
          rowNumber: row.rowNumber,
          message: 'Kolom "Nama Item / Keterangan" wajib diisi.',
        });
        return;
      }

      const qty = parseFlexibleNumber(rawQty || '1');
      if (qty <= 0) {
        issues.push({
          sheetName: sheet.name,
          rowNumber: row.rowNumber,
          message: `Qty item "${itemName}" harus lebih dari 0.`,
        });
        return;
      }

      const itemDiscount = Math.max(0, Math.round(parseFlexibleNumber(rawItemDiscount)));
      let unitPrice = parseFlexibleNumber(rawUnitPrice);
      const explicitTotal = parseFlexibleNumber(rawTotal);

      let grossLine = 0;
      let netLine = 0;
      if (unitPrice > 0 && explicitTotal > 0) {
        grossLine = Math.round(unitPrice * qty);
        netLine = Math.max(0, Math.round(explicitTotal));
      } else if (explicitTotal > 0) {
        netLine = Math.max(0, Math.round(explicitTotal));
        grossLine = netLine + itemDiscount;
        unitPrice = Number((netLine / qty).toFixed(2));
      } else if (unitPrice > 0) {
        grossLine = Math.round(unitPrice * qty);
        netLine = Math.max(0, grossLine - itemDiscount);
      } else {
        issues.push({
          sheetName: sheet.name,
          rowNumber: row.rowNumber,
          message: `Harga Satuan atau Total Biaya item "${itemName}" harus diisi lebih dari 0.`,
        });
        return;
      }

      const rowExpenseCategory = parseExpenseCategory(rawCategory);
      const isRowInventoryLinked = isInventoryLinkedExpenseCategory(rowExpenseCategory);
      const itemLower = itemName.trim().toLowerCase();
      const computedUnitPrice = Number((netLine / qty).toFixed(2));

      let resolvedInventoryItem: InventoryItem | undefined = inventoryByLowerName.get(itemLower);
      if (resolvedInventoryItem) {
        matchedInventoryItemsCount += 1;
        touchedUniqueInventoryIds.add(resolvedInventoryItem.id);
      } else if (isRowInventoryLinked) {
        const existingPlanned = plannedNewInventoryByLowerName.get(itemLower);
        if (existingPlanned) {
          resolvedInventoryItem = existingPlanned;
          if (new Date(parsedDate).getTime() >= new Date(existingPlanned.updated_at).getTime()) {
            existingPlanned.last_purchase_price = computedUnitPrice;
            existingPlanned.updated_at = parsedDate;
          }
        } else {
          const categoryType = getInventoryTypeForExpenseCategory(rowExpenseCategory);
          const defaultUnit =
            rawUnit || (categoryType === 'raw_material' ? 'gr' : 'pcs');
          const nextSeq = plannedNewInventoryByLowerName.size + 1;
          const newInvItem: InventoryItem = {
            id: `inv-imp-${Date.now()}-${nextSeq}-${Math.random().toString(36).slice(2, 5)}`,
            name: itemName.trim(),
            sku: generateUniqueImportedSku(itemName, categoryType, usedSkus, nextSeq),
            category_type: categoryType,
            expense_category: rowExpenseCategory,
            unit: defaultUnit,
            current_stock: 0,
            min_stock_threshold:
              categoryType === 'asset' ? 0 : Math.max(1, Math.round(qty * 0.2)),
            last_purchase_price: computedUnitPrice,
            asset_condition: categoryType === 'asset' ? 'Baik' : undefined,
            updated_at: parsedDate,
          };
          plannedNewInventoryByLowerName.set(itemLower, newInvItem);
          resolvedInventoryItem = newInvItem;
        }
        touchedUniqueInventoryIds.add(resolvedInventoryItem.id);
      }

      const purchaseItem: PurchaseItemRecord = {
        inventory_item_id: resolvedInventoryItem ? resolvedInventoryItem.id : null,
        item_name: itemName,
        unit: rawUnit || resolvedInventoryItem?.unit || 'pcs',
        quantity: Number(qty.toFixed(2)),
        unit_price: computedUnitPrice,
        invoice_line_price: grossLine,
        item_discount: itemDiscount,
        net_line_total: netLine,
      };

      const channel: PurchaseChannel =
        rawChannel.toLowerCase().includes('market') || Boolean(rawMarketplace)
          ? 'marketplace'
          : 'offline';

      const cleanDueRaw = rawDueDate && rawDueDate !== '-' ? rawDueDate : '';
      let parsedDueDateIso: string | undefined;
      if (cleanDueRaw) {
        const dueIso = parseFlexibleDateToIso(cleanDueRaw);
        if (!dueIso) {
          issues.push({
            sheetName: sheet.name,
            rowNumber: row.rowNumber,
            message: `Tanggal Jatuh Tempo "${cleanDueRaw}" tidak valid. Gunakan format YYYY-MM-DD atau DD/MM/YYYY.`,
          });
          return;
        }
        parsedDueDateIso = dueIso;
      }

      const cleanPaidAtRaw = rawPaidAt && rawPaidAt !== '-' ? rawPaidAt : '';
      let parsedPaidAtIso: string | undefined;
      if (cleanPaidAtRaw) {
        const paidIso = parseFlexibleDateToIso(cleanPaidAtRaw);
        if (!paidIso) {
          issues.push({
            sheetName: sheet.name,
            rowNumber: row.rowNumber,
            message: `Tanggal Pelunasan "${cleanPaidAtRaw}" tidak valid. Gunakan format YYYY-MM-DD atau DD/MM/YYYY.`,
          });
          return;
        }
        parsedPaidAtIso = paidIso;
      }

      const payeeType = parseImportedPayeeType(rawPayeeType);
      const parsedTermRaw = parseImportedPaymentTerm(rawPaymentTerm);
      const parsedStatusExplicit = parseImportedPaymentStatus(rawPaymentStatus);
      const resolvedPaymentStatus: ExpensePaymentStatus =
        parsedStatusExplicit ??
        (parsedTermRaw === 'tempo' && !parsedPaidAtIso ? 'unpaid' : 'paid');
      const resolvedPaymentTerm: ExpensePaymentTerm =
        parsedTermRaw === 'tempo' || resolvedPaymentStatus === 'unpaid' || Boolean(parsedDueDateIso)
          ? 'tempo'
          : 'cash_immediate';
      const resolvedPaymentSource = parseImportedFundingSource(rawPaymentSource);
      const cleanPaidBy = rawPaidBy && rawPaidBy !== '-' ? rawPaidBy.trim() : '';
      const resolvedPaidByName =
        cleanPaidBy || (resolvedPaymentStatus === 'paid' ? options.defaultRecordedByName : undefined);
      const resolvedPaidAtIso =
        resolvedPaymentStatus === 'paid' ? parsedPaidAtIso ?? parsedDate : undefined;

      const existing = purchaseGroups.get(invKey);
      if (existing) {
        existing.items.push(purchaseItem);
        existing.grossSubtotal += grossLine;
        existing.totalItemDiscount += itemDiscount;
        if (rawNotes && rawNotes !== '-' && !existing.notesParts.includes(rawNotes)) {
          existing.notesParts.push(rawNotes);
        }
        if (!existing.paidByName && resolvedPaidByName) {
          existing.paidByName = resolvedPaidByName;
        }
        if (!existing.dueDateIso && parsedDueDateIso) {
          existing.dueDateIso = parsedDueDateIso;
          existing.paymentTerm = 'tempo';
        }
        if (existing.paymentSource === 'kas_cafe' && rawPaymentSource) {
          existing.paymentSource = resolvedPaymentSource;
        }
        return;
      }

      purchaseGroups.set(invKey, {
        invoiceNumber: invoiceNumber.trim(),
        purchaseDateIso: parsedDate,
        expenseCategory: rowExpenseCategory,
        payeeType,
        supplierName: rawSupplier || 'Supplier Migrasi',
        paymentMethod: parseExpensePaymentMethod(rawPayment),
        paymentTerm: resolvedPaymentTerm,
        paymentStatus: resolvedPaymentStatus,
        paymentSource: resolvedPaymentSource,
        paidByName: resolvedPaidByName,
        dueDateIso: parsedDueDateIso,
        paidAtIso: resolvedPaidAtIso,
        channel,
        marketplaceName: channel === 'marketplace' ? rawMarketplace || 'Marketplace' : undefined,
        voucherDiscount: Math.max(0, Math.round(parseFlexibleNumber(rawVoucher))),
        shippingCost: Math.max(0, Math.round(parseFlexibleNumber(rawShipping))),
        serviceFee: Math.max(0, Math.round(parseFlexibleNumber(rawService))),
        notesParts: rawNotes && rawNotes !== '-' ? [rawNotes] : [],
        items: [purchaseItem],
        grossSubtotal: grossLine,
        totalItemDiscount: itemDiscount,
      });
    });
  }

  const purchases: PurchaseRecord[] = [];
  let pSeq = 0;
  for (const grp of purchaseGroups.values()) {
    pSeq += 1;
    const netItemsTotal = grp.items.reduce((s, it) => s + (it.net_line_total ?? it.quantity * it.unit_price), 0);
    const finalTotalCost = Math.max(
      0,
      Math.round(netItemsTotal - grp.voucherDiscount + grp.shippingCost + grp.serviceFee)
    );
    purchases.push({
      id: `imp-po-${Date.now()}-${pSeq}-${Math.random().toString(36).slice(2, 6)}`,
      expense_category: grp.expenseCategory,
      supplier_name: grp.supplierName,
      payee_type: grp.payeeType,
      invoice_number: grp.invoiceNumber,
      total_cost: finalTotalCost,
      payment_method: grp.paymentMethod,
      payment_term: grp.paymentTerm,
      payment_status: grp.paymentStatus,
      payment_source: grp.paymentSource,
      due_date: grp.dueDateIso,
      paid_at: grp.paidAtIso,
      paid_by_name: grp.paidByName,
      settlement_payment_method: grp.paymentStatus === 'paid' ? grp.paymentMethod : undefined,
      purchase_channel: grp.channel,
      marketplace_name: grp.marketplaceName,
      subtotal_before_discount: grp.grossSubtotal,
      total_item_discount: grp.totalItemDiscount,
      marketplace_voucher_discount: grp.voucherDiscount,
      shipping_cost: grp.shippingCost,
      service_fee: grp.serviceFee,
      notes: grp.notesParts.join(' · ') || 'Migrasi Excel',
      purchased_by_name: options.defaultRecordedByName,
      purchase_date: grp.purchaseDateIso,
      items: grp.items,
    });
  }

  // --- Parse Pemasukan Non-Penjualan ---
  const incomes: FinanceIncomeRecord[] = [];
  let totalIncomeRows = 0;
  let iSeq = 0;

  for (const sheet of incomeSheets) {
    totalIncomeRows += sheet.rows.length;
    sheet.rows.forEach((row, idx) => {
      const v = row.values;
      const rawDate = getField(v, ['Tanggal', 'Tanggal Pemasukan', 'Date']);
      const rawRef = getField(v, ['No. Referensi', 'No Referensi', 'Referensi', 'Reference', 'No. Bukti']);
      const rawCategory = getField(v, ['Kategori Pemasukan', 'Kategori', 'Category']);
      const rawSource = getField(v, ['Sumber Pemasukan', 'Sumber', 'Keterangan', 'Source', 'Deskripsi']);
      const rawAmount = getField(v, ['Nominal', 'Nominal (Rp)', 'Jumlah', 'Total', 'Amount']);
      const rawPayment = getField(v, ['Metode Pembayaran', 'Pembayaran', 'Payment']);
      const rawNotes = getField(v, ['Catatan', 'Notes']);

      if (!rawDate && !rawSource && !rawAmount) return;

      const refNo =
        rawRef ||
        `INC-MIG-${new Date().toISOString().slice(2, 10).replaceAll('-', '')}-${String(idx + 1).padStart(3, '0')}`;
      const refKey = refNo.trim().toUpperCase();

      if (existingIncSet.has(refKey)) {
        dupIncomes.add(refNo.trim());
        return;
      }

      const parsedDate = parseFlexibleDateToIso(rawDate);
      if (!parsedDate) {
        issues.push({
          sheetName: sheet.name,
          rowNumber: row.rowNumber,
          message: `Tanggal pemasukan "${rawDate || '(kosong)'}" tidak valid. Gunakan format YYYY-MM-DD atau DD/MM/YYYY.`,
        });
        return;
      }

      const amount = Math.round(parseFlexibleNumber(rawAmount));
      if (amount <= 0) {
        issues.push({
          sheetName: sheet.name,
          rowNumber: row.rowNumber,
          message: `Nominal pemasukan "${rawSource || refNo}" harus lebih dari Rp 0.`,
        });
        return;
      }

      if (!rawSource) {
        issues.push({
          sheetName: sheet.name,
          rowNumber: row.rowNumber,
          message: 'Kolom "Sumber Pemasukan" wajib diisi.',
        });
        return;
      }

      iSeq += 1;
      existingIncSet.add(refKey);
      incomes.push({
        id: `imp-inc-${Date.now()}-${iSeq}-${Math.random().toString(36).slice(2, 6)}`,
        category: parseIncomeCategory(rawCategory),
        source_name: rawSource,
        reference_number: refNo.trim(),
        amount,
        payment_method: parseExpensePaymentMethod(rawPayment),
        notes: rawNotes || 'Migrasi Excel',
        recorded_by_name: options.defaultRecordedByName,
        income_date: parsedDate,
      });
    });
  }

  purchases.sort((a, b) => new Date(b.purchase_date).getTime() - new Date(a.purchase_date).getTime());
  incomes.sort((a, b) => new Date(b.income_date).getTime() - new Date(a.income_date).getTime());

  const newInventoryItems = Array.from(plannedNewInventoryByLowerName.values());

  return {
    purchases,
    incomes,
    newInventoryItems,
    totalExpenseRows,
    totalIncomeRows,
    duplicateInvoiceNumbers: Array.from(dupInvoices),
    duplicateIncomeRefs: Array.from(dupIncomes),
    issues,
    totalExpenseAmount: purchases.reduce((sum, p) => sum + p.total_cost, 0),
    totalIncomeAmount: incomes.reduce((sum, inc) => sum + inc.amount, 0),
    matchedInventoryItemsCount,
    inventorySyncItemCount: touchedUniqueInventoryIds.size,
  };
}
