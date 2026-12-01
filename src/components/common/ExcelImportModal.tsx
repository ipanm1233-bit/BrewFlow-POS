import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Info,
  Loader2,
  Upload,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useStore } from '../../context/StoreContext';
import { downloadExcelWorkbook } from '../../utils/excelExport';
import {
  buildFinanceImportTemplatePayload,
  buildOrdersImportTemplatePayload,
  parseFinanceWorkbook,
  parseOrdersWorkbook,
  type FinanceImportParseResult,
  type OrdersImportParseResult,
} from '../../utils/excelImport';
import { getExpenseCategoryLabel } from '../../utils/expenseCategories';
import {
  calculateFundingSourceSummary,
  getFundingSourceLabel,
  getPaymentStatusLabel,
  resolvePurchasePaymentSource,
  resolvePurchasePaymentStatus,
} from '../../utils/expenseTempo';
import { getFinanceIncomeCategoryLabel } from '../../utils/financeAnalytics';
import { formatDateTime, formatRupiah } from '../../utils/format';
import { parseSpreadsheetFile } from '../../utils/ooxmlReader';
import type { ExpenseFundingSource } from '../../types';
import { ModalPortal } from './ModalPortal';

const PREVIEW_FUNDING_BADGE_STYLES: Record<ExpenseFundingSource, string> = {
  kas_cafe: 'border-[#E5E7EB] bg-[#F4F6F5] text-[#1A2E26]',
  dana_talang: 'border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]',
  owner_lain: 'border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]',
  keuntungan_cafe: 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]',
};

export interface ExcelImportModalProps {
  mode: 'orders' | 'finance';
  buttonLabel?: string;
  testId?: string;
  onImported?: (summaryMessage: string) => void;
}

export function ExcelImportModal({
  mode,
  buttonLabel = 'Import Excel',
  testId,
  onImported,
}: ExcelImportModalProps) {
  const { user, authMode } = useAuth();
  const {
    orders,
    menus,
    inventory,
    purchases,
    financeIncomes,
    settings,
    importOrdersBulk,
    importFinanceBulk,
  } = useStore();

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [open, setOpen] = useState(false);
  const [templateDownloadedName, setTemplateDownloadedName] = useState<string | null>(null);
  const [selectedFileName, setSelectedFileName] = useState<string | null>(null);
  const [selectedFileSizeKb, setSelectedFileSizeKb] = useState<number>(0);
  const [isParsing, setIsParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [ordersPreview, setOrdersPreview] = useState<OrdersImportParseResult | null>(null);
  const [financePreview, setFinancePreview] = useState<FinanceImportParseResult | null>(null);
  const [updateInventoryStock, setUpdateInventoryStock] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [importSuccess, setImportSuccess] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);

  const liveSupabaseEnabled = authMode === 'supabase';
  const resolvedTestId = testId ?? (mode === 'orders' ? 'import-orders-excel' : 'import-finance-excel');

  const resetModalState = () => {
    setTemplateDownloadedName(null);
    setSelectedFileName(null);
    setSelectedFileSizeKb(0);
    setIsParsing(false);
    setParseError(null);
    setOrdersPreview(null);
    setFinancePreview(null);
    setUpdateInventoryStock(false);
    setIsImporting(false);
    setImportSuccess(null);
    setIsDragOver(false);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleOpen = () => {
    resetModalState();
    setOpen(true);
  };

  const handleClose = () => {
    if (isImporting) return;
    setOpen(false);
  };

  const handleDownloadTemplate = () => {
    const payload =
      mode === 'orders'
        ? buildOrdersImportTemplatePayload(settings.shopName)
        : buildFinanceImportTemplatePayload(settings.shopName);
    downloadExcelWorkbook(payload);
    setTemplateDownloadedName(payload.fileName);
  };

  const processSelectedFile = async (file: File) => {
    setSelectedFileName(file.name);
    setSelectedFileSizeKb(Math.max(1, Math.round(file.size / 1024)));
    setParseError(null);
    setImportSuccess(null);
    setOrdersPreview(null);
    setFinancePreview(null);
    setUpdateInventoryStock(false);
    setIsParsing(true);

    try {
      const workbook = await parseSpreadsheetFile(file);
      if (mode === 'orders') {
        const result = parseOrdersWorkbook(workbook, {
          existingOrderNumbers: orders.map((o) => o.order_number),
          menus,
          inventory,
          defaultCashierId: user?.id ?? 'imported-migration',
          defaultCashierName: user?.full_name ?? 'Admin Migrasi',
        });
        setOrdersPreview(result);
      } else {
        const result = parseFinanceWorkbook(workbook, {
          existingInvoiceNumbers: purchases.map((p) => p.invoice_number),
          existingIncomeRefs: financeIncomes.map((inc) => inc.reference_number),
          inventory,
          defaultRecordedByName: user?.full_name ?? 'Admin Migrasi',
        });
        setFinancePreview(result);
        setUpdateInventoryStock(
          result.inventorySyncItemCount > 0 ||
            result.newInventoryItems.length > 0 ||
            result.matchedInventoryItemsCount > 0
        );
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Gagal membaca file Excel/CSV. Pastikan file tidak rusak dan sesuai template.';
      setParseError(msg);
    } finally {
      setIsParsing(false);
    }
  };

  const handleFileInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await processSelectedFile(file);
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    await processSelectedFile(file);
  };

  const handleConfirmImport = async () => {
    setIsImporting(true);
    setParseError(null);
    try {
      if (mode === 'orders' && ordersPreview && ordersPreview.orders.length > 0) {
        const res = await importOrdersBulk(ordersPreview.orders, {
          enableSupabaseSync: liveSupabaseEnabled,
        });
        const dupCount = ordersPreview.duplicateOrderNumbers.length + res.skippedDuplicates;
        const dupPart = dupCount > 0 ? ` (${dupCount} duplikat dilewati)` : '';
        const msg = `Berhasil mengimport ${res.importedCount} pesanan dari Excel${dupPart}.`;
        setImportSuccess(msg);
        onImported?.(msg);
      } else if (
        mode === 'finance' &&
        financePreview &&
        (financePreview.purchases.length > 0 || financePreview.incomes.length > 0)
      ) {
        const res = await importFinanceBulk({
          purchases: financePreview.purchases,
          incomes: financePreview.incomes,
          newInventoryItems: financePreview.newInventoryItems,
          purchasedById: user?.id ?? 'imported-migration',
          updateInventoryStock,
          enableSupabaseSync: liveSupabaseEnabled,
        });
        const parts: string[] = [];
        if (res.importedPurchasesCount > 0) {
          parts.push(`${res.importedPurchasesCount} pengeluaran/pembelian`);
        }
        if (res.importedIncomesCount > 0) {
          parts.push(`${res.importedIncomesCount} pemasukan non-penjualan`);
        }
        const totalDup =
          financePreview.duplicateInvoiceNumbers.length +
          financePreview.duplicateIncomeRefs.length +
          res.skippedDuplicateInvoices +
          res.skippedDuplicateIncomes;
        const dupPart = totalDup > 0 ? ` (${totalDup} duplikat dilewati)` : '';
        const invSyncParts: string[] = [];
        if (updateInventoryStock && res.createdInventoryCount > 0) {
          invSyncParts.push(`${res.createdInventoryCount} item baru ditambahkan`);
        }
        if (updateInventoryStock && res.updatedInventoryCount > 0) {
          invSyncParts.push(`${res.updatedInventoryCount} stok & HPP diperbarui`);
        }
        const stockPart =
          invSyncParts.length > 0
            ? ` · Sinkron Inventori, HPP Menu & Stock Opname: ${invSyncParts.join(', ')}.`
            : '';
        const syncWarn = res.supabaseError
          ? ` (Catatan sinkronisasi cloud: ${res.supabaseError})`
          : '';
        const msg = `Berhasil mengimport ${parts.join(' dan ')} dari Excel${dupPart}.${stockPart}${syncWarn}`;
        setImportSuccess(msg);
        onImported?.(msg);
      }
    } catch (err) {
      setParseError(
        err instanceof Error ? err.message : 'Terjadi kesalahan saat menyimpan data import.'
      );
    } finally {
      setIsImporting(false);
    }
  };

  const readyCount =
    mode === 'orders'
      ? (ordersPreview?.orders.length ?? 0)
      : (financePreview?.purchases.length ?? 0) + (financePreview?.incomes.length ?? 0);

  const issues = mode === 'orders' ? (ordersPreview?.issues ?? []) : (financePreview?.issues ?? []);

  const titleText =
    mode === 'orders' ? 'Import Data Pesanan dari Excel' : 'Import Data Keuangan dari Excel';
  const subtitleText =
    mode === 'orders'
      ? 'Migrasi riwayat transaksi penjualan dari sistem lama menggunakan file .xlsx atau .csv.'
      : 'Migrasi riwayat pengeluaran/pembelian dan pemasukan non-penjualan dalam satu file Excel.';

  return (
    <>
      <button
        type="button"
        onClick={handleOpen}
        data-testid={resolvedTestId}
        className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-[#109A58]/40 bg-[#E6F5EE]/70 px-3.5 text-xs font-semibold text-[#109A58] transition-colors hover:border-[#109A58] hover:bg-[#E6F5EE] whitespace-nowrap"
      >
        <Upload className="h-4 w-4 text-[#109A58]" />
        <span>{buttonLabel}</span>
      </button>

      {open && (
        <ModalPortal>
          <div
            className="fixed inset-0 z-[60] flex items-center justify-center bg-[#1A2E26]/45 p-4 backdrop-blur-[1px]"
            role="dialog"
            aria-modal="true"
            aria-label={titleText}
          >
          <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] shadow-xl">
            {/* Header */}
            <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[#E5E7EB] px-6 py-4">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#E6F5EE] text-[#109A58]">
                  <Upload className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-[#1A2E26]">{titleText}</h2>
                  <p className="mt-0.5 text-xs text-[#6B7280]">{subtitleText}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleClose}
                disabled={isImporting}
                aria-label="Tutup dialog import data"
                className="rounded-lg p-1.5 text-[#6B7280] transition-colors hover:bg-[#F4F6F5] hover:text-[#1A2E26] disabled:opacity-40"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Scrollable Body */}
            <div className="flex-1 space-y-5 overflow-y-auto p-6">
              {/* Step 1: Download Template */}
              <div className="rounded-xl border border-[#E5E7EB] bg-[#F4F6F5]/70 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-[#1A2E26]">
                      1. Unduh Template Excel Resmi (.xlsx)
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-[#6B7280]">
                      {mode === 'orders'
                        ? 'Template berisi 2 sheet: "Data_Pesanan" (lengkap dengan contoh pesanan multi-item) dan "Panduan_Pengisian" yang menjelaskan format setiap kolom.'
                        : 'Template berisi 3 sheet: "Pengeluaran_Pembelian" (sudah mencakup Status Pembayaran, Sumber Pembayaran, Dibayarkan Oleh, Tempo/Jatuh Tempo, & diskon marketplace), "Pemasukan_Non_Penjualan", dan "Panduan_Pengisian".'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleDownloadTemplate}
                    data-testid="download-import-template-btn"
                    className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border border-[#109A58] bg-[#FFFFFF] px-3.5 text-xs font-semibold text-[#109A58] transition-colors hover:bg-[#E6F5EE] whitespace-nowrap"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Download Template (.xlsx)</span>
                  </button>
                </div>
                {templateDownloadedName && (
                  <div
                    role="status"
                    data-testid="template-downloaded-banner"
                    className="mt-3 flex items-center gap-2 rounded-lg border border-[#109A58]/30 bg-[#E6F5EE] px-3 py-2 text-[11px] font-medium text-[#109A58]"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">
                      Template <strong className="font-mono">{templateDownloadedName}</strong> siap
                      diisi di Microsoft Excel / Google Sheets.
                    </span>
                  </div>
                )}
              </div>

              {/* Step 2: Upload File */}
              <div>
                <p className="mb-2 text-xs font-semibold text-[#1A2E26]">
                  2. Pilih File Excel (.xlsx) atau CSV (.csv)
                </p>

                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragOver(true);
                  }}
                  onDragLeave={() => setIsDragOver(false)}
                  onDrop={handleDrop}
                  className={`rounded-xl border-2 border-dashed p-5 text-center transition-colors ${
                    isDragOver
                      ? 'border-[#109A58] bg-[#E6F5EE]/60'
                      : 'border-[#E5E7EB] bg-[#FFFFFF] hover:border-[#109A58]/60'
                  }`}
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".xlsx,.csv,.tsv"
                    onChange={handleFileInputChange}
                    data-testid="excel-import-file-input"
                    className="sr-only"
                    id={`excel-import-input-${mode}`}
                  />

                  {isParsing ? (
                    <div className="flex flex-col items-center justify-center py-2">
                      <Loader2 className="h-6 w-6 animate-spin text-[#109A58]" />
                      <p className="mt-2 text-xs font-medium text-[#1A2E26]">
                        Membaca &amp; memvalidasi isi file...
                      </p>
                    </div>
                  ) : selectedFileName ? (
                    <div className="flex flex-wrap items-center justify-between gap-3 text-left">
                      <div className="flex min-w-0 items-center gap-3">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#E6F5EE] text-[#109A58]">
                          <FileSpreadsheet className="h-5 w-5" />
                        </div>
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold text-[#1A2E26]">
                            {selectedFileName}
                          </p>
                          <p className="text-[11px] text-[#6B7280] tabular-nums">
                            {selectedFileSizeKb} KB · Siap ditinjau di bawah
                          </p>
                        </div>
                      </div>
                      <label
                        htmlFor={`excel-import-input-${mode}`}
                        className="inline-flex h-8 cursor-pointer items-center rounded-lg border border-[#E5E7EB] bg-[#F4F6F5] px-3 text-xs font-semibold text-[#1A2E26] transition-colors hover:border-[#109A58] hover:text-[#109A58]"
                      >
                        Ganti File
                      </label>
                    </div>
                  ) : (
                    <label
                      htmlFor={`excel-import-input-${mode}`}
                      className="flex cursor-pointer flex-col items-center justify-center py-2"
                    >
                      <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#E6F5EE] text-[#109A58]">
                        <Upload className="h-5 w-5" />
                      </div>
                      <p className="mt-2.5 text-xs font-semibold text-[#1A2E26]">
                        Klik untuk memilih file atau tarik &amp; lepas di sini
                      </p>
                      <p className="mt-1 text-[11px] text-[#6B7280]">
                        Mendukung Microsoft Excel (.xlsx), Google Sheets export (.xlsx), dan CSV
                        (.csv) · Maks. 5 MB
                      </p>
                    </label>
                  )}
                </div>

                {parseError && (
                  <div
                    role="alert"
                    data-testid="excel-import-error"
                    className="mt-3 flex items-start gap-2 rounded-xl border border-[#EF4444]/30 bg-[#FEF2F2] px-3.5 py-2.5 text-xs font-medium text-[#B91C1C]"
                  >
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{parseError}</span>
                  </div>
                )}
              </div>

              {/* Step 3: Preview & Validation Results */}
              {mode === 'orders' && ordersPreview && (
                <div className="space-y-4" data-testid="excel-import-preview">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div className="rounded-xl border border-[#109A58]/30 bg-[#E6F5EE]/50 p-3.5">
                      <p className="text-[11px] font-medium text-[#6B7280]">Pesanan Siap Import</p>
                      <p className="mt-1 text-lg font-bold text-[#109A58] tabular-nums">
                        {ordersPreview.orders.length} order
                      </p>
                      <p className="mt-0.5 text-[11px] font-semibold text-[#1A2E26] tabular-nums">
                        Omzet: {formatRupiah(ordersPreview.totalRevenue)}
                      </p>
                    </div>
                    <div className="rounded-xl border border-[#E5E7EB] bg-[#F4F6F5]/70 p-3.5">
                      <p className="text-[11px] font-medium text-[#6B7280]">Duplikat Dilewati</p>
                      <p className="mt-1 text-lg font-bold text-[#1A2E26] tabular-nums">
                        {ordersPreview.duplicateOrderNumbers.length}
                      </p>
                      <p className="mt-0.5 text-[11px] text-[#6B7280]">
                        Berdasarkan No. Order yang sudah ada
                      </p>
                    </div>
                    <div className="rounded-xl border border-[#E5E7EB] bg-[#F4F6F5]/70 p-3.5">
                      <p className="text-[11px] font-medium text-[#6B7280]">Baris Perlu Dicek</p>
                      <p
                        className={`mt-1 text-lg font-bold tabular-nums ${
                          ordersPreview.issues.length > 0 ? 'text-[#D97706]' : 'text-[#1A2E26]'
                        }`}
                      >
                        {ordersPreview.issues.length}
                      </p>
                      <p className="mt-0.5 text-[11px] text-[#6B7280]">
                        Dari {ordersPreview.totalSourceRows} baris di "{ordersPreview.detectedSheetName}"
                      </p>
                    </div>
                  </div>

                  <div className="flex items-start gap-2 rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] px-3.5 py-2.5 text-[11px] text-[#6B7280]">
                    <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#109A58]" />
                    <span>
                      Import migrasi pesanan mempertahankan tanggal transaksi asli dan{' '}
                      <strong className="text-[#1A2E26]">
                        tidak memotong stok inventori saat ini
                      </strong>
                      .
                    </span>
                  </div>

                  {ordersPreview.orders.length > 0 && (
                    <div className="overflow-hidden rounded-xl border border-[#E5E7EB]">
                      <div className="border-b border-[#E5E7EB] bg-[#F4F6F5] px-3.5 py-2 text-[11px] font-semibold text-[#1A2E26]">
                        Pratinjau Pesanan ({Math.min(6, ordersPreview.orders.length)} dari{' '}
                        {ordersPreview.orders.length})
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead>
                            <tr className="border-b border-[#E5E7EB] bg-[#FFFFFF] text-[11px] text-[#6B7280]">
                              <th className="px-3 py-2 font-semibold">No. Order</th>
                              <th className="px-3 py-2 font-semibold">Waktu</th>
                              <th className="px-3 py-2 font-semibold">Pelanggan · Item</th>
                              <th className="px-3 py-2 text-right font-semibold">Total</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#E5E7EB]">
                            {ordersPreview.orders.slice(0, 6).map((ord) => (
                              <tr key={ord.id}>
                                <td className="px-3 py-2 font-mono text-[11px] font-semibold text-[#1A2E26]">
                                  {ord.order_number}
                                </td>
                                <td className="px-3 py-2 text-[11px] text-[#6B7280] tabular-nums">
                                  {formatDateTime(ord.created_at)}
                                </td>
                                <td className="px-3 py-2 text-[11px] text-[#1A2E26]">
                                  <span className="font-medium">
                                    {ord.customer_name || 'Walk-in Guest'}
                                  </span>
                                  <span className="text-[#6B7280]">
                                    {' '}
                                    · {ord.items.length} menu
                                  </span>
                                </td>
                                <td className="px-3 py-2 text-right text-[11px] font-bold text-[#1A2E26] tabular-nums">
                                  {formatRupiah(ord.total_amount)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {mode === 'finance' && financePreview && (
                <div className="space-y-4" data-testid="excel-import-preview">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div className="rounded-xl border border-[#109A58]/30 bg-[#E6F5EE]/50 p-3.5">
                      <p className="text-[11px] font-medium text-[#6B7280]">
                        Pengeluaran / Pembelian
                      </p>
                      <p className="mt-1 text-lg font-bold text-[#1A2E26] tabular-nums">
                        {financePreview.purchases.length} invoice
                      </p>
                      <p className="mt-0.5 text-[11px] font-semibold text-[#EF4444] tabular-nums">
                        {formatRupiah(financePreview.totalExpenseAmount)}
                      </p>
                    </div>
                    <div className="rounded-xl border border-[#109A58]/30 bg-[#E6F5EE]/50 p-3.5">
                      <p className="text-[11px] font-medium text-[#6B7280]">
                        Pemasukan Non-Penjualan
                      </p>
                      <p className="mt-1 text-lg font-bold text-[#109A58] tabular-nums">
                        {financePreview.incomes.length} catatan
                      </p>
                      <p className="mt-0.5 text-[11px] font-semibold text-[#109A58] tabular-nums">
                        {formatRupiah(financePreview.totalIncomeAmount)}
                      </p>
                    </div>
                    <div className="rounded-xl border border-[#E5E7EB] bg-[#F4F6F5]/70 p-3.5">
                      <p className="text-[11px] font-medium text-[#6B7280]">
                        Duplikat / Peringatan
                      </p>
                      <p className="mt-1 text-lg font-bold text-[#1A2E26] tabular-nums">
                        {financePreview.duplicateInvoiceNumbers.length +
                          financePreview.duplicateIncomeRefs.length}{' '}
                        / {financePreview.issues.length}
                      </p>
                      <p className="mt-0.5 text-[11px] text-[#6B7280]">
                        Duplikat dilewati otomatis
                      </p>
                    </div>
                  </div>

                  {(financePreview.inventorySyncItemCount > 0 ||
                    financePreview.newInventoryItems.length > 0 ||
                    financePreview.matchedInventoryItemsCount > 0) && (
                    <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-[#109A58]/30 bg-[#E6F5EE]/45 p-3.5">
                      <input
                        type="checkbox"
                        checked={updateInventoryStock}
                        onChange={(e) => setUpdateInventoryStock(e.target.checked)}
                        data-testid="finance-import-sync-stock-checkbox"
                        className="mt-0.5 h-4 w-4 rounded border-[#D1D5DB] text-[#109A58] focus:ring-[#109A58]"
                      />
                      <span className="min-w-0 flex-1 text-xs leading-relaxed text-[#1A2E26]">
                        <span className="font-semibold">
                          Sinkronkan ke Inventori, HPP Menu &amp; Stock Opname (
                          {financePreview.newInventoryItems.length > 0
                            ? `${financePreview.newInventoryItems.length} item baru`
                            : '0 item baru'}
                          {financePreview.matchedInventoryItemsCount > 0
                            ? `, ${financePreview.matchedInventoryItemsCount} baris stok lama`
                            : ''}
                          )
                        </span>
                        <span className="mt-0.5 block text-[11px] text-[#4B5563]">
                          Item kategori <strong>Bahan Baku</strong>, <strong>Kemasan &amp; Perlengkapan</strong>, dan{' '}
                          <strong>Aset</strong> otomatis masuk ke Inventori, daftar bahan HPP Menu,
                          serta daftar Stock Opname.
                        </span>
                        {financePreview.newInventoryItems.length > 0 && (
                          <span className="mt-1.5 block text-[11px] font-medium text-[#065F46]">
                            Item baru:{' '}
                            {financePreview.newInventoryItems
                              .slice(0, 6)
                              .map((item) => `${item.name} (${item.unit})`)
                              .join(', ')}
                            {financePreview.newInventoryItems.length > 6
                              ? ` +${financePreview.newInventoryItems.length - 6} lainnya`
                              : ''}
                          </span>
                        )}
                      </span>
                    </label>
                  )}

                  {financePreview.purchases.length > 0 && (() => {
                    const sourceSummary = calculateFundingSourceSummary(financePreview.purchases);
                    const activeSources = sourceSummary.ordered.filter((b) => b.count > 0);
                    return (
                      <>
                        <div
                          data-testid="finance-import-payment-summary"
                          className="rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] p-3 text-[11px]"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-[#1A2E26]">
                              Ringkasan Status &amp; Sumber Pembayaran
                            </span>
                            <div className="flex flex-wrap items-center gap-2 tabular-nums">
                              <span className="font-semibold text-[#109A58]">
                                Sudah Dibayar: {sourceSummary.totalPaidCount}
                              </span>
                              <span className="text-[#D1D5DB]">·</span>
                              <span
                                className={
                                  sourceSummary.totalUnpaidCount > 0
                                    ? 'font-semibold text-[#B45309]'
                                    : 'text-[#6B7280]'
                                }
                              >
                                Belum Dibayar: {sourceSummary.totalUnpaidCount}
                                {sourceSummary.totalUnpaidCount > 0
                                  ? ` (${formatRupiah(sourceSummary.totalUnpaidAmount)})`
                                  : ''}
                              </span>
                            </div>
                          </div>
                          {activeSources.length > 0 && (
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              {activeSources.map((bucket) => (
                                <span
                                  key={bucket.source}
                                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-semibold tabular-nums ${PREVIEW_FUNDING_BADGE_STYLES[bucket.source]}`}
                                >
                                  <span>{bucket.label}:</span>
                                  <span>
                                    {bucket.count} trx ({formatRupiah(bucket.total)})
                                  </span>
                                </span>
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="overflow-hidden rounded-xl border border-[#E5E7EB]">
                          <div className="border-b border-[#E5E7EB] bg-[#F4F6F5] px-3.5 py-2 text-[11px] font-semibold text-[#1A2E26]">
                            Pratinjau Pengeluaran &amp; Pembelian (
                            {Math.min(5, financePreview.purchases.length)} dari{' '}
                            {financePreview.purchases.length})
                          </div>
                          <div className="overflow-x-auto">
                            <table className="w-full text-left text-xs">
                              <thead>
                                <tr className="border-b border-[#E5E7EB] bg-[#FFFFFF] text-[11px] text-[#6B7280]">
                                  <th className="px-3 py-2 font-semibold">No. Invoice</th>
                                  <th className="px-3 py-2 font-semibold">Penerima · Kategori</th>
                                  <th className="px-3 py-2 font-semibold">Status, Sumber &amp; Pembayar</th>
                                  <th className="px-3 py-2 text-right font-semibold">Total Netto</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-[#E5E7EB]">
                                {financePreview.purchases.slice(0, 5).map((po) => {
                                  const status = resolvePurchasePaymentStatus(po);
                                  const source = resolvePurchasePaymentSource(po);
                                  const payer = po.paid_by_name?.trim();
                                  return (
                                    <tr key={po.id}>
                                      <td className="px-3 py-2 font-mono text-[11px] font-semibold text-[#1A2E26] whitespace-nowrap">
                                        {po.invoice_number}
                                      </td>
                                      <td className="px-3 py-2 text-[11px] text-[#1A2E26]">
                                        <div className="font-medium">{po.supplier_name}</div>
                                        <div className="text-[10px] text-[#6B7280]">
                                          {getExpenseCategoryLabel(po.expense_category)}
                                        </div>
                                      </td>
                                      <td className="px-3 py-2 text-[11px]">
                                        <div className="flex flex-wrap items-center gap-1">
                                          <span
                                            className={`font-semibold ${
                                              status === 'unpaid'
                                                ? 'text-[#B45309]'
                                                : 'text-[#109A58]'
                                            }`}
                                          >
                                            {getPaymentStatusLabel(status)}
                                          </span>
                                          <span
                                            className={`inline-flex rounded border px-1.5 py-0.5 text-[10px] font-semibold ${PREVIEW_FUNDING_BADGE_STYLES[source]}`}
                                          >
                                            {getFundingSourceLabel(source)}
                                          </span>
                                        </div>
                                        {payer && (
                                          <div className="mt-0.5 text-[10px] text-[#4B5563]">
                                            Oleh: <strong className="text-[#1A2E26]">{payer}</strong>
                                          </div>
                                        )}
                                      </td>
                                      <td className="px-3 py-2 text-right text-[11px] font-bold text-[#1A2E26] tabular-nums whitespace-nowrap">
                                        {formatRupiah(po.total_cost)}
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      </>
                    );
                  })()}

                  {financePreview.incomes.length > 0 && (
                    <div className="overflow-hidden rounded-xl border border-[#E5E7EB]">
                      <div className="border-b border-[#E5E7EB] bg-[#F4F6F5] px-3.5 py-2 text-[11px] font-semibold text-[#1A2E26]">
                        Pratinjau Pemasukan Non-Penjualan (
                        {Math.min(5, financePreview.incomes.length)} dari{' '}
                        {financePreview.incomes.length})
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead>
                            <tr className="border-b border-[#E5E7EB] bg-[#FFFFFF] text-[11px] text-[#6B7280]">
                              <th className="px-3 py-2 font-semibold">No. Referensi</th>
                              <th className="px-3 py-2 font-semibold">Sumber · Kategori</th>
                              <th className="px-3 py-2 text-right font-semibold">Nominal</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#E5E7EB]">
                            {financePreview.incomes.slice(0, 5).map((inc) => (
                              <tr key={inc.id}>
                                <td className="px-3 py-2 font-mono text-[11px] font-semibold text-[#1A2E26]">
                                  {inc.reference_number}
                                </td>
                                <td className="px-3 py-2 text-[11px] text-[#1A2E26]">
                                  <span className="font-medium">{inc.source_name}</span>
                                  <span className="text-[#6B7280]">
                                    {' '}
                                    · {getFinanceIncomeCategoryLabel(inc.category)}
                                  </span>
                                </td>
                                <td className="px-3 py-2 text-right text-[11px] font-bold text-[#109A58] tabular-nums">
                                  +{formatRupiah(inc.amount)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Validation Issues */}
              {issues.length > 0 && (
                <div
                  data-testid="excel-import-issues"
                  className="rounded-xl border border-[#F59E0B]/40 bg-[#FFFBEB] p-3.5 text-xs"
                >
                  <p className="flex items-center gap-1.5 font-semibold text-[#B45309]">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    <span>
                      {issues.length} baris dilewati karena perlu perbaikan format
                    </span>
                  </p>
                  <ul className="mt-2 space-y-1 text-[11px] text-[#92400E]">
                    {issues.slice(0, 8).map((iss, i) => (
                      <li key={`${iss.sheetName}-${iss.rowNumber}-${i}`}>
                        <span className="font-mono font-semibold">
                          [{iss.sheetName} · Baris {iss.rowNumber}]
                        </span>{' '}
                        {iss.message}
                      </li>
                    ))}
                    {issues.length > 8 && (
                      <li className="font-medium">
                        ...dan {issues.length - 8} catatan peringatan lainnya.
                      </li>
                    )}
                  </ul>
                </div>
              )}

              {/* Success Confirmation */}
              {importSuccess && (
                <div
                  role="status"
                  data-testid="excel-import-success"
                  className="flex items-start gap-2.5 rounded-xl border border-[#109A58]/40 bg-[#E6F5EE] px-4 py-3 text-xs font-semibold text-[#109A58]"
                >
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{importSuccess}</span>
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-[#E5E7EB] bg-[#F9FAFB] px-6 py-3.5">
              <button
                type="button"
                onClick={handleClose}
                disabled={isImporting}
                className="h-10 rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] px-4 text-xs font-semibold text-[#6B7280] transition-colors hover:text-[#1A2E26] disabled:opacity-40"
              >
                {importSuccess ? 'Selesai & Tutup' : 'Batal'}
              </button>

              {!importSuccess && (
                <button
                  type="button"
                  disabled={readyCount === 0 || isImporting || isParsing}
                  onClick={handleConfirmImport}
                  data-testid="confirm-excel-import-btn"
                  className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#109A58] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#0D8A4E] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isImporting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Mengimport...</span>
                    </>
                  ) : (
                    <>
                      <Upload className="h-4 w-4" />
                      <span>
                        {mode === 'orders'
                          ? `Import ${readyCount} Pesanan`
                          : `Import ${readyCount} Data Keuangan`}
                      </span>
                    </>
                  )}
                </button>
              )}
            </div>
          </div>
        </div>
        </ModalPortal>
      )}
    </>
  );
}
