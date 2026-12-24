import { useEffect, useMemo, useState } from 'react';
import {
  Banknote,
  Calendar,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  Loader2,
  Mail,
  Printer,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useStore } from '../../context/StoreContext';
import {
  buildMonthlyOwnerReportData,
  downloadCsvFile,
  downloadExcelWorkbook,
  getCsvFileName,
  getMonthDateBounds,
} from '../../utils/excelExport';
import { formatPercent, formatRupiah } from '../../utils/format';
import { canSendOwnerReportEmail } from '../../utils/rbac';
import { fetchFinanceReportRange } from '../../services/financeReportService';
import type { FinanceReportRangeData } from '../../services/financeReportService';
import {
  buildOwnerReportEmailPayload,
  sendOwnerReportEmail,
} from '../../services/ownerReportEmailService';
import { ModalPortal } from '../common/ModalPortal';

interface OwnerMonthlyReportModalProps {
  onClose: () => void;
}

export function OwnerMonthlyReportModal({ onClose }: OwnerMonthlyReportModalProps) {
  const { user } = useAuth();
  const {
    orders,
    purchases,
    financeIncomes,
    pettyCashTransactions,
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
  const [emailSending, setEmailSending] = useState(false);
  const [emailNotice, setEmailNotice] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const [rangeData, setRangeData] = useState<FinanceReportRangeData | null>(null);
  const [rangeLoading, setRangeLoading] = useState(false);
  const [rangeError, setRangeError] = useState<string | null>(null);

  // Ambil data khusus periode terpilih supaya laporan tetap lengkap walau
  // hydration aplikasi dibatasi 1000 order / 500 pembelian.
  useEffect(() => {
    let cancelled = false;
    const { startDate, endDate } = getMonthDateBounds(monthKey);
    setRangeLoading(true);
    setRangeError(null);
    setRangeData(null);

    fetchFinanceReportRange({ startDate, endDate, inventory })
      .then((result) => {
        if (cancelled) return;
        if (result.data) {
          setRangeData(result.data);
        } else {
          setRangeData(null);
          setRangeError(result.error ?? 'Gagal memuat data periode.');
        }
      })
      .finally(() => {
        if (!cancelled) setRangeLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [monthKey, inventory]);

  // Fallback ke data lokal bila query periode kosong (mis. tabel finance_incomes
  // belum dibuat) atau gagal. buildMonthlyOwnerReportData tetap memfilter per bulan,
  // jadi data dari periode lain tidak ikut terhitung.
  const reportOrders = rangeData && rangeData.orders.length > 0 ? rangeData.orders : orders;
  const reportPurchases =
    rangeData && rangeData.purchases.length > 0 ? rangeData.purchases : purchases;
  const reportIncomes =
    rangeData && rangeData.financeIncomes.length > 0 ? rangeData.financeIncomes : financeIncomes;
  const reportPettyCashTransactions =
    rangeData && rangeData.pettyCashTransactions.length > 0
      ? rangeData.pettyCashTransactions
      : pettyCashTransactions;
  const reportEmployeeAllowances =
    rangeData && rangeData.employeeAllowances.length > 0
      ? rangeData.employeeAllowances
      : employeeAllowances;
  const reportOpnameLogs =
    rangeData && rangeData.opnameLogs.length > 0 ? rangeData.opnameLogs : opnameLogs;

  const report = useMemo(
    () =>
      buildMonthlyOwnerReportData({
        yearMonth: monthKey,
        orders: reportOrders,
        purchases: reportPurchases,
        financeIncomes: reportIncomes,
        pettyCashTransactions: reportPettyCashTransactions,
        inventory,
        menus,
        opnameLogs: reportOpnameLogs,
        employeeAllowances: reportEmployeeAllowances,
        shopName: settings.shopName,
      }),
    [
      monthKey,
      reportOrders,
      reportPurchases,
      reportIncomes,
      reportPettyCashTransactions,
      inventory,
      menus,
      reportOpnameLogs,
      reportEmployeeAllowances,
      settings.shopName,
    ]
  );

  const { metrics, payload } = report;
  const outOfStockSkus = useMemo(
    () => inventory.filter((i) => i.category_type !== 'asset' && i.current_stock <= 0).length,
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

  const canSendReportEmail = Boolean(user && canSendOwnerReportEmail(user.role));

  const handleSendReportEmail = async () => {
    if (emailSending || rangeLoading) return;
    setEmailSending(true);
    setEmailNotice(null);
    try {
      const result = await sendOwnerReportEmail(
        buildOwnerReportEmailPayload({
          metrics,
          shopName: settings.shopName,
          senderName: user?.full_name,
        })
      );
      if (result.sent) {
        const providerLabel =
          result.provider === 'gmail_smtp'
            ? 'Gmail SMTP'
            : result.provider === 'resend'
              ? 'Resend'
              : 'email';
        setEmailNotice({
          type: 'success',
          message: `Analisa ${metrics.monthLabel} berhasil dikirim ke Owner (${result.to || 'email terdaftar'}) via ${providerLabel}.`,
        });
      } else {
        setEmailNotice({
          type: 'error',
          message: result.error || 'Gagal mengirim analisa ke Owner.',
        });
      }
    } finally {
      setEmailSending(false);
    }
  };

  const isProfitable = metrics.operatingNetProfit >= 0;

  return (
    <ModalPortal>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="owner-monthly-report-title"
        data-testid="owner-monthly-report-modal"
        className="fixed inset-0 z-[60] flex items-center justify-center bg-black/45 p-2.5 backdrop-blur-xs sm:p-4 print:static print:block print:bg-transparent print:p-0 print:backdrop-blur-none"
      >
        <div className="flex max-h-[94vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-[#E5E7EB] bg-white shadow-2xl print:block print:max-h-none print:overflow-visible print:rounded-none print:border-0 print:shadow-none">
          {/* Header */}
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E5E7EB] px-4 py-4 sm:px-6">
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#E6F5EE] text-[#109A58]">
                <FileSpreadsheet className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <h2
                  id="owner-monthly-report-title"
                  className="truncate text-base font-semibold text-[#1A2E26]"
                >
                  Laporan Bulanan Store
                </h2>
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
                      setEmailNotice(null);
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
            className="flex-1 space-y-5 overflow-y-auto p-4 sm:p-6 print:overflow-visible print:p-0"
          >
            {/* Period Banner */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#F4F6F5] px-4 py-3">
              <div>
                <p className="text-xs font-semibold text-[#1A2E26]">{settings.shopName}</p>
                <p className="text-[11px] text-[#6B7280]">
                  Periode Laporan: <strong className="text-[#1A2E26]">{metrics.monthLabel}</strong>
                </p>
              </div>
              <span className="rounded-lg bg-[#E6F5EE] px-3 py-1 text-xs font-semibold text-[#109A58]">
                {payload.sheets.length} Sheet Excel Lengkap
              </span>
            </div>

            {(rangeLoading || rangeError) && (
              <div
                className={`rounded-xl border px-4 py-2.5 text-[11px] font-medium ${
                  rangeError
                    ? 'border-[#F59E0B]/40 bg-[#FFFBEB] text-[#92400E]'
                    : 'border-[#E5E7EB] bg-[#F9FAFB] text-[#6B7280]'
                }`}
              >
                {rangeError
                  ? `Data periode lengkap belum bisa dimuat (${rangeError}). Angka di bawah memakai data yang tersimpan di perangkat dan bisa kurang lengkap untuk periode lama.`
                  : 'Memuat seluruh transaksi periode ini dari database…'}
              </div>
            )}

            {/* Top 4 Executive Financial KPIs */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl border border-[#E5E7EB] p-4">
                <p className="text-[11px] font-medium text-[#6B7280]">
                  Pendapatan Operasional Store
                </p>
                <p
                  data-testid="monthly-report-revenue"
                  className="mt-1 text-lg font-bold text-[#1A2E26] tabular-nums"
                >
                  {formatRupiah(metrics.totalOperatingRevenue)}
                </p>
                <p className="mt-0.5 text-[11px] text-[#109A58] tabular-nums">
                  {metrics.completedOrderCount} order POS · Omzet{' '}
                  {formatRupiah(metrics.netSalesRevenue)}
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
                  Margin Kotor {formatPercent(metrics.grossMarginPercent)} · HPP{' '}
                  {formatRupiah(metrics.soldHppCost)}
                </p>
              </div>

              <div className="rounded-xl border border-[#E5E7EB] p-4">
                <div className="flex items-center justify-between">
                  <p className="text-[11px] font-medium text-[#6B7280]">
                    Beban Operasional &amp; Petty Cash
                  </p>
                  <Banknote className="h-3.5 w-3.5 text-[#D97706]" />
                </div>
                <p
                  data-testid="monthly-report-opex-total"
                  className="mt-1 text-lg font-bold text-[#1A2E26] tabular-nums"
                >
                  {formatRupiah(metrics.totalOperatingExpensesAll)}
                </p>
                <p className="mt-0.5 text-[11px] text-[#D97706] tabular-nums">
                  Petty Cash: {formatRupiah(metrics.pettyCashExpenseTotal)} (
                  {metrics.pettyCashExpenseCount}x)
                </p>
              </div>

              <div
                className={`rounded-xl border p-4 ${
                  isProfitable
                    ? 'border-[#109A58]/35 bg-[#E6F5EE]/60'
                    : 'border-[#EF4444]/35 bg-[#FEF2F2]'
                }`}
              >
                <div className="flex items-center justify-between">
                  <p
                    className={`text-[11px] font-semibold ${
                      isProfitable ? 'text-[#065F46]' : 'text-[#991B1B]'
                    }`}
                  >
                    Laba Bersih &amp; Margin Store
                  </p>
                  {isProfitable ? (
                    <TrendingUp className="h-4 w-4 text-[#109A58]" />
                  ) : (
                    <TrendingDown className="h-4 w-4 text-[#EF4444]" />
                  )}
                </div>
                <p
                  data-testid="monthly-report-net-profit"
                  className={`mt-1 text-lg font-bold tabular-nums ${
                    isProfitable ? 'text-[#109A58]' : 'text-[#DC2626]'
                  }`}
                >
                  {formatRupiah(metrics.operatingNetProfit)}
                </p>
                <p
                  data-testid="monthly-report-net-margin"
                  className={`mt-0.5 text-[11px] font-semibold tabular-nums ${
                    isProfitable ? 'text-[#065F46]' : 'text-[#991B1B]'
                  }`}
                >
                  Margin Bersih Store: {formatPercent(metrics.netProfitMarginPercent)}
                </p>
              </div>
            </div>

            {/* Section 1: Comprehensive Store P&L Waterfall */}
            <div className="rounded-xl border border-[#E5E7EB] bg-white p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E7EB] pb-2.5">
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wide text-[#1A2E26]">
                    1. Laporan Laba Rugi (P&amp;L) &amp; Margin Keuntungan Store
                  </h3>
                  <p className="text-[11px] text-[#6B7280]">
                    Perhitungan lengkap dari omzet penjualan hingga margin keuntungan bersih store
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold tabular-nums">
                  <span className="rounded-md bg-[#F4F6F5] px-2 py-0.5 text-[#1A2E26]">
                    Food Cost: {formatPercent(metrics.foodCostPercent)}
                  </span>
                  <span className="rounded-md bg-[#E6F5EE] px-2 py-0.5 text-[#0E7A45]">
                    Gross Margin: {formatPercent(metrics.grossMarginPercent)}
                  </span>
                  <span
                    className={`rounded-md px-2 py-0.5 ${
                      isProfitable
                        ? 'bg-[#109A58] text-white'
                        : 'bg-[#EF4444] text-white'
                    }`}
                  >
                    Net Margin: {formatPercent(metrics.netProfitMarginPercent)}
                  </span>
                </div>
              </div>

              <div className="mt-3 grid grid-cols-1 gap-4 lg:grid-cols-2">
                {/* Left P&L Column: Pendapatan & Laba Kotor */}
                <dl className="space-y-1.5 text-xs">
                  <div className="flex justify-between">
                    <dt className="text-[#6B7280]">Penjualan Kotor (Subtotal POS)</dt>
                    <dd className="font-semibold tabular-nums">
                      {formatRupiah(metrics.grossSales)}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-[#6B7280]">Potongan Diskon Member &amp; Voucher</dt>
                    <dd className="font-semibold text-[#EF4444] tabular-nums">
                      -{formatRupiah(metrics.memberDiscounts + metrics.voucherDiscounts)}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-[#6B7280]">Pajak Terkumpul (PB1 / Restoran)</dt>
                    <dd className="font-medium tabular-nums">
                      {formatRupiah(metrics.taxCollected)}
                    </dd>
                  </div>
                  <div className="flex justify-between font-semibold text-[#1A2E26]">
                    <dt>Pendapatan Penjualan Bersih (Ex-Pajak)</dt>
                    <dd className="tabular-nums">{formatRupiah(metrics.posSalesExTax)}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-[#6B7280]">
                      Pemasukan Non-Penjualan Operasional ({metrics.nonSalesIncomeCount} trx)
                    </dt>
                    <dd className="font-semibold text-[#109A58] tabular-nums">
                      +{formatRupiah(metrics.nonSalesOperatingIncome)}
                    </dd>
                  </div>
                  <div className="my-1.5 border-t border-[#E5E7EB]" />
                  <div className="flex justify-between font-bold text-[#1A2E26]">
                    <dt>Total Pendapatan Operasional Store</dt>
                    <dd className="tabular-nums">{formatRupiah(metrics.totalOperatingRevenue)}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-[#6B7280]">
                      Dikurangi: HPP Penjualan Terjual ({formatPercent(metrics.foodCostPercent)})
                    </dt>
                    <dd className="font-semibold text-[#EF4444] tabular-nums">
                      -{formatRupiah(metrics.soldHppCost)}
                    </dd>
                  </div>
                  <div className="flex justify-between rounded-lg bg-[#E6F5EE]/60 px-2.5 py-1.5 font-bold text-[#0E7A45]">
                    <dt>
                      Laba Kotor Penjualan (Gross Margin {formatPercent(metrics.grossMarginPercent)})
                    </dt>
                    <dd className="tabular-nums">{formatRupiah(metrics.grossProfit)}</dd>
                  </div>
                </dl>

                {/* Right P&L Column: Beban Operasional, Petty Cash & Laba Bersih */}
                <dl className="space-y-1.5 text-xs">
                  <div className="flex justify-between">
                    <dt className="text-[#6B7280]">
                      Pengeluaran Operasional Lainnya (Gaji, Sewa, Utilitas, dll.)
                    </dt>
                    <dd className="font-semibold text-[#EF4444] tabular-nums">
                      -{formatRupiah(metrics.operationalExpenseNet)}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-[#6B7280]">
                      Penggunaan Petty Cash Bulanan ({metrics.pettyCashExpenseCount} transaksi)
                    </dt>
                    <dd
                      data-testid="monthly-report-petty-cash-expense"
                      className="font-semibold text-[#D97706] tabular-nums"
                    >
                      -{formatRupiah(metrics.pettyCashExpenseTotal)}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-[#6B7280]">
                      Beban HPP Jatah Makan/Minum Karyawan ({metrics.employeeAllowanceCount} klaim)
                    </dt>
                    <dd className="font-semibold text-[#D97706] tabular-nums">
                      -{formatRupiah(metrics.employeeAllowanceHppCost)}
                    </dd>
                  </div>
                  <div className="my-1.5 border-t border-[#E5E7EB]" />
                  <div className="flex justify-between font-semibold text-[#1A2E26]">
                    <dt>Total Beban Operasional Keseluruhan</dt>
                    <dd className="text-[#EF4444] tabular-nums">
                      -{formatRupiah(metrics.totalOperatingExpensesAll)}
                    </dd>
                  </div>
                  <div
                    className={`flex justify-between rounded-lg px-2.5 py-2 text-xs font-bold ${
                      isProfitable
                        ? 'bg-[#109A58] text-white'
                        : 'bg-[#EF4444] text-white'
                    }`}
                  >
                    <dt>
                      LABA BERSIH STORE (Margin {formatPercent(metrics.netProfitMarginPercent)})
                    </dt>
                    <dd className="tabular-nums">{formatRupiah(metrics.operatingNetProfit)}</dd>
                  </div>
                  <div className="flex justify-between pt-1 text-[11px] text-[#6B7280]">
                    <dt>Arus Kas Bersih Bulanan (Kas Masuk − Kas Keluar yang Sudah Dibayar)</dt>
                    <dd
                      className={`font-bold tabular-nums ${
                        metrics.estimatedNetCashFlow < 0 ? 'text-[#EF4444]' : 'text-[#109A58]'
                      }`}
                    >
                      {formatRupiah(metrics.estimatedNetCashFlow)}
                    </dd>
                  </div>
                </dl>
              </div>
            </div>

            {/* Section 2: Petty Cash Bulanan & Rekap Mingguan */}
            <div
              data-testid="monthly-report-petty-cash-section"
              className="rounded-xl border border-[#F59E0B]/35 bg-[#FFFBEB]/40 p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Banknote className="h-4 w-4 text-[#D97706]" />
                  <h3 className="text-xs font-bold uppercase tracking-wide text-[#1A2E26]">
                    2. Penggunaan Petty Cash Bulanan &amp; Rekap Mingguan (Saldo Berjalan)
                  </h3>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold tabular-nums">
                  <span className="rounded-md bg-white px-2.5 py-1 text-[#1A2E26] border border-[#E5E7EB]">
                    Saldo Awal: {formatRupiah(metrics.pettyCashOpeningBalance)}
                  </span>
                  <span className="rounded-md bg-white px-2.5 py-1 text-[#109A58] border border-[#A7F3D0]">
                    Penambahan: {formatRupiah(metrics.pettyCashTopUp)} (Modal Shift{' '}
                    {formatRupiah(metrics.pettyCashShiftOpening)})
                  </span>
                  <span className="rounded-md bg-white px-2.5 py-1 text-[#D97706] border border-[#FDE68A]">
                    Terpakai: {formatRupiah(metrics.pettyCashExpenseTotal)} (
                    {formatPercent(metrics.pettyCashUsagePercent)})
                  </span>
                  <span className="rounded-md bg-white px-2.5 py-1 text-[#109A58] border border-[#A7F3D0]">
                    Sisa: {formatRupiah(metrics.pettyCashRemainingBalance)}
                  </span>
                </div>
              </div>

              {/* Weekly Petty Cash Breakdown Table inside Month */}
              <div className="overflow-x-auto rounded-lg border border-[#E5E7EB] bg-white">
                <table className="w-full min-w-[540px] text-left text-xs">
                  <thead className="border-b border-[#E5E7EB] bg-[#F9FAFB] text-[11px] font-semibold text-[#6B7280]">
                    <tr>
                      <th className="px-3 py-2">Minggu</th>
                      <th className="px-3 py-2">Periode</th>
                      <th className="px-3 py-2 text-right">Saldo Awal</th>
                      <th className="px-3 py-2 text-right">Penambahan (Top-Up + Modal Shift)</th>
                      <th className="px-3 py-2 text-right">Terpakai</th>
                      <th className="px-3 py-2 text-right">Sisa</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E7EB]">
                    {metrics.pettyCashWeeklyBreakdown.map((wk) => (
                      <tr key={wk.weekNumber} className="hover:bg-[#F9FAFB]">
                        <td className="px-3 py-2 font-semibold text-[#1A2E26]">
                          Minggu {wk.weekNumber}
                        </td>
                        <td className="px-3 py-2 text-[#6B7280]">{wk.periodLabel}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-[#1A2E26]">
                          {formatRupiah(wk.openingBalance)}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-[#109A58]">
                          +{formatRupiah(wk.totalTopUp)}
                          {wk.shiftOpeningTotal > 0 && (
                            <span className="block text-[10px] font-normal text-[#6B7280]">
                              Modal shift {formatRupiah(wk.shiftOpeningTotal)}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right font-semibold tabular-nums text-[#D97706]">
                          {formatRupiah(wk.totalExpense)}{' '}
                          <span className="text-[10px] font-normal text-[#6B7280]">
                            ({wk.expenseCount}x)
                          </span>
                        </td>
                        <td
                          className={`px-3 py-2 text-right font-semibold tabular-nums ${
                            wk.remainingBalance < 0 ? 'text-[#EF4444]' : 'text-[#109A58]'
                          }`}
                        >
                          {formatRupiah(wk.remainingBalance)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {metrics.pettyCashCategoryBreakdown.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  <span className="font-semibold text-[#6B7280]">Top Kategori Petty Cash:</span>
                  {metrics.pettyCashCategoryBreakdown.map((cat) => (
                    <span
                      key={cat.categoryId}
                      className="rounded-md border border-[#E5E7EB] bg-white px-2 py-0.5 font-medium text-[#1A2E26] tabular-nums"
                    >
                      {cat.shortLabel}: {formatRupiah(cat.total)} ({formatPercent(cat.sharePercent)})
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* Section 3: 3-Column Detailed Breakdown (Operasional, Belanja & Sumber Dana, Penjualan & Stok) */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              {/* Operational Expense Breakdown by Category */}
              <div className="rounded-xl border border-[#E5E7EB] p-4 space-y-2.5">
                <h3 className="text-xs font-bold uppercase tracking-wide text-[#1A2E26]">
                  3. Pengeluaran Operasional Lainnya
                </h3>
                {metrics.operationalExpenseBreakdown.length === 0 ? (
                  <p className="text-xs text-[#6B7280]">
                    Belum ada pengeluaran operasional non-stok tercatat pada bulan ini.
                  </p>
                ) : (
                  <dl className="space-y-1.5 text-xs">
                    {metrics.operationalExpenseBreakdown.map((item) => (
                      <div key={item.categoryId} className="flex justify-between gap-2">
                        <dt className="truncate text-[#6B7280]">
                          {item.label} ({item.count}x)
                        </dt>
                        <dd className="shrink-0 font-semibold tabular-nums text-[#1A2E26]">
                          {formatRupiah(item.total)}
                        </dd>
                      </div>
                    ))}
                  </dl>
                )}
                <div className="border-t border-[#E5E7EB] pt-2 space-y-1.5 text-xs">
                  <div className="flex justify-between font-bold text-[#1A2E26]">
                    <span>Total Ops Lainnya</span>
                    <span className="tabular-nums">
                      {formatRupiah(metrics.operationalExpenseNet)}
                    </span>
                  </div>
                  <div className="flex justify-between text-[#D97706]">
                    <span>+ Penggunaan Petty Cash</span>
                    <span className="font-semibold tabular-nums">
                      {formatRupiah(metrics.pettyCashExpenseTotal)}
                    </span>
                  </div>
                  <div className="flex justify-between text-[#D97706]">
                    <span>+ Beban HPP Jatah Karyawan</span>
                    <span className="font-semibold tabular-nums">
                      {formatRupiah(metrics.employeeAllowanceHppCost)}
                    </span>
                  </div>
                </div>
              </div>

              {/* Stock/Asset Purchases + Funding Sources */}
              <div className="rounded-xl border border-[#E5E7EB] p-4 space-y-2.5">
                <h3 className="text-xs font-bold uppercase tracking-wide text-[#1A2E26]">
                  4. Belanja Stok, Aset &amp; Sumber Dana
                </h3>
                <dl className="space-y-1.5 text-xs">
                  <div className="flex justify-between">
                    <dt className="text-[#6B7280]">Bahan Baku</dt>
                    <dd className="font-semibold tabular-nums">
                      {formatRupiah(metrics.rawMaterialPurchaseNet)}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-[#6B7280]">Kemasan &amp; Perlengkapan</dt>
                    <dd className="font-semibold tabular-nums">
                      {formatRupiah(metrics.packagingPurchaseNet)}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-[#6B7280]">Pembelian Asset</dt>
                    <dd className="font-semibold tabular-nums">
                      {formatRupiah(metrics.assetPurchaseNet)}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-[#6B7280]">Hemat Diskon Marketplace</dt>
                    <dd className="font-semibold text-[#109A58] tabular-nums">
                      -{formatRupiah(metrics.totalMarketplaceDiscounts)}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-[#6B7280]">Belum Dibayar / Tempo</dt>
                    <dd className="font-semibold text-[#EF4444] tabular-nums">
                      {formatRupiah(metrics.unpaidExpenseTotal)} ({metrics.unpaidExpenseCount}x)
                    </dd>
                  </div>
                  <div className="my-1.5 border-t border-[#E5E7EB]" />
                  {metrics.fundingSourceBreakdown.map((src) => (
                    <div key={src.source} className="flex justify-between">
                      <dt className="text-[#6B7280]">{src.label}</dt>
                      <dd className="font-medium tabular-nums">{formatRupiah(src.total)}</dd>
                    </div>
                  ))}
                </dl>
              </div>

              {/* Payment Methods & Stock/Opname Status */}
              <div className="rounded-xl border border-[#E5E7EB] p-4 space-y-2.5">
                <h3 className="text-xs font-bold uppercase tracking-wide text-[#1A2E26]">
                  5. Metode Bayar &amp; Kondisi Stok
                </h3>
                <dl className="space-y-1.5 text-xs">
                  <div className="flex justify-between">
                    <dt className="text-[#6B7280]">Penjualan Tunai</dt>
                    <dd className="font-medium tabular-nums">
                      {formatRupiah(metrics.cashRevenue)}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-[#6B7280]">Penjualan QRIS</dt>
                    <dd className="font-medium tabular-nums">
                      {formatRupiah(metrics.qrisRevenue)}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-[#6B7280]">Penjualan Kartu Debit</dt>
                    <dd className="font-medium tabular-nums">
                      {formatRupiah(metrics.debitRevenue)}
                    </dd>
                  </div>
                  {metrics.capitalInjectionIncome > 0 && (
                    <div className="flex justify-between">
                      <dt className="text-[#6B7280]">Suntikan Modal / Investor</dt>
                      <dd className="font-semibold text-[#109A58] tabular-nums">
                        +{formatRupiah(metrics.capitalInjectionIncome)}
                      </dd>
                    </div>
                  )}
                  <div className="my-1.5 border-t border-[#E5E7EB]" />
                  <div className="flex justify-between">
                    <dt className="text-[#6B7280]">Valuasi Stok &amp; Aset</dt>
                    <dd className="font-semibold text-[#109A58] tabular-nums">
                      {formatRupiah(metrics.totalStockValuation)}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-[#6B7280]">Stok Menipis / Habis</dt>
                    <dd className="font-semibold tabular-nums">
                      <span className="text-[#D97706]">{metrics.lowStockCount} menipis</span> ·{' '}
                      <span className="text-[#EF4444]">{outOfStockSkus} habis</span>
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-[#6B7280]">Stock Opname Bulan Ini</dt>
                    <dd className="font-semibold tabular-nums">
                      {metrics.opnameSessionCount} sesi ({metrics.opnameDiscrepancyCount} selisih)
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
              <p className="mt-1">{payload.sheets.map((s) => s.name).join(' · ')}</p>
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

            {emailNotice && (
              <div
                role="status"
                data-testid="monthly-report-email-status"
                className={`flex items-start gap-2 rounded-xl border px-4 py-2.5 text-xs font-semibold ${
                  emailNotice.type === 'success'
                    ? 'border-[#109A58]/30 bg-[#E6F5EE] text-[#109A58]'
                    : 'border-[#EF4444]/30 bg-[#FEF2F2] text-[#B91C1C]'
                }`}
              >
                {emailNotice.type === 'success' ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                ) : (
                  <Mail className="mt-0.5 h-4 w-4 shrink-0" />
                )}
                <span>{emailNotice.message}</span>
              </div>
            )}
          </div>

          {/* Footer Actions */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E5E7EB] bg-[#F9FAFB] px-4 py-3.5 sm:px-6">
            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-[#E5E7EB] bg-white px-4 text-xs font-semibold text-[#1A2E26] hover:bg-[#F4F6F5]"
            >
              <Printer className="h-4 w-4 text-[#6B7280]" />
              <span>Cetak Ringkasan</span>
            </button>

            <div className="flex flex-wrap items-center gap-2">
              {canSendReportEmail && (
                <button
                  type="button"
                  onClick={handleSendReportEmail}
                  disabled={emailSending || rangeLoading}
                  data-testid="monthly-report-send-email"
                  title={
                    rangeLoading
                      ? 'Menunggu data periode selesai dimuat'
                      : 'Kirim ringkasan analisa bulan ini ke email Owner aktif'
                  }
                  className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-[#1A2E26] bg-white px-4 text-xs font-semibold text-[#1A2E26] hover:bg-[#F4F6F5] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {emailSending ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Mail className="h-4 w-4" />
                  )}
                  <span>{emailSending ? 'Mengirim…' : 'Kirim Analisa ke Owner'}</span>
                </button>
              )}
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
