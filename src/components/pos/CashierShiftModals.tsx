import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  Calculator,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  History,
  Play,
  Printer,
  ReceiptText,
  Square,
  Wallet,
  X,
} from 'lucide-react';
import { ModalPortal } from '../common/ModalPortal';
import { PrintTargetPortal } from '../common/PrintTargetPortal';
import { PrintableShiftReportReceipt } from './PrintableShiftReportReceipt';
import { printShiftReportReceipt } from '../../services/thermalPrinterService';
import type {
  CashDenominationCount,
  CashierShiftRecord,
  FinanceIncomeRecord,
  OrderRecord,
  PettyCashTransaction,
  PurchaseRecord,
  StoreSettings,
  UserRole,
} from '../../types';
import {
  calculateDenominationsTotal,
  computeShiftFinancialSnapshot,
  evaluateCashReconciliation,
  formatShiftDuration,
  getCashReconciliationLabel,
  getDefaultShiftLabel,
  IDR_CASH_DENOMINATIONS,
  recomputeShiftCashReconciliation,
  SHIFT_LABEL_OPTIONS,
} from '../../utils/cashierShift';
import { formatDateTime, formatRupiah } from '../../utils/format';

// ---------------------------------------------------------------------------
// 1. StartShiftModal — Mulai Shift Penjualan Harian
// ---------------------------------------------------------------------------

interface StartShiftModalProps {
  isOpen: boolean;
  cashierName: string;
  cashierRole: UserRole;
  defaultShiftLabel?: string;
  onClose: () => void;
  onConfirm: (input: {
    shiftLabel: string;
    openingCash: number;
    notes?: string;
  }) => void;
}

const OPENING_CASH_PRESETS = [0, 100000, 200000, 500000];

export function StartShiftModal({
  isOpen,
  cashierName,
  cashierRole,
  defaultShiftLabel,
  onClose,
  onConfirm,
}: StartShiftModalProps) {
  const [shiftLabel, setShiftLabel] = useState<string>(
    defaultShiftLabel?.trim() || getDefaultShiftLabel()
  );
  const [openingCashRaw, setOpeningCashRaw] = useState<string>('200000');
  const [notes, setNotes] = useState<string>('');

  useEffect(() => {
    if (isOpen) {
      setShiftLabel(defaultShiftLabel?.trim() || getDefaultShiftLabel());
      setOpeningCashRaw('200000');
      setNotes('');
    }
  }, [isOpen, defaultShiftLabel]);

  if (!isOpen) return null;

  const openingCash = Math.max(0, Number(openingCashRaw.replace(/\D/g, '')) || 0);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onConfirm({
      shiftLabel: shiftLabel.trim() || getDefaultShiftLabel(),
      openingCash,
      notes: notes.trim() || undefined,
    });
  };

  return (
    <ModalPortal>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-[#1A2E26]/45 p-4 backdrop-blur-[1px]"
        onClick={onClose}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="start-shift-title"
          data-testid="start-shift-modal"
          onClick={(e) => e.stopPropagation()}
          className="flex max-h-[92vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] shadow-xl"
        >
          <div className="flex items-center justify-between border-b border-[#E5E7EB] px-5 py-4">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#E6F5EE] text-[#109A58]">
                <Play className="h-4 w-4 fill-current" />
              </div>
              <div>
                <h2 id="start-shift-title" className="text-base font-bold text-[#1A2E26]">
                  Mulai Shift Kasir
                </h2>
                <p className="text-xs text-[#6B7280]">
                  Kasir: <strong className="text-[#1A2E26]">{cashierName}</strong> ({cashierRole})
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup modal mulai shift"
              className="flex h-8 w-8 items-center justify-center rounded-full text-[#6B7280] hover:bg-[#F4F6F5] hover:text-[#1A2E26]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="overflow-y-auto p-5 space-y-4">
            <div>
              <label
                htmlFor="shift-label-select"
                className="mb-1.5 block text-xs font-semibold text-[#1A2E26]"
              >
                Nama Shift
              </label>
              <div className="flex flex-wrap gap-1.5 mb-2">
                {SHIFT_LABEL_OPTIONS.map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => setShiftLabel(opt)}
                    className={`rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                      shiftLabel === opt
                        ? 'border-[#109A58] bg-[#E6F5EE] text-[#109A58]'
                        : 'border-[#E5E7EB] bg-[#F4F6F5] text-[#4B5563] hover:border-[#109A58]/40'
                    }`}
                  >
                    {opt}
                  </button>
                ))}
              </div>
              <input
                id="shift-label-select"
                type="text"
                value={shiftLabel}
                onChange={(e) => setShiftLabel(e.target.value)}
                placeholder="Contoh: Shift Pagi"
                className="h-10 w-full rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] px-3 text-sm text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="opening-cash-input"
                className="mb-1.5 flex items-center justify-between text-xs font-semibold text-[#1A2E26]"
              >
                <span>Modal Kas Awal di Laci (Rp)</span>
                <span className="font-normal text-[#6B7280] tabular-nums">
                  {formatRupiah(openingCash)}
                </span>
              </label>
              <div className="relative">
                <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-xs font-semibold text-[#6B7280]">
                  Rp
                </span>
                <input
                  id="opening-cash-input"
                  data-testid="opening-cash-input"
                  type="text"
                  inputMode="numeric"
                  value={openingCashRaw}
                  onChange={(e) => setOpeningCashRaw(e.target.value.replace(/\D/g, ''))}
                  placeholder="0"
                  className="h-11 w-full rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] pl-10 pr-3 text-sm font-bold text-[#1A2E26] tabular-nums focus:border-[#109A58] focus:outline-none"
                />
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {OPENING_CASH_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setOpeningCashRaw(String(preset))}
                    className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold tabular-nums transition-colors ${
                      openingCash === preset
                        ? 'border-[#109A58] bg-[#E6F5EE] text-[#109A58]'
                        : 'border-[#E5E7EB] bg-[#F4F6F5] text-[#4B5563] hover:border-[#109A58]/40'
                    }`}
                  >
                    {formatRupiah(preset)}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label
                htmlFor="start-shift-notes"
                className="mb-1.5 block text-xs font-semibold text-[#1A2E26]"
              >
                Catatan Awal Shift (Opsional)
              </label>
              <input
                id="start-shift-notes"
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Contoh: Uang pecah kecil tersedia"
                className="h-10 w-full rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] px-3 text-sm text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
              />
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="h-10 rounded-full border border-[#E5E7EB] bg-[#FFFFFF] px-4 text-xs font-semibold text-[#4B5563] hover:bg-[#F4F6F5]"
              >
                Batal
              </button>
              <button
                type="submit"
                data-testid="confirm-start-shift-btn"
                className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[#109A58] px-5 text-xs font-semibold text-white transition-colors hover:bg-[#0D8A4E]"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                <span>Mulai Shift Sekarang</span>
              </button>
            </div>
          </form>
        </div>
      </div>
    </ModalPortal>
  );
}

// ---------------------------------------------------------------------------
// 2. EndShiftModal — Akhiri Shift, Rekonsiliasi Kas Tunai, & Cetak Struk Laporan
// ---------------------------------------------------------------------------

interface EndShiftModalProps {
  isOpen: boolean;
  activeShift: CashierShiftRecord | null;
  orders: OrderRecord[];
  purchases: PurchaseRecord[];
  financeIncomes: FinanceIncomeRecord[];
  pettyCashTransactions: PettyCashTransaction[];
  settings: StoreSettings;
  onClose: () => void;
  onConfirmCloseShift: (input: {
    shiftId: string;
    countedCashTotal: number | null;
    denominations?: CashDenominationCount[];
    notes?: string;
  }) => { ok: boolean; shift?: CashierShiftRecord; error?: string };
}

export function EndShiftModal({
  isOpen,
  activeShift,
  orders,
  purchases,
  financeIncomes,
  pettyCashTransactions,
  settings,
  onClose,
  onConfirmCloseShift,
}: EndShiftModalProps) {
  const [countedCashRaw, setCountedCashRaw] = useState<string>('');
  const [showDenomCalc, setShowDenomCalc] = useState<boolean>(false);
  const [denomCounts, setDenomCounts] = useState<Record<number, number>>({});
  const [notes, setNotes] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [closedShift, setClosedShift] = useState<CashierShiftRecord | null>(null);
  const [printing, setPrinting] = useState<boolean>(false);
  const [printFeedback, setPrintFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const autoPrintedShiftIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (isOpen && activeShift && !closedShift) {
      setCountedCashRaw('');
      setShowDenomCalc(false);
      setDenomCounts({});
      setNotes(activeShift.notes ?? '');
      setErrorMsg(null);
      setPrintFeedback(null);
      autoPrintedShiftIdRef.current = null;
    }
    if (!isOpen) {
      setClosedShift(null);
      setErrorMsg(null);
      setPrintFeedback(null);
      autoPrintedShiftIdRef.current = null;
    }
  }, [isOpen, activeShift?.id]);

  const liveSnapshot = useMemo(() => {
    if (!activeShift) return null;
    return computeShiftFinancialSnapshot({
      shift: activeShift,
      orders,
      purchases,
      financeIncomes,
      pettyCashTransactions,
    });
  }, [activeShift, orders, purchases, financeIncomes, pettyCashTransactions]);

  const parsedCountedCash = useMemo(() => {
    const cleaned = countedCashRaw.replace(/\D/g, '');
    if (cleaned === '') return null;
    return Number(cleaned);
  }, [countedCashRaw]);

  const reconciliation = useMemo(() => {
    if (!activeShift || !liveSnapshot) return null;
    return evaluateCashReconciliation({
      openingCash: activeShift.opening_cash,
      shiftCashSales: liveSnapshot.shiftCashSales,
      shiftCashOrderCount: liveSnapshot.shiftCashOrderCount,
      countedCashInput: parsedCountedCash,
      shiftCashExpenses: liveSnapshot.shiftCashExpenses,
      shiftCashNonSalesIncome: liveSnapshot.shiftCashNonSalesIncome,
    });
  }, [activeShift, liveSnapshot, parsedCountedCash]);

  const triggerPrint = async (shiftToPrint: CashierShiftRecord, forceBrowser = false) => {
    setPrinting(true);
    setPrintFeedback(null);
    try {
      const effectiveSettings = forceBrowser
        ? { ...settings, printerConnectionType: 'browser' as const }
        : settings;
      const result = await printShiftReportReceipt(effectiveSettings, shiftToPrint);
      setPrintFeedback({
        ok: result.ok,
        text: result.message,
      });
    } catch (err) {
      setPrintFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Gagal mencetak struk laporan shift.',
      });
    } finally {
      setPrinting(false);
    }
  };

  // Automatically trigger thermal/browser print once the closed shift receipt mounts
  useEffect(() => {
    if (!isOpen || !closedShift) return;
    if (autoPrintedShiftIdRef.current === closedShift.id) return;
    autoPrintedShiftIdRef.current = closedShift.id;

    const timer = window.setTimeout(() => {
      void triggerPrint(closedShift, false);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [isOpen, closedShift]);

  if (!isOpen) return null;
  if (!activeShift && !closedShift) return null;

  const handleDenomChange = (denomination: number, rawVal: string) => {
    const qty = Math.max(0, Math.floor(Number(rawVal.replace(/\D/g, '')) || 0));
    setDenomCounts((prev) => {
      const next = { ...prev, [denomination]: qty };
      const list: CashDenominationCount[] = IDR_CASH_DENOMINATIONS.map((d) => ({
        denomination: d,
        count: next[d] ?? 0,
      }));
      const total = calculateDenominationsTotal(list);
      setCountedCashRaw(String(total));
      return next;
    });
  };

  const handleConfirmClose = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeShift || !reconciliation) return;

    if (!reconciliation.isValidToClose) {
      setErrorMsg(
        reconciliation.validationError ??
          'Kasir wajib menghitung dan memasukkan uang tunai fisik sebelum mengakhiri shift.'
      );
      return;
    }

    const denominations: CashDenominationCount[] = IDR_CASH_DENOMINATIONS.map((d) => ({
      denomination: d,
      count: denomCounts[d] ?? 0,
    })).filter((item) => item.count > 0);

    const res = onConfirmCloseShift({
      shiftId: activeShift.id,
      countedCashTotal: parsedCountedCash,
      denominations: denominations.length > 0 ? denominations : undefined,
      notes: notes.trim() || undefined,
    });

    if (!res.ok || !res.shift) {
      setErrorMsg(res.error ?? 'Gagal mengakhiri shift.');
      return;
    }

    setErrorMsg(null);
    setClosedShift(res.shift);
  };

  const handleFinishAndClose = () => {
    setClosedShift(null);
    onClose();
  };

  // STEP 2: Struk Laporan Shift & Print Preview
  if (closedShift) {
    return (
      <ModalPortal>
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#1A2E26]/45 p-4 backdrop-blur-[1px]"
          onClick={handleFinishAndClose}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="closed-shift-title"
            data-testid="end-shift-receipt-modal"
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-[#E5E7EB] px-5 py-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#E6F5EE] text-[#109A58]">
                  <CheckCircle2 className="h-5 w-5" />
                </div>
                <div>
                  <h2 id="closed-shift-title" className="text-base font-bold text-[#1A2E26]">
                    Shift Ditutup · Struk Laporan Harian
                  </h2>
                  <p className="text-xs text-[#6B7280]">
                    {closedShift.shift_number} · {closedShift.cashier_name}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleFinishAndClose}
                aria-label="Tutup struk laporan shift"
                className="flex h-8 w-8 items-center justify-center rounded-full text-[#6B7280] hover:bg-[#F4F6F5] hover:text-[#1A2E26]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="overflow-y-auto bg-[#F4F6F5] p-5 space-y-4">
              {printFeedback && (
                <div
                  role="status"
                  className={`flex items-start justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
                    printFeedback.ok
                      ? 'border-[#109A58]/30 bg-[#E6F5EE] text-[#109A58]'
                      : 'border-[#F59E0B]/40 bg-[#FFFBEB] text-[#B45309]'
                  }`}
                >
                  <span>{printFeedback.text}</span>
                  {!printFeedback.ok && settings.printerConnectionType !== 'browser' && (
                    <button
                      type="button"
                      onClick={() => void triggerPrint(closedShift, true)}
                      className="shrink-0 rounded-full bg-[#1A2E26] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#109A58]"
                    >
                      Cetak Driver Browser
                    </button>
                  )}
                </div>
              )}

              <PrintableShiftReportReceipt
                settings={settings}
                shift={closedShift}
              />
            </div>

            <PrintTargetPortal>
              <PrintableShiftReportReceipt
                settings={settings}
                shift={closedShift}
                isPrintTarget={true}
              />
            </PrintTargetPortal>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E5E7EB] bg-[#FFFFFF] px-5 py-3.5">
              <button
                type="button"
                data-testid="reprint-shift-receipt-btn"
                disabled={printing}
                onClick={() => void triggerPrint(closedShift, false)}
                className="inline-flex h-10 items-center gap-1.5 rounded-full border border-[#109A58] bg-[#E6F5EE] px-4 text-xs font-semibold text-[#109A58] hover:bg-[#D5EFE2] disabled:opacity-50"
              >
                <Printer className="h-3.5 w-3.5" />
                <span>{printing ? 'Mencetak...' : 'Cetak Ulang Struk'}</span>
              </button>
              <button
                type="button"
                data-testid="finish-shift-modal-btn"
                onClick={handleFinishAndClose}
                className="h-10 rounded-full bg-[#109A58] px-5 text-xs font-semibold text-white hover:bg-[#0D8A4E]"
              >
                Selesai &amp; Tutup
              </button>
            </div>
          </div>
        </div>
      </ModalPortal>
    );
  }

  // STEP 1: Rekap Shift, Keuangan Harian, & Wajib Hitung Tunai
  const snap = liveSnapshot!;
  const recon = reconciliation!;

  return (
    <ModalPortal>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-[#1A2E26]/45 p-4 backdrop-blur-[1px]"
        onClick={onClose}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="end-shift-title"
          data-testid="end-shift-modal"
          onClick={(e) => e.stopPropagation()}
          className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] shadow-xl"
        >
          {/* Header */}
          <div className="flex items-center justify-between border-b border-[#E5E7EB] px-5 py-4">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#FEF2F2] text-[#DC2626]">
                <Square className="h-4 w-4 fill-current" />
              </div>
              <div>
                <h2 id="end-shift-title" className="text-base font-bold text-[#1A2E26]">
                  Akhiri Shift &amp; Cetak Laporan Harian
                </h2>
                <p className="text-xs text-[#6B7280]">
                  {activeShift!.shift_number} · {activeShift!.shift_label} · Mulai{' '}
                  {formatDateTime(activeShift!.started_at)} (
                  {formatShiftDuration(activeShift!.started_at)})
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup modal akhiri shift"
              className="flex h-8 w-8 items-center justify-center rounded-full text-[#6B7280] hover:bg-[#F4F6F5] hover:text-[#1A2E26]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Body */}
          <form
            id="end-shift-form"
            onSubmit={handleConfirmClose}
            className="overflow-y-auto p-5 space-y-5"
          >
            {/* Shift & Daily KPI Cards */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-[#E5E7EB] bg-[#F8FAF9] p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wide text-[#1A2E26]">
                    Ringkasan Shift Ini
                  </span>
                  <span className="text-xs font-semibold text-[#109A58] tabular-nums">
                    {snap.shiftOrderCount} transaksi · {snap.shiftItemsSold} item
                  </span>
                </div>
                <p className="text-xl font-bold text-[#1A2E26] tabular-nums">
                  {formatRupiah(snap.shiftTotalSales)}
                </p>
                <div className="grid grid-cols-3 gap-1.5 border-t border-[#E5E7EB] pt-2 text-[11px]">
                  <div>
                    <p className="text-[#6B7280]">Tunai ({snap.shiftCashOrderCount})</p>
                    <p className="font-semibold text-[#1A2E26] tabular-nums">
                      {formatRupiah(snap.shiftCashSales)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[#6B7280]">QRIS ({snap.shiftQrisOrderCount})</p>
                    <p className="font-semibold text-[#1A2E26] tabular-nums">
                      {formatRupiah(snap.shiftQrisSales)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[#6B7280]">Debit ({snap.shiftDebitOrderCount})</p>
                    <p className="font-semibold text-[#1A2E26] tabular-nums">
                      {formatRupiah(snap.shiftDebitSales)}
                    </p>
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-[#E5E7EB] bg-[#F8FAF9] p-3.5 space-y-1.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-bold uppercase tracking-wide text-[#1A2E26]">
                    Laporan Keuangan Harian
                  </span>
                  <span className="font-mono text-[11px] text-[#6B7280]">{snap.dailyDateKey}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#6B7280]">Penjualan Hari Ini ({snap.dailyOrderCount})</span>
                  <span className="font-semibold text-[#1A2E26] tabular-nums">
                    {formatRupiah(snap.dailyTotalSales)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#6B7280]">Pemasukan Non-Kasir</span>
                  <span className="font-semibold text-[#109A58] tabular-nums">
                    +{formatRupiah(snap.dailyNonSalesIncome)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#6B7280]">Pengeluaran Hari Ini</span>
                  <span className="font-semibold text-[#DC2626] tabular-nums">
                    -{formatRupiah(snap.dailyTotalExpenses)}
                  </span>
                </div>
                <div className="flex justify-between border-t border-[#E5E7EB] pt-1.5 font-bold text-[#1A2E26]">
                  <span>Arus Kas Bersih Harian</span>
                  <span
                    className={`tabular-nums ${
                      snap.dailyNetCashFlow < 0 ? 'text-[#DC2626]' : 'text-[#109A58]'
                    }`}
                  >
                    {formatRupiah(snap.dailyNetCashFlow)}
                  </span>
                </div>
              </div>
            </div>

            {/* Cash Reconciliation Block */}
            <div
              className={`rounded-2xl border p-4 space-y-3.5 ${
                recon.requiresCashCount
                  ? 'border-[#109A58]/40 bg-[#F8FDFB]'
                  : 'border-[#E5E7EB] bg-[#FFFFFF]'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Banknote className="h-4 w-4 text-[#109A58]" />
                  <h3 className="text-sm font-bold text-[#1A2E26]">
                    Perhitungan &amp; Rekonsiliasi Kas Tunai
                  </h3>
                </div>
                {recon.requiresCashCount ? (
                  <span
                    data-testid="cash-count-required-badge"
                    className="inline-flex items-center gap-1 rounded-full bg-[#FEF3C7] px-2.5 py-0.5 text-[11px] font-bold text-[#92400E]"
                  >
                    <AlertTriangle className="h-3 w-3" />
                    <span>Wajib Hitung Tunai</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center rounded-full bg-[#F3F4F6] px-2.5 py-0.5 text-[11px] font-semibold text-[#4B5563]">
                    Opsional (Belum Ada Mutasi Tunai)
                  </span>
                )}
              </div>

              <div className="grid grid-cols-3 gap-2 rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] p-3 text-xs">
                <div>
                  <p className="text-[#6B7280]">Modal Awal</p>
                  <p className="mt-0.5 font-bold text-[#1A2E26] tabular-nums">
                    {formatRupiah(recon.openingCash)}
                  </p>
                </div>
                <div>
                  <p className="text-[#6B7280]">Penjualan Tunai</p>
                  <p className="mt-0.5 font-bold text-[#109A58] tabular-nums">
                    +{formatRupiah(recon.systemCashSales)}
                  </p>
                </div>
                <div>
                  <p className="text-[#6B7280]">Seharusnya di Laci</p>
                  <p
                    data-testid="expected-cash-total"
                    className="mt-0.5 font-bold text-[#1A2E26] tabular-nums"
                  >
                    {formatRupiah(recon.expectedCashTotal)}
                  </p>
                </div>
              </div>

              {(recon.cashIncome > 0 || recon.cashExpenses > 0) && (
                <div className="space-y-1 rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] px-3 py-2 text-xs">
                  {recon.cashIncome > 0 && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[#6B7280]">Pemasukan Tunai Lain</span>
                      <span className="font-semibold text-[#109A58] tabular-nums">
                        +{formatRupiah(recon.cashIncome)}
                      </span>
                    </div>
                  )}
                  {recon.cashExpenses > 0 && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[#6B7280]">Pengeluaran Tunai (Petty Cash)</span>
                      <span className="font-semibold text-[#DC2626] tabular-nums">
                        -{formatRupiah(recon.cashExpenses)}
                      </span>
                    </div>
                  )}
                  <p className="pt-0.5 text-[10.5px] leading-snug text-[#6B7280]">
                    Pengeluaran tunai mencakup petty cash dan pembelian tunai bersumber dana
                    Kas Cafe pada jam shift ini.
                  </p>
                </div>
              )}

              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <label
                    htmlFor="counted-cash-input"
                    className="text-xs font-semibold text-[#1A2E26]"
                  >
                    Jumlah Uang Tunai Fisik di Laci (Rp){' '}
                    {recon.requiresCashCount && <span className="text-[#DC2626]">*</span>}
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowDenomCalc((prev) => !prev)}
                    aria-expanded={showDenomCalc}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#109A58] hover:underline"
                  >
                    <Calculator className="h-3.5 w-3.5" />
                    <span>Hitung Pecahan</span>
                    {showDenomCalc ? (
                      <ChevronUp className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>

                <div className="relative">
                  <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-xs font-semibold text-[#6B7280]">
                    Rp
                  </span>
                  <input
                    id="counted-cash-input"
                    data-testid="counted-cash-input"
                    type="text"
                    inputMode="numeric"
                    value={countedCashRaw}
                    onChange={(e) => {
                      setCountedCashRaw(e.target.value.replace(/\D/g, ''));
                      setErrorMsg(null);
                    }}
                    placeholder={
                      recon.requiresCashCount
                        ? 'Hitung uang fisik lalu masukkan nominalnya...'
                        : 'Kosongkan bila tidak perlu hitung tunai'
                    }
                    className="h-11 w-full rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] pl-10 pr-3 text-sm font-bold text-[#1A2E26] tabular-nums focus:border-[#109A58] focus:outline-none"
                  />
                </div>
              </div>

              {/* Optional IDR Denomination Calculator */}
              {showDenomCalc && (
                <div className="rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] p-3">
                  <p className="mb-2 text-[11px] font-semibold text-[#6B7280]">
                    Masukkan jumlah lembar/koin per pecahan (total otomatis terisi):
                  </p>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {IDR_CASH_DENOMINATIONS.map((denom) => (
                      <div
                        key={denom}
                        className="flex flex-col rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] px-2.5 py-1.5"
                      >
                        <label
                          htmlFor={`denom-${denom}`}
                          className="text-[11px] font-semibold text-[#4B5563] tabular-nums"
                        >
                          {formatRupiah(denom)}
                        </label>
                        <input
                          id={`denom-${denom}`}
                          type="number"
                          min={0}
                          value={denomCounts[denom] ?? ''}
                          onChange={(e) => handleDenomChange(denom, e.target.value)}
                          placeholder="0"
                          className="mt-1 h-8 w-full rounded-md border border-[#E5E7EB] bg-[#FFFFFF] px-2 text-xs font-bold text-[#1A2E26] tabular-nums focus:border-[#109A58] focus:outline-none"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Live Reconciliation Status */}
              {parsedCountedCash !== null && (
                <div
                  data-testid="cash-reconciliation-result"
                  className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-semibold ${
                    recon.status === 'matched'
                      ? 'border-[#109A58]/30 bg-[#E6F5EE] text-[#109A58]'
                      : recon.status === 'over'
                        ? 'border-[#F59E0B]/40 bg-[#FFFBEB] text-[#B45309]'
                        : 'border-[#FCA5A5] bg-[#FEF2F2] text-[#DC2626]'
                  }`}
                >
                  <span>Penyesuaian Sistem (Fisik vs Sistem):</span>
                  <span className="text-sm font-bold tabular-nums">
                    {getCashReconciliationLabel(recon.status, recon.discrepancy ?? 0)}
                  </span>
                </div>
              )}

              {recon.requiresCashCount && parsedCountedCash === null && (
                <p className="text-xs font-medium text-[#B45309]">
                  Terdapat {snap.shiftCashOrderCount} transaksi Tunai ({formatRupiah(snap.shiftCashSales)}) pada shift ini. Hitung uang tunai fisik di laci agar sistem dapat menyesuaikan selisih sebelum mencetak laporan.
                </p>
              )}
            </div>

            {/* Notes */}
            <div>
              <label
                htmlFor="end-shift-notes"
                className="mb-1.5 block text-xs font-semibold text-[#1A2E26]"
              >
                Catatan Tutup Shift (Opsional)
              </label>
              <textarea
                id="end-shift-notes"
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Contoh: Penjelasan jika ada selisih kas atau serah terima shift berikutnya..."
                className="w-full rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] px-3 py-2 text-sm text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
              />
            </div>

            {errorMsg && (
              <div
                role="alert"
                className="rounded-xl border border-[#FCA5A5] bg-[#FEF2F2] px-3.5 py-2.5 text-xs font-semibold text-[#DC2626]"
              >
                {errorMsg}
              </div>
            )}
          </form>

          {/* Footer */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E5E7EB] bg-[#FFFFFF] px-5 py-3.5">
            <button
              type="button"
              onClick={onClose}
              className="h-10 rounded-full border border-[#E5E7EB] bg-[#FFFFFF] px-4 text-xs font-semibold text-[#4B5563] hover:bg-[#F4F6F5]"
            >
              Batal
            </button>
            <button
              type="submit"
              form="end-shift-form"
              data-testid="confirm-end-shift-btn"
              disabled={!recon.isValidToClose}
              className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[#DC2626] px-5 text-xs font-semibold text-white transition-colors hover:bg-[#B91C1C] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Printer className="h-3.5 w-3.5" />
              <span>Akhiri Shift &amp; Cetak Laporan</span>
            </button>
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}

// ---------------------------------------------------------------------------
// 3. ShiftHistoryModal — Riwayat Shift & Cetak Ulang Laporan Shift
// ---------------------------------------------------------------------------

interface ShiftHistoryModalProps {
  isOpen: boolean;
  shifts: CashierShiftRecord[];
  orders: OrderRecord[];
  purchases: PurchaseRecord[];
  financeIncomes: FinanceIncomeRecord[];
  pettyCashTransactions: PettyCashTransaction[];
  settings: StoreSettings;
  onClose: () => void;
}

export function ShiftHistoryModal({
  isOpen,
  shifts,
  orders,
  purchases,
  financeIncomes,
  pettyCashTransactions,
  settings,
  onClose,
}: ShiftHistoryModalProps) {
  const [selectedShiftId, setSelectedShiftId] = useState<string | null>(null);
  const [printing, setPrinting] = useState<boolean>(false);
  const [printMsg, setPrintMsg] = useState<string | null>(null);

  // Recompute old closed shifts on display so reports saved before the petty
  // cash fix show the corrected "Kas Seharusnya" and status. Stored rows are
  // left untouched; only the printed/displayed copy is corrected.
  const closedShifts = useMemo(
    () =>
      shifts
        .filter((s) => s.status === 'closed')
        .map((shift) =>
          recomputeShiftCashReconciliation({
            shift,
            orders,
            purchases,
            financeIncomes,
            pettyCashTransactions,
          })
        ),
    [shifts, orders, purchases, financeIncomes, pettyCashTransactions]
  );

  const selectedShift = useMemo(
    () => closedShifts.find((s) => s.id === selectedShiftId) ?? null,
    [closedShifts, selectedShiftId]
  );

  useEffect(() => {
    if (!isOpen) {
      setSelectedShiftId(null);
      setPrintMsg(null);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handlePrintSelected = async () => {
    if (!selectedShift) return;
    setPrinting(true);
    setPrintMsg(null);
    try {
      const res = await printShiftReportReceipt(settings, selectedShift);
      setPrintMsg(res.message);
    } catch (err) {
      setPrintMsg(err instanceof Error ? err.message : 'Gagal mencetak laporan shift.');
    } finally {
      setPrinting(false);
    }
  };

  return (
    <ModalPortal>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-[#1A2E26]/45 p-4 backdrop-blur-[1px]"
        onClick={onClose}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="shift-history-title"
          data-testid="shift-history-modal"
          onClick={(e) => e.stopPropagation()}
          className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] shadow-xl"
        >
          <div className="flex items-center justify-between border-b border-[#E5E7EB] px-5 py-4">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#E6F5EE] text-[#109A58]">
                <History className="h-4 w-4" />
              </div>
              <div>
                <h2 id="shift-history-title" className="text-base font-bold text-[#1A2E26]">
                  Riwayat Shift Kasir
                </h2>
                <p className="text-xs text-[#6B7280]">
                  {closedShifts.length} laporan tutup shift tersimpan
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup riwayat shift"
              className="flex h-8 w-8 items-center justify-center rounded-full text-[#6B7280] hover:bg-[#F4F6F5] hover:text-[#1A2E26]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="overflow-y-auto p-5">
            {selectedShift ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedShiftId(null);
                      setPrintMsg(null);
                    }}
                    className="text-xs font-semibold text-[#109A58] hover:underline"
                  >
                    &larr; Kembali ke daftar shift
                  </button>
                  <button
                    type="button"
                    disabled={printing}
                    onClick={() => void handlePrintSelected()}
                    className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#109A58] px-4 text-xs font-semibold text-white hover:bg-[#0D8A4E] disabled:opacity-50"
                  >
                    <Printer className="h-3.5 w-3.5" />
                    <span>{printing ? 'Mencetak...' : 'Cetak Struk Laporan'}</span>
                  </button>
                </div>

                {printMsg && (
                  <p className="rounded-xl border border-[#109A58]/30 bg-[#E6F5EE] px-3.5 py-2 text-xs font-medium text-[#109A58]">
                    {printMsg}
                  </p>
                )}

                <div className="rounded-2xl bg-[#F4F6F5] p-4">
                  <PrintableShiftReportReceipt
                    settings={settings}
                    shift={selectedShift}
                  />
                </div>

                <PrintTargetPortal>
                  <PrintableShiftReportReceipt
                    settings={settings}
                    shift={selectedShift}
                    isPrintTarget={true}
                  />
                </PrintTargetPortal>
              </div>
            ) : closedShifts.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 text-center">
                <Wallet className="h-10 w-10 text-[#9CA3AF]" />
                <p className="mt-3 text-sm font-semibold text-[#1A2E26]">
                  Belum ada riwayat tutup shift
                </p>
                <p className="mt-1 text-xs text-[#6B7280]">
                  Laporan shift akan otomatis tersimpan setiap kali kasir mengakhiri shift penjualan.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {closedShifts.map((shift) => {
                  const snap = shift.summary;
                  const reconColor =
                    shift.cash_reconciliation_status === 'short'
                      ? 'bg-[#FEF2F2] text-[#DC2626] border-[#FCA5A5]'
                      : shift.cash_reconciliation_status === 'over'
                        ? 'bg-[#FFFBEB] text-[#B45309] border-[#FCD34D]'
                        : 'bg-[#E6F5EE] text-[#109A58] border-[#109A58]/30';
                  return (
                    <div
                      key={shift.id}
                      data-testid={`shift-history-row-${shift.shift_number}`}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] p-3.5 hover:border-[#109A58]/40"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-bold text-[#1A2E26]">
                            {shift.shift_number}
                          </span>
                          <span className="text-xs font-semibold text-[#4B5563]">
                            {shift.shift_label} · {shift.cashier_name}
                          </span>
                        </div>
                        <p className="flex items-center gap-1.5 text-[11px] text-[#6B7280] tabular-nums">
                          <Clock className="h-3 w-3 shrink-0" />
                          <span>
                            {formatDateTime(shift.started_at)} —{' '}
                            {formatDateTime(shift.ended_at ?? shift.started_at)}
                          </span>
                        </p>
                        <div className="flex flex-wrap items-center gap-2 pt-0.5 text-xs">
                          <span className="font-bold text-[#1A2E26] tabular-nums">
                            Penjualan: {formatRupiah(snap?.shiftTotalSales ?? 0)} (
                            {snap?.shiftOrderCount ?? 0} trx)
                          </span>
                          <span
                            className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10.5px] font-semibold ${reconColor}`}
                          >
                            {getCashReconciliationLabel(
                              shift.cash_reconciliation_status,
                              shift.cash_discrepancy
                            )}
                          </span>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => setSelectedShiftId(shift.id)}
                        className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-[#E5E7EB] bg-[#F4F6F5] px-3.5 text-xs font-semibold text-[#1A2E26] hover:border-[#109A58] hover:bg-[#E6F5EE] hover:text-[#109A58]"
                      >
                        <ReceiptText className="h-3.5 w-3.5" />
                        <span>Lihat &amp; Cetak</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}
