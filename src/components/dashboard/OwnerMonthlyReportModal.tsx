import { useMemo, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  Printer,
  TrendingUp,
  X,
} from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import {
  buildMonthlyOwnerReportData,
  downloadCsvFile,
  downloadExcelWorkbook,
  getCsvFileName,
} from '../../utils/excelExport';
import { formatPercent, formatRupiah } from '../../utils/format';
import { ModalPortal } from '../common/ModalPortal';

interface OwnerMonthlyReportModalProps {
  onClose: () => void;
}

export function OwnerMonthlyReportModal({ onClose }: OwnerMonthlyReportModalProps) {
  const {
    orders,
    purchases,
    inventory,
    menus,
    opnameLogs,
    employeeAllowances,
    settings,
  } = useStore();

  const [monthKey, setMonthKey] = useState(() => {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    return `${y}-${m}`;
  });
  const [downloadedNotice, setDownloadedNotice] = useState<string | null>(null);

  const report = useMemo(
    () =>
      buildMonthlyOwnerReportData({
        yearMonth: monthKey,
        orders,
        purchases,
        inventory,
        menus,
        opnameLogs,
        employeeAllowances,
        shopName: settings.shopName,
      }),
    [monthKey, orders, purchases, inventory, menus, opnameLogs, employeeAllowances, settings.shopName]
  );

  const { metrics, payload } = report;
  const outOfStockSkus = useMemo(
    () =>
      inventory.filter((i) => i.category_type !== 'asset' && i.current_stock <= 0).length,
    [inventory]
  );

  const handleDownloadExcel = () => {
    downloadExcelWorkbook(payload);
    setDownloadedNotice(`Laporan bulanan Excel (${payload.fileName}) berhasil diunduh.`);
  };

  const handleDownloadCsv = () => {
    downloadCsvFile(payload);
    setDownloadedNotice(
      `Laporan bulanan CSV (${getCsvFileName(payload.fileName)}) berhasil diunduh.`
    );
  };

  const handlePrint = () => {
    window.print();
  };

  return (
    <ModalPortal>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="owner-monthly-report-title"
        data-testid="owner-monthly-report-modal"
        className="fixed inset-0 z-[60] flex items-center justify-center bg-black/45 p-3 backdrop-blur-xs sm:p-4"
      >
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[#E5E7EB] bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[#E5E7EB] px-6 py-4">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#E6F5EE] text-[#109A58]">
              <FileSpreadsheet className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2
                id="owner-monthly-report-title"
                className="truncate text-base font-semibold text-[#1A2E26]"
              >
                Laporan Bulanan Lengkap (Khusus Owner)
              </h2>
              <p className="text-xs text-[#6B7280]">
                Ringkasan keuangan penjualan, pembelian &amp; diskon marketplace, jatah karyawan,
                dan stok coffee shop.
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <label
              htmlFor="monthly-report-picker"
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5E7EB] bg-[#F4F6F5] px-3 py-1.5 text-xs font-medium text-[#1A2E26]"
            >
              <Calendar className="h-3.5 w-3.5 text-[#109A58]" />
              <input
                id="monthly-report-picker"
                type="month"
                value={monthKey}
                onChange={(e) => {
                  if (e.target.value) {
                    setMonthKey(e.target.value);
                    setDownloadedNotice(null);
                  }
                }}
                className="bg-transparent font-semibold text-[#1A2E26] focus:outline-none"
              />
            </label>
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup laporan bulanan"
              className="flex h-9 w-9 items-center justify-center rounded-xl text-[#6B7280] hover:bg-[#F4F6F5] hover:text-[#1A2E26]"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Printable Body */}
        <div
          id="brewflow-print-area"
          className="flex-1 space-y-5 overflow-y-auto p-6"
        >
          {/* Period Title */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#F4F6F5] px-4 py-3">
            <div>
              <p className="text-xs font-semibold text-[#1A2E26]">{settings.shopName}</p>
              <p className="text-[11px] text-[#6B7280]">
                Periode Laporan: <strong className="text-[#1A2E26]">{metrics.monthLabel}</strong>
              </p>
            </div>
            <span className="rounded-full bg-[#E6F5EE] px-3 py-1 text-xs font-semibold text-[#109A58]">
              5 Sheet Excel Tersedia
            </span>
          </div>

          {/* Top 4 Financial KPIs */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-[#E5E7EB] p-4">
              <p className="text-[11px] font-medium text-[#6B7280]">Omzet Penjualan Netto</p>
              <p
                data-testid="monthly-report-revenue"
                className="mt-1 text-lg font-bold text-[#1A2E26] tabular-nums"
              >
                {formatRupiah(metrics.netSalesRevenue)}
              </p>
              <p className="mt-0.5 text-[11px] text-[#109A58] tabular-nums">
                {metrics.completedOrderCount} transaksi selesai
              </p>
            </div>

            <div className="rounded-xl border border-[#E5E7EB] p-4">
              <div className="flex items-center justify-between">
                <p className="text-[11px] font-medium text-[#6B7280]">Laba Kotor Penjualan</p>
                <TrendingUp className="h-3.5 w-3.5 text-[#109A58]" />
              </div>
              <p className="mt-1 text-lg font-bold text-[#109A58] tabular-nums">
                {formatRupiah(metrics.grossProfit)}
              </p>
              <p className="mt-0.5 text-[11px] text-[#6B7280] tabular-nums">
                Margin {formatPercent(metrics.grossMarginPercent)} · HPP{' '}
                {formatRupiah(metrics.soldHppCost)}
              </p>
            </div>

            <div className="rounded-xl border border-[#E5E7EB] p-4">
              <p className="text-[11px] font-medium text-[#6B7280]">Total Pembelian &amp; Belanja</p>
              <p className="mt-1 text-lg font-bold text-[#1A2E26] tabular-nums">
                {formatRupiah(metrics.totalPurchaseNet)}
              </p>
              <p className="mt-0.5 text-[11px] text-[#109A58] tabular-nums">
                Hemat diskon: {formatRupiah(metrics.totalMarketplaceDiscounts)}
              </p>
            </div>

            <div className="rounded-xl border border-[#109A58]/30 bg-[#E6F5EE]/50 p-4">
              <p className="text-[11px] font-medium text-[#065F46]">Estimasi Arus Kas Bersih</p>
              <p
                className={`mt-1 text-lg font-bold tabular-nums ${
                  metrics.estimatedNetCashFlow < 0 ? 'text-[#EF4444]' : 'text-[#109A58]'
                }`}
              >
                {formatRupiah(metrics.estimatedNetCashFlow)}
              </p>
              <p className="mt-0.5 text-[11px] text-[#065F46]">
                Penjualan − Pembelian − Jatah HPP
              </p>
            </div>
          </div>

          {/* 3-Column Detailed Breakdown */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            {/* Financial Sales Breakdown */}
            <div className="rounded-xl border border-[#E5E7EB] p-4 space-y-2.5">
              <h3 className="text-xs font-bold uppercase tracking-wide text-[#1A2E26]">
                1. Rincian Penjualan
              </h3>
              <dl className="space-y-1.5 text-xs">
                <div className="flex justify-between">
                  <dt className="text-[#6B7280]">Subtotal Bruto</dt>
                  <dd className="font-semibold tabular-nums">{formatRupiah(metrics.grossSales)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-[#6B7280]">Diskon Member &amp; Voucher</dt>
                  <dd className="font-semibold text-[#EF4444] tabular-nums">
                    -{formatRupiah(metrics.memberDiscounts + metrics.voucherDiscounts)}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-[#6B7280]">Pajak Terkumpul</dt>
                  <dd className="font-semibold tabular-nums">
                    {formatRupiah(metrics.taxCollected)}
                  </dd>
                </div>
                <div className="my-1.5 border-t border-[#E5E7EB]" />
                <div className="flex justify-between">
                  <dt className="text-[#6B7280]">Tunai (Cash)</dt>
                  <dd className="font-medium tabular-nums">{formatRupiah(metrics.cashRevenue)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-[#6B7280]">QRIS</dt>
                  <dd className="font-medium tabular-nums">{formatRupiah(metrics.qrisRevenue)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-[#6B7280]">Kartu Debit</dt>
                  <dd className="font-medium tabular-nums">{formatRupiah(metrics.debitRevenue)}</dd>
                </div>
              </dl>
            </div>

            {/* Purchasing & Employee Allowance Breakdown */}
            <div className="rounded-xl border border-[#E5E7EB] p-4 space-y-2.5">
              <h3 className="text-xs font-bold uppercase tracking-wide text-[#1A2E26]">
                2. Belanja &amp; Jatah Karyawan
              </h3>
              <dl className="space-y-1.5 text-xs">
                <div className="flex justify-between">
                  <dt className="text-[#6B7280]">Transaksi Pembelian</dt>
                  <dd className="font-semibold tabular-nums">{metrics.purchaseCount} invoice</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-[#6B7280]">Total Belanja Netto</dt>
                  <dd className="font-semibold tabular-nums">
                    {formatRupiah(metrics.totalPurchaseNet)}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-[#6B7280]">Diskon &amp; Voucher Marketplace</dt>
                  <dd className="font-semibold text-[#109A58] tabular-nums">
                    -{formatRupiah(metrics.totalMarketplaceDiscounts)}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-[#6B7280]">Ongkir &amp; Biaya Layanan</dt>
                  <dd className="font-medium tabular-nums">
                    {formatRupiah(metrics.totalShippingAndFees)}
                  </dd>
                </div>
                <div className="my-1.5 border-t border-[#E5E7EB]" />
                <div className="flex justify-between">
                  <dt className="text-[#6B7280]">Jatah Makan/Minum Karyawan</dt>
                  <dd className="font-semibold tabular-nums">
                    {metrics.employeeAllowanceCount} klaim
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-[#6B7280]">Beban HPP Jatah Karyawan</dt>
                  <dd className="font-semibold text-[#D97706] tabular-nums">
                    {formatRupiah(metrics.employeeAllowanceHppCost)}
                  </dd>
                </div>
              </dl>
            </div>

            {/* Stock & Opname Status */}
            <div className="rounded-xl border border-[#E5E7EB] p-4 space-y-2.5">
              <h3 className="text-xs font-bold uppercase tracking-wide text-[#1A2E26]">
                3. Kondisi Stok &amp; Opname
              </h3>
              <dl className="space-y-1.5 text-xs">
                <div className="flex justify-between">
                  <dt className="text-[#6B7280]">Total SKU Inventori</dt>
                  <dd className="font-semibold tabular-nums">
                    {metrics.totalInventoryItems} item
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-[#6B7280]">Valuasi Stok Saat Ini</dt>
                  <dd className="font-semibold text-[#109A58] tabular-nums">
                    {formatRupiah(metrics.totalStockValuation)}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-[#6B7280]">Item Stok Menipis</dt>
                  <dd className="font-semibold text-[#D97706] tabular-nums">
                    {metrics.lowStockCount} SKU
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-[#6B7280]">Item Stok Habis</dt>
                  <dd className="font-semibold text-[#EF4444] tabular-nums">
                    {outOfStockSkus} SKU
                  </dd>
                </div>
                <div className="my-1.5 border-t border-[#E5E7EB]" />
                <div className="flex justify-between">
                  <dt className="text-[#6B7280]">Sesi Stock Opname Bulan Ini</dt>
                  <dd className="font-semibold tabular-nums">{metrics.opnameSessionCount} sesi</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-[#6B7280]">Total Item Selisih Opname</dt>
                  <dd className="font-semibold tabular-nums">
                    {metrics.opnameDiscrepancyCount} item
                  </dd>
                </div>
              </dl>
            </div>
          </div>

          {/* Included Workbook Sheets Info */}
          <div className="rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] px-4 py-3 text-xs text-[#6B7280]">
            <p className="font-semibold text-[#1A2E26]">
              Isi File Laporan Bulanan ({payload.sheets.length} Sheet):
            </p>
            <p className="mt-1">
              {payload.sheets.map((s) => s.name).join(' · ')}
            </p>
          </div>

          {downloadedNotice && (
            <div
              role="status"
              className="flex items-center gap-2 rounded-xl border border-[#109A58]/30 bg-[#E6F5EE] px-4 py-2.5 text-xs font-semibold text-[#109A58]"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{downloadedNotice}</span>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E5E7EB] bg-[#F9FAFB] px-6 py-3.5">
          <button
            type="button"
            onClick={handlePrint}
            className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-[#E5E7EB] bg-white px-4 text-xs font-semibold text-[#1A2E26] hover:bg-[#F4F6F5]"
          >
            <Printer className="h-4 w-4 text-[#6B7280]" />
            <span>Cetak Ringkasan</span>
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadCsv}
              data-testid="monthly-report-download-csv"
              className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-[#109A58] bg-white px-4 text-xs font-semibold text-[#109A58] hover:bg-[#E6F5EE]"
            >
              <FileText className="h-4 w-4" />
              <span>Unduh CSV (.csv)</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadExcel}
              data-testid="monthly-report-download-excel"
              className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#109A58] px-5 text-xs font-semibold text-white hover:bg-[#0D8A4E]"
            >
              <Download className="h-4 w-4" />
              <span>Unduh Excel Lengkap (.xlsx)</span>
            </button>
          </div>
        </div>
      </div>
      </div>
    </ModalPortal>
  );
}
