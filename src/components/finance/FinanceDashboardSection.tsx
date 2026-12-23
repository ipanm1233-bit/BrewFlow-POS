import React from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Boxes,
  Calendar,
  Coffee,
  CreditCard,
  Layers,
  Package,
  Plus,
  TrendingDown,
  TrendingUp,
  Wallet,
  Wrench,
} from 'lucide-react';
import type {
  FinanceDashboardMetrics,
  FinancePeriodPreset,
} from '../../utils/financeAnalytics';
import { formatRupiah } from '../../utils/format';

interface FinanceDashboardSectionProps {
  metrics: FinanceDashboardMetrics;
  periodPreset: FinancePeriodPreset;
  customMonth: string;
  onChangePeriodPreset: (preset: FinancePeriodPreset) => void;
  onChangeCustomMonth: (month: string) => void;
  isOwner: boolean;
  onJumpToIncome: () => void;
  onJumpToPurchasing: () => void;
}

const PERIOD_OPTIONS: Array<{ id: Exclude<FinancePeriodPreset, 'custom_month'>; label: string }> = [
  { id: 'month', label: 'Bulan Ini' },
  { id: 'today', label: 'Hari Ini' },
  { id: '7d', label: '7 Hari' },
  { id: 'all', label: 'Semua' },
];

export function FinanceDashboardSection({
  metrics,
  periodPreset,
  customMonth,
  onChangePeriodPreset,
  onChangeCustomMonth,
  isOwner,
  onJumpToIncome,
  onJumpToPurchasing,
}: FinanceDashboardSectionProps) {
  const isProfitPositive = metrics.operatingNetProfit >= 0;
  const isCashFlowPositive = metrics.netCashFlow >= 0;

  const paymentMethodEntries = Object.entries(metrics.incomeByPaymentMethod)
    .filter(([, value]) => value > 0)
    .sort((a, b) => b[1] - a[1]);

  const isFinanceGroundedValuation = metrics.valuationSource === 'finance_purchases';

  const inventorySegments = [
    {
      id: 'asset',
      label: 'Total Aset & Peralatan',
      value: metrics.totalAssetValue,
      count: metrics.assetSkuCount,
      icon: Wrench,
      barColor: 'bg-[#1A2E26]',
      badgeClass: 'bg-[#F3F4F6] text-[#1A2E26]',
    },
    {
      id: 'raw_material',
      label: 'Total Bahan Baku',
      value: metrics.totalRawMaterialValue,
      count: metrics.rawMaterialSkuCount,
      icon: Coffee,
      barColor: 'bg-[#109A58]',
      badgeClass: 'bg-[#E6F5EE] text-[#109A58]',
    },
    {
      id: 'packaging',
      label: 'Kemasan & Perlengkapan',
      value: metrics.totalPackagingValue,
      count: metrics.packagingSkuCount,
      icon: Package,
      barColor: 'bg-[#2563EB]',
      badgeClass: 'bg-[#EFF6FF] text-[#2563EB]',
    },
    ...(!isFinanceGroundedValuation || metrics.totalOperationalStockValue > 0
      ? [
          {
            id: 'operational',
            label: 'Stok Operasional',
            value: metrics.totalOperationalStockValue,
            count: metrics.operationalSkuCount,
            icon: Layers,
            barColor: 'bg-[#D97706]',
            badgeClass: 'bg-[#FFFBEB] text-[#B45309]',
          },
        ]
      : []),
  ];

  const maxExpense = Math.max(
    1,
    ...metrics.expenseBreakdown.map((row) => row.total)
  );

  const posSalesExTax = Math.max(0, metrics.posSalesNetIncome - metrics.posSalesTax);
  const posSharePercent =
    metrics.totalCashInflow > 0
      ? Math.round((metrics.posSalesNetIncome / metrics.totalCashInflow) * 100)
      : 0;

  return (
    <div className="space-y-5" data-testid="finance-dashboard-section">
      {/* Period Filter & Quick Actions Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] p-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#6B7280] mr-1">
            <Calendar className="h-4 w-4 text-[#109A58]" />
            <span>Periode:</span>
          </div>
          <div className="inline-flex flex-wrap rounded-xl border border-[#E5E7EB] bg-[#F4F6F5] p-0.5">
            {PERIOD_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                data-testid={`finance-period-${opt.id}`}
                onClick={() => onChangePeriodPreset(opt.id)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                  periodPreset === opt.id
                    ? 'bg-white text-[#109A58] shadow-xs'
                    : 'text-[#6B7280] hover:text-[#1A2E26]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            <label htmlFor="finance-custom-month" className="sr-only">
              Pilih Bulan Spesifik
            </label>
            <input
              id="finance-custom-month"
              data-testid="finance-custom-month"
              type="month"
              value={customMonth}
              onChange={(e) => {
                if (e.target.value) {
                  onChangeCustomMonth(e.target.value);
                  onChangePeriodPreset('custom_month');
                }
              }}
              className={`h-8 rounded-xl border px-2.5 text-xs font-semibold focus:border-[#109A58] focus:outline-none ${
                periodPreset === 'custom_month'
                  ? 'border-[#109A58] bg-[#E6F5EE]/60 text-[#109A58]'
                  : 'border-[#E5E7EB] bg-white text-[#4B5563]'
              }`}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="finance-quick-add-income"
            onClick={onJumpToIncome}
            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#109A58] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#0D8A4E]"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Catat Pemasukan</span>
          </button>
          <button
            type="button"
            data-testid="finance-quick-add-purchase"
            onClick={onJumpToPurchasing}
            className="inline-flex h-9 items-center gap-1.5 rounded-full border border-[#E5E7EB] bg-white px-4 text-xs font-semibold text-[#1A2E26] transition-colors hover:border-[#109A58] hover:text-[#109A58]"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Catat Pembelian</span>
          </button>
        </div>
      </div>

      {/* Row 1: 4 Primary KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {/* KPI 1: Total Pemasukan */}
        <div
          data-testid="finance-kpi-inflow"
          className="rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] p-4"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[#6B7280]">Total Pemasukan</span>
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#E6F5EE] text-[#109A58]">
              <ArrowUpRight className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-2 text-xl font-bold text-[#1A2E26] tabular-nums">
            {formatRupiah(metrics.totalCashInflow)}
          </p>
          <p className="mt-1.5 text-[11px] text-[#6B7280] tabular-nums">
            Kasir POS: <strong className="text-[#109A58]">{formatRupiah(metrics.posSalesNetIncome)}</strong> ({metrics.posSalesCount} order)
          </p>
          <p className="mt-0.5 text-[11px] text-[#6B7280] tabular-nums">
            Non-Penjualan &amp; Modal: <strong className="text-[#1A2E26]">{formatRupiah(metrics.manualTotalIncome)}</strong>
          </p>
        </div>

        {/* KPI 2: Total Pengeluaran */}
        <div
          data-testid="finance-kpi-outflow"
          className="rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] p-4"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[#6B7280]">Total Pengeluaran</span>
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#FEF2F2] text-[#EF4444]">
              <ArrowDownRight className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-2 text-xl font-bold text-[#1A2E26] tabular-nums">
            {formatRupiah(metrics.totalPurchaseAccrual)}
          </p>
          <p className="mt-1.5 text-[11px] text-[#6B7280] tabular-nums">
            Stok &amp; Aset: <strong className="text-[#1A2E26]">{formatRupiah(metrics.stockAndAssetPurchases)}</strong> · Opex: <strong className="text-[#1A2E26]">{formatRupiah(metrics.operatingExpenses)}</strong>
          </p>
          {metrics.pettyCashExpenseTotal > 0 && (
            <p
              data-testid="finance-kpi-petty-cash"
              className="mt-0.5 text-[11px] text-[#6B7280] tabular-nums"
            >
              Termasuk petty cash kasir: {formatRupiah(metrics.pettyCashExpenseTotal)} ({metrics.pettyCashExpenseCount}x)
            </p>
          )}
          {metrics.unpaidPurchaseTotal > 0 ? (
            <p className="mt-0.5 text-[11px] text-[#D97706] tabular-nums">
              Tempo belum dibayar: {formatRupiah(metrics.unpaidPurchaseTotal)} · Kas keluar riil: {formatRupiah(metrics.totalCashOutflow)}
            </p>
          ) : null}
          {metrics.totalPurchaseDiscountSaved > 0 ? (
            <p className="mt-0.5 text-[11px] font-medium text-[#109A58] tabular-nums">
              Hemat diskon &amp; voucher: {formatRupiah(metrics.totalPurchaseDiscountSaved)}
            </p>
          ) : (
            <p className="mt-0.5 text-[11px] text-[#6B7280] tabular-nums">
              {metrics.purchaseCount} transaksi tercatat
            </p>
          )}
        </div>

        {/* KPI 3: Laba / Rugi Operasional (Owner) or Arus Kas Bersih (Manager) */}
        <div
          data-testid="finance-kpi-profit"
          className="rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] p-4"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[#6B7280]">
              {isOwner ? 'Laba / Rugi Operasional' : 'Arus Kas Bersih'}
            </span>
            <span
              className={`flex h-8 w-8 items-center justify-center rounded-xl ${
                (isOwner ? isProfitPositive : isCashFlowPositive)
                  ? 'bg-[#E6F5EE] text-[#109A58]'
                  : 'bg-[#FEF2F2] text-[#EF4444]'
              }`}
            >
              {(isOwner ? isProfitPositive : isCashFlowPositive) ? (
                <TrendingUp className="h-4 w-4" />
              ) : (
                <TrendingDown className="h-4 w-4" />
              )}
            </span>
          </div>
          {isOwner ? (
            <>
              <p
                className={`mt-2 text-xl font-bold tabular-nums ${
                  isProfitPositive ? 'text-[#109A58]' : 'text-[#EF4444]'
                }`}
              >
                {metrics.operatingNetProfit < 0 ? '-' : ''}
                {formatRupiah(Math.abs(metrics.operatingNetProfit))}
              </p>
              <p className="mt-1.5 text-[11px] text-[#6B7280] tabular-nums">
                Laba Kotor: <strong className="text-[#1A2E26]">{formatRupiah(metrics.grossSalesProfit)}</strong> ({metrics.grossMarginPercent}%)
              </p>
              <p className="mt-0.5 text-[11px] text-[#6B7280] tabular-nums">
                Arus Kas Bersih:{' '}
                <strong className={isCashFlowPositive ? 'text-[#109A58]' : 'text-[#EF4444]'}>
                  {metrics.netCashFlow < 0 ? '-' : ''}
                  {formatRupiah(Math.abs(metrics.netCashFlow))}
                </strong>
              </p>
            </>
          ) : (
            <>
              <p
                className={`mt-2 text-xl font-bold tabular-nums ${
                  isCashFlowPositive ? 'text-[#109A58]' : 'text-[#EF4444]'
                }`}
              >
                {metrics.netCashFlow < 0 ? '-' : ''}
                {formatRupiah(Math.abs(metrics.netCashFlow))}
              </p>
              <p className="mt-1.5 text-[11px] text-[#6B7280]">
                Selisih kas masuk &amp; kas keluar periode terpilih
              </p>
              <p className="mt-0.5 text-[11px] text-[#6B7280]">
                Detail margin &amp; HPP khusus akses Owner
              </p>
            </>
          )}
        </div>

        {/* KPI 4: Total Aset & Bahan Baku (Real-Time) */}
        <div
          data-testid="finance-kpi-assets"
          className="rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] p-4"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[#6B7280]">Total Aset &amp; Stok</span>
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#F4F6F5] text-[#1A2E26]">
              <Boxes className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-2 text-xl font-bold text-[#1A2E26] tabular-nums">
            {formatRupiah(metrics.totalInventoryValuation)}
          </p>
          <p className="mt-1.5 text-[11px] text-[#6B7280] tabular-nums">
            Aset: <strong className="text-[#1A2E26]">{formatRupiah(metrics.totalAssetValue)}</strong>
          </p>
          <p className="mt-0.5 text-[11px] text-[#6B7280] tabular-nums">
            Bahan Baku: <strong className="text-[#109A58]">{formatRupiah(metrics.totalRawMaterialValue)}</strong>
          </p>
        </div>
      </div>

      {/* Row 2: 2-Column Integrated Analytical Cards */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Left: Laporan Laba Rugi & Arus Kas */}
        <section
          data-testid="finance-pnl-card"
          aria-label="Laporan Laba Rugi dan Arus Kas"
          className="rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] p-5 flex flex-col justify-between"
        >
          <div>
            <div className="flex items-center justify-between gap-2 border-b border-[#E5E7EB] pb-3.5">
              <div>
                <h2 className="text-sm font-semibold text-[#1A2E26]">
                  {isOwner ? 'Laporan Laba Rugi & Arus Kas Terpadu' : 'Ringkasan Arus Kas Terpadu'}
                </h2>
                <p className="mt-0.5 text-xs text-[#6B7280]">
                  Tarik otomatis dari penjualan kasir selesai, pemasukan lain, pembelian &amp; jatah karyawan.
                </p>
              </div>
              <Wallet className="h-5 w-5 shrink-0 text-[#109A58]" />
            </div>

            <div className="mt-3.5 space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#4B5563]">
                  Penjualan Kasir Selesai (Otomatis POS{isOwner ? ', ex-pajak' : ''})
                </span>
                <span className="font-semibold text-[#1A2E26] tabular-nums">
                  {formatRupiah(isOwner ? posSalesExTax : metrics.posSalesNetIncome)}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-[#4B5563]">Pemasukan Non-Penjualan Operasional</span>
                <span className="font-semibold text-[#109A58] tabular-nums">
                  +{formatRupiah(metrics.manualOperatingIncome)}
                </span>
              </div>

              {isOwner && (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#4B5563]">HPP Penjualan Terjual (Resep Menu)</span>
                    <span className="font-semibold text-[#EF4444] tabular-nums">
                      -{formatRupiah(metrics.salesHppCost)}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2 rounded-xl bg-[#F9FAFB] px-3 py-2 font-semibold">
                    <span className="text-[#1A2E26]">
                      Laba Kotor Penjualan ({metrics.grossMarginPercent}%)
                    </span>
                    <span className="text-[#109A58] tabular-nums">
                      {formatRupiah(metrics.grossSalesProfit)}
                    </span>
                  </div>
                </>
              )}

              <div className="flex items-center justify-between gap-2">
                <span className="text-[#4B5563]">Biaya Operasional (Gaji, Sewa, Utilitas, dll.)</span>
                <span className="font-semibold text-[#EF4444] tabular-nums">
                  -{formatRupiah(Math.max(0, metrics.operatingExpenses - metrics.pettyCashExpenseTotal))}
                </span>
              </div>

              {metrics.pettyCashExpenseTotal > 0 && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#4B5563]">
                    Petty Cash Kasir ({metrics.pettyCashExpenseCount} transaksi)
                  </span>
                  <span className="font-semibold text-[#EF4444] tabular-nums">
                    -{formatRupiah(metrics.pettyCashExpenseTotal)}
                  </span>
                </div>
              )}

              {isOwner && (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#4B5563]">
                      Beban HPP Jatah Karyawan ({metrics.employeeAllowanceCount} porsi)
                    </span>
                    <span className="font-semibold text-[#EF4444] tabular-nums">
                      -{formatRupiah(metrics.employeeAllowanceHpp)}
                    </span>
                  </div>

                  <div
                    className={`flex items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-sm font-bold ${
                      isProfitPositive
                        ? 'border-[#109A58]/30 bg-[#E6F5EE]/70 text-[#065F46]'
                        : 'border-[#EF4444]/30 bg-[#FEF2F2] text-[#B91C1C]'
                    }`}
                  >
                    <span>Laba / Rugi Operasional Bersih</span>
                    <span className="tabular-nums">
                      {metrics.operatingNetProfit < 0 ? '-' : ''}
                      {formatRupiah(Math.abs(metrics.operatingNetProfit))}
                    </span>
                  </div>
                </>
              )}

              <div className="border-t border-dashed border-[#E5E7EB] pt-2.5 space-y-2">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-[#6B7280]">
                  Posisi Kas &amp; Modal
                </p>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#4B5563]">Dana Investor &amp; Tambahan Modal Owner</span>
                  <span className="font-semibold text-[#109A58] tabular-nums">
                    +{formatRupiah(metrics.manualCapitalIncome)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#4B5563]">
                    Belanja Bahan Baku, Kemasan &amp; Aset
                  </span>
                  <span className="font-semibold text-[#EF4444] tabular-nums">
                    -{formatRupiah(metrics.stockAndAssetPurchases)}
                  </span>
                </div>
                {metrics.posSalesTax > 0 && isOwner && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#4B5563]">Pajak Terkumpul dari Penjualan</span>
                    <span className="font-semibold text-[#1A2E26] tabular-nums">
                      +{formatRupiah(metrics.posSalesTax)}
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="mt-4 flex items-center justify-between gap-2 rounded-xl bg-[#1A2E26] px-4 py-3 text-white">
            <div>
              <p className="text-xs font-semibold">Arus Kas Bersih (Kas Masuk − Kas Keluar)</p>
              <p className="text-[11px] text-white/70">
                Termasuk modal/investor, penjualan kasir, dan seluruh pengeluaran
              </p>
            </div>
            <span
              className={`text-base font-bold tabular-nums whitespace-nowrap ${
                isCashFlowPositive ? 'text-[#6EE7B7]' : 'text-[#FCA5A5]'
              }`}
            >
              {metrics.netCashFlow < 0 ? '-' : '+'}
              {formatRupiah(Math.abs(metrics.netCashFlow))}
            </span>
          </div>
        </section>

        {/* Right: Total Aset, Bahan Baku & Valuasi Inventori Real-Time */}
        <section
          data-testid="finance-assets-card"
          aria-label="Valuasi Aset dan Bahan Baku Real-Time"
          className="rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] p-5 flex flex-col justify-between"
        >
          <div>
            <div className="flex items-center justify-between gap-2 border-b border-[#E5E7EB] pb-3.5">
              <div>
                <h2 className="text-sm font-semibold text-[#1A2E26]">
                  Total Aset, Bahan Baku &amp; Valuasi Stok
                </h2>
                <p className="mt-0.5 text-xs text-[#6B7280]">
                  {isFinanceGroundedValuation
                    ? 'Menyesuaikan realisasi total biaya Aset, Bahan Baku & Kemasan di Data Keuangan.'
                    : 'Estimasi dari data master Inventori & harga beli terakhir.'}
                </p>
              </div>
              <span className="shrink-0 whitespace-nowrap rounded-full bg-[#E6F5EE] px-2.5 py-1 text-[11px] font-semibold text-[#109A58]">
                {isFinanceGroundedValuation ? 'Data Keuangan' : 'Master Stok'}
              </span>
            </div>

            <div className="mt-4 space-y-3.5">
              {inventorySegments.map((seg) => {
                const Icon = seg.icon;
                const pct =
                  metrics.totalInventoryValuation > 0
                    ? Math.round((seg.value / metrics.totalInventoryValuation) * 100)
                    : 0;
                return (
                  <div key={seg.id} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${seg.badgeClass}`}
                        >
                          <Icon className="h-3.5 w-3.5" />
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold text-[#1A2E26]">
                            {seg.label}
                          </p>
                          <p className="text-[11px] text-[#6B7280]">
                            {seg.count}{' '}
                            {isFinanceGroundedValuation ? 'transaksi tercatat' : 'item terdaftar'} ·{' '}
                            {pct}% dari total aset &amp; stok
                          </p>
                        </div>
                      </div>
                      <span className="shrink-0 text-sm font-bold text-[#1A2E26] tabular-nums">
                        {formatRupiah(seg.value)}
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-[#F4F6F5]">
                      <div
                        className={`h-full rounded-full transition-all ${seg.barColor}`}
                        style={{ width: `${Math.max(seg.value > 0 ? 4 : 0, pct)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="mt-5 space-y-2.5">
            {metrics.lowStockSkuCount > 0 && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-[#F59E0B]/35 bg-[#FFFBEB] px-3.5 py-2.5 text-xs text-[#92400E]">
                <span className="flex items-center gap-2 font-medium">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-[#D97706]" />
                  <span>
                    {metrics.lowStockSkuCount} bahan baku / kemasan berada di bawah batas stok aman.
                  </span>
                </span>
                <button
                  type="button"
                  onClick={onJumpToPurchasing}
                  className="shrink-0 font-semibold text-[#B45309] underline hover:text-[#92400E]"
                >
                  Restock
                </button>
              </div>
            )}

            <div className="flex items-center justify-between gap-2 rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] px-4 py-3">
              <div>
                <p className="text-xs font-semibold text-[#1A2E26]">
                  Total Valuasi Aset &amp; Inventori Kedai
                </p>
                <p className="text-[11px] text-[#6B7280]">
                  Gabungan Aset, Bahan Baku, Kemasan &amp; Operasional
                </p>
              </div>
              <span className="text-base font-bold text-[#109A58] tabular-nums whitespace-nowrap">
                {formatRupiah(metrics.totalInventoryValuation)}
              </span>
            </div>
          </div>
        </section>
      </div>

      {/* Row 3: Payment Methods & Expense Breakdown */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Komposisi Sumber Pemasukan */}
        <section
          aria-label="Komposisi Sumber Pemasukan"
          className="rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] p-5"
        >
          <div className="flex items-center justify-between gap-2 border-b border-[#E5E7EB] pb-3">
            <div>
              <h3 className="text-sm font-semibold text-[#1A2E26]">
                Komposisi Pemasukan &amp; Metode Terima
              </h3>
              <p className="mt-0.5 text-xs text-[#6B7280]">
                {posSharePercent}% dari penjualan kasir otomatis · {100 - posSharePercent}% dari non-penjualan &amp; modal
              </p>
            </div>
            <CreditCard className="h-4 w-4 text-[#109A58]" />
          </div>

          {paymentMethodEntries.length === 0 ? (
            <p className="mt-4 text-xs text-[#6B7280]">
              Belum ada pemasukan pada periode terpilih.
            </p>
          ) : (
            <div className="mt-4 space-y-2.5">
              {paymentMethodEntries.map(([method, amount]) => {
                const pct =
                  metrics.totalCashInflow > 0
                    ? Math.round((amount / metrics.totalCashInflow) * 100)
                    : 0;
                return (
                  <div key={method} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-[#1A2E26]">{method}</span>
                      <span className="font-semibold text-[#1A2E26] tabular-nums">
                        {formatRupiah(amount)}{' '}
                        <span className="font-normal text-[#6B7280]">({pct}%)</span>
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-[#F4F6F5]">
                      <div
                        className="h-full rounded-full bg-[#109A58]"
                        style={{ width: `${Math.max(4, pct)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Rincian Pengeluaran per Kategori */}
        <section
          aria-label="Rincian Pengeluaran per Kategori"
          className="rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] p-5"
        >
          <div className="flex items-center justify-between gap-2 border-b border-[#E5E7EB] pb-3">
            <div>
              <h3 className="text-sm font-semibold text-[#1A2E26]">
                Rincian Pengeluaran per Kategori
              </h3>
              <p className="mt-0.5 text-xs text-[#6B7280]">
                Terhubung langsung dengan pencatatan Pembelian &amp; Biaya Operasional.
              </p>
            </div>
            <span className="text-xs font-semibold text-[#6B7280] tabular-nums">
              {metrics.purchaseCount} transaksi
            </span>
          </div>

          {metrics.expenseBreakdown.length === 0 ? (
            <p className="mt-4 text-xs text-[#6B7280]">
              Belum ada pengeluaran tercatat pada periode terpilih.
            </p>
          ) : (
            <div className="mt-4 space-y-2.5">
              {metrics.expenseBreakdown.slice(0, 6).map((row) => {
                const widthPct = Math.round((row.total / maxExpense) * 100);
                return (
                  <div key={row.categoryId} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="truncate font-medium text-[#1A2E26]">
                        {row.label}{' '}
                        <span className="font-normal text-[#6B7280]">({row.count}x)</span>
                      </span>
                      <span className="shrink-0 font-semibold text-[#1A2E26] tabular-nums">
                        {formatRupiah(row.total)}
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-[#F4F6F5]">
                      <div
                        className={`h-full rounded-full ${
                          row.group === 'stock_asset' ? 'bg-[#1A2E26]' : 'bg-[#EF4444]/80'
                        }`}
                        style={{ width: `${Math.max(4, widthPct)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
