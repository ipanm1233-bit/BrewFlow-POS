import { Coffee } from 'lucide-react';
import type { CashierShiftRecord, StoreSettings } from '../../types';
import { formatShiftDuration, getCashReconciliationLabel } from '../../utils/cashierShift';
import { formatDateTime, formatRupiah } from '../../utils/format';

interface PrintableShiftReportReceiptProps {
  settings: StoreSettings;
  shift: CashierShiftRecord;
  /** When true, attaches #brewflow-print-area so window.print() isolates this thermal shift report */
  isPrintTarget?: boolean;
}

export function PrintableShiftReportReceipt({
  settings,
  shift,
  isPrintTarget = false,
}: PrintableShiftReportReceiptProps) {
  const is58 = settings.receiptPaperWidth === '58mm';
  const snap = shift.summary;

  return (
    <div
      id={isPrintTarget ? 'brewflow-print-area' : undefined}
      data-testid="printable-shift-receipt"
      className={`mx-auto rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] p-4 font-mono text-[#1A2E26] shadow-xs ${
        is58 ? 'w-[252px] text-[11px]' : 'w-[310px] text-xs'
      }`}
    >
      {/* Store Brand Header */}
      <div className="flex flex-col items-center text-center">
        {settings.receiptShowLogo && (
          <div className="mb-2 flex h-12 w-12 items-center justify-center overflow-hidden rounded-xl border border-[#D1D5DB] bg-[#FFFFFF] print:border-black/20">
            {settings.shopLogoUrl ? (
              <img
                src={settings.shopLogoUrl}
                alt={`Logo ${settings.shopName}`}
                loading="eager"
                decoding="sync"
                crossOrigin="anonymous"
                className="block h-10 w-10 object-contain"
              />
            ) : (
              <Coffee className="block h-6 w-6 text-[#109A58] print:text-black" strokeWidth={2.2} />
            )}
          </div>
        )}
        <p className="text-sm font-bold tracking-tight text-[#1A2E26]">{settings.shopName}</p>
        <p className="mt-0.5 text-[10px] font-bold uppercase tracking-wider text-[#109A58] print:text-black">
          LAPORAN TUTUP SHIFT
        </p>
        {settings.address && <p className="mt-0.5 leading-snug text-[#4B5563]">{settings.address}</p>}
      </div>

      <div className="my-2.5 border-t-2 border-dashed border-[#9CA3AF]" />

      {/* Shift Meta */}
      <div className="space-y-1 text-[11px]">
        <div className="flex justify-between gap-2">
          <span className="text-[#6B7280]">No. Shift</span>
          <span className="font-semibold">{shift.shift_number}</span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-[#6B7280]">Kasir</span>
          <span className="font-semibold">{shift.cashier_name}</span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-[#6B7280]">Shift</span>
          <span>{shift.shift_label}</span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-[#6B7280]">Mulai</span>
          <span className="tabular-nums">{formatDateTime(shift.started_at)}</span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-[#6B7280]">Akhiri</span>
          <span className="tabular-nums">
            {formatDateTime(shift.ended_at ?? new Date().toISOString())}
          </span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-[#6B7280]">Durasi</span>
          <span>{formatShiftDuration(shift.started_at, shift.ended_at)}</span>
        </div>
      </div>

      <div className="my-2.5 border-t border-dashed border-[#9CA3AF]" />

      {/* Shift Sales Summary */}
      <div className="space-y-1 text-[11px]">
        <p className="font-bold uppercase tracking-wide text-[#1A2E26]">Penjualan Shift Ini</p>
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[#6B7280]">Transaksi Selesai</span>
          <span className="shrink-0 whitespace-nowrap tabular-nums">
            {snap?.shiftOrderCount ?? 0} order
          </span>
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[#6B7280]">Item Terjual</span>
          <span className="shrink-0 whitespace-nowrap tabular-nums">
            {snap?.shiftItemsSold ?? 0} item
          </span>
        </div>
        {(snap?.shiftCancelledCount ?? 0) > 0 && (
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-[#6B7280]">Dibatalkan / Void</span>
            <span className="shrink-0 whitespace-nowrap tabular-nums">
              {snap?.shiftCancelledCount ?? 0} order
            </span>
          </div>
        )}
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[#6B7280]">Subtotal Kotor</span>
          <span className="shrink-0 whitespace-nowrap tabular-nums">
            {formatRupiah(snap?.shiftGrossSubtotal ?? 0)}
          </span>
        </div>
        {(snap?.shiftTotalDiscount ?? 0) > 0 && (
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-[#6B7280]">Total Diskon</span>
            <span className="shrink-0 whitespace-nowrap tabular-nums">
              -{formatRupiah(snap?.shiftTotalDiscount ?? 0)}
            </span>
          </div>
        )}
        {(snap?.shiftTotalTax ?? 0) > 0 && (
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-[#6B7280]">Total Pajak</span>
            <span className="shrink-0 whitespace-nowrap tabular-nums">
              {formatRupiah(snap?.shiftTotalTax ?? 0)}
            </span>
          </div>
        )}
        <div className="flex items-baseline justify-between gap-2 pt-0.5 font-bold text-[#1A2E26]">
          <span>TOTAL SHIFT</span>
          <span className="shrink-0 whitespace-nowrap tabular-nums">
            {formatRupiah(snap?.shiftTotalSales ?? 0)}
          </span>
        </div>
      </div>

      <div className="my-2.5 border-t border-dashed border-[#9CA3AF]" />

      {/* Payment Method Breakdown */}
      <div className="space-y-1 text-[11px]">
        <p className="font-bold uppercase tracking-wide text-[#1A2E26]">Metode Pembayaran Shift</p>
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[#6B7280]">Tunai ({snap?.shiftCashOrderCount ?? 0} trx)</span>
          <span className="shrink-0 whitespace-nowrap tabular-nums">
            {formatRupiah(snap?.shiftCashSales ?? 0)}
          </span>
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[#6B7280]">QRIS ({snap?.shiftQrisOrderCount ?? 0} trx)</span>
          <span className="shrink-0 whitespace-nowrap tabular-nums">
            {formatRupiah(snap?.shiftQrisSales ?? 0)}
          </span>
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[#6B7280]">Kartu Debit ({snap?.shiftDebitOrderCount ?? 0} trx)</span>
          <span className="shrink-0 whitespace-nowrap tabular-nums">
            {formatRupiah(snap?.shiftDebitSales ?? 0)}
          </span>
        </div>
      </div>

      <div className="my-2.5 border-t border-dashed border-[#9CA3AF]" />

      {/* Cash Drawer Reconciliation */}
      <div className="space-y-1 text-[11px]">
        <p className="font-bold uppercase tracking-wide text-[#1A2E26]">Rekonsiliasi Kas Tunai</p>
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[#6B7280]">Modal Awal</span>
          <span className="shrink-0 whitespace-nowrap tabular-nums">
            {formatRupiah(shift.opening_cash)}
          </span>
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[#6B7280]">Tunai Sistem</span>
          <span className="shrink-0 whitespace-nowrap tabular-nums">
            {formatRupiah(snap?.shiftCashSales ?? 0)}
          </span>
        </div>
        {(snap?.shiftCashNonSalesIncome ?? 0) > 0 && (
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-[#6B7280]">Pemasukan Tunai Lain</span>
            <span className="shrink-0 whitespace-nowrap tabular-nums text-[#109A58] print:text-black">
              +{formatRupiah(snap?.shiftCashNonSalesIncome ?? 0)}
            </span>
          </div>
        )}
        {(snap?.shiftCashExpenses ?? 0) > 0 && (
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-[#6B7280]">Pengeluaran Tunai (Petty Cash)</span>
            <span className="shrink-0 whitespace-nowrap tabular-nums text-[#DC2626] print:text-black">
              -{formatRupiah(snap?.shiftCashExpenses ?? 0)}
            </span>
          </div>
        )}
        <div className="flex items-baseline justify-between gap-2 font-semibold">
          <span>Kas Seharusnya</span>
          <span className="shrink-0 whitespace-nowrap tabular-nums">
            {formatRupiah(shift.expected_cash_total)}
          </span>
        </div>
        {shift.counted_cash_total !== undefined && (
          <div className="flex items-baseline justify-between gap-2 font-semibold">
            <span>Tunai Fisik</span>
            <span className="shrink-0 whitespace-nowrap tabular-nums">
              {formatRupiah(shift.counted_cash_total)}
            </span>
          </div>
        )}
        <div
          className={`flex items-baseline justify-between gap-2 pt-0.5 font-bold ${
            shift.cash_reconciliation_status === 'short'
              ? 'text-[#DC2626] print:text-black'
              : shift.cash_reconciliation_status === 'over'
                ? 'text-[#B45309] print:text-black'
                : 'text-[#109A58] print:text-black'
          }`}
        >
          <span>Status Kas</span>
          <span className="shrink-0 whitespace-nowrap text-right tabular-nums">
            {getCashReconciliationLabel(shift.cash_reconciliation_status, shift.cash_discrepancy)}
          </span>
        </div>
      </div>

      <div className="my-2.5 border-t border-dashed border-[#9CA3AF]" />

      {/* Daily Financial Report */}
      <div className="space-y-1 text-[11px]">
        <p className="font-bold uppercase tracking-wide text-[#1A2E26]">
          Laporan Keuangan Harian ({snap?.dailyDateKey ?? '-'})
        </p>
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[#6B7280]">Penjualan ({snap?.dailyOrderCount ?? 0} trx)</span>
          <span className="shrink-0 whitespace-nowrap tabular-nums">
            {formatRupiah(snap?.dailyTotalSales ?? 0)}
          </span>
        </div>
        <div className="flex items-baseline justify-between gap-2 text-[10px] text-[#6B7280]">
          <span className="pl-2">· Tunai</span>
          <span className="shrink-0 whitespace-nowrap tabular-nums">
            {formatRupiah(snap?.dailyCashSales ?? 0)}
          </span>
        </div>
        <div className="flex items-baseline justify-between gap-2 text-[10px] text-[#6B7280]">
          <span className="pl-2">· QRIS</span>
          <span className="shrink-0 whitespace-nowrap tabular-nums">
            {formatRupiah(snap?.dailyQrisSales ?? 0)}
          </span>
        </div>
        <div className="flex items-baseline justify-between gap-2 text-[10px] text-[#6B7280]">
          <span className="pl-2">· Kartu Debit</span>
          <span className="shrink-0 whitespace-nowrap tabular-nums">
            {formatRupiah(snap?.dailyDebitSales ?? 0)}
          </span>
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[#6B7280]">Pemasukan Lain</span>
          <span className="shrink-0 whitespace-nowrap tabular-nums">
            {formatRupiah(snap?.dailyNonSalesIncome ?? 0)}
          </span>
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[#6B7280]">Pengeluaran</span>
          <span className="shrink-0 whitespace-nowrap tabular-nums">
            -{formatRupiah(snap?.dailyTotalExpenses ?? 0)}
          </span>
        </div>
        <div className="flex items-baseline justify-between gap-2 pt-0.5 font-bold text-[#1A2E26]">
          <span>ARUS KAS BERSIH</span>
          <span className="shrink-0 whitespace-nowrap tabular-nums">
            {formatRupiah(snap?.dailyNetCashFlow ?? 0)}
          </span>
        </div>
      </div>

      {shift.notes?.trim() && (
        <>
          <div className="my-2.5 border-t border-dashed border-[#9CA3AF]" />
          <p className="text-[10px] leading-relaxed text-[#4B5563]">
            <span className="font-semibold text-[#1A2E26]">Catatan:</span> {shift.notes.trim()}
          </p>
        </>
      )}

      <div className="my-2.5 border-t-2 border-dashed border-[#9CA3AF]" />

      {/* Signatures */}
      <div className="grid grid-cols-2 gap-4 pt-2 text-center text-[10px] text-[#6B7280]">
        <div>
          <p>Kasir Shift</p>
          <div className="mt-7 border-b border-dashed border-[#9CA3AF]" />
          <p className="mt-1 truncate font-semibold text-[#1A2E26]">{shift.cashier_name}</p>
        </div>
        <div>
          <p>Owner / Manager</p>
          <div className="mt-7 border-b border-dashed border-[#9CA3AF]" />
          <p className="mt-1 font-semibold text-[#1A2E26]">Verifikasi</p>
        </div>
      </div>
    </div>
  );
}
