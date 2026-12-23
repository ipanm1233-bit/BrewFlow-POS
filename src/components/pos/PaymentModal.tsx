import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  CloudOff,
  CreditCard,
  MessageSquare,
  PackageCheck,
  Printer,
  QrCode,
  ReceiptText,
  RefreshCw,
  X,
} from 'lucide-react';
import { PrintableReceipt } from '../common/PrintableReceipt';
import { PrintTargetPortal } from '../common/PrintTargetPortal';
import { ModalPortal } from '../common/ModalPortal';
import type { CreateOrderResult } from '../../context/StoreContext';
import { printOrderReceipt } from '../../services/thermalPrinterService';
import type { Customer, PaymentMethod, StoreSettings } from '../../types';
import { formatRupiah } from '../../utils/format';
import type { CartSummary } from '../../utils/posCalculations';

interface PaymentModalProps {
  isOpen: boolean;
  orderNumber: string;
  summary: CartSummary;
  customer: Customer | null;
  employeeBillingNotice?: string | null;
  settings: StoreSettings;
  onClose: () => void;
  onConfirm: (
    paymentMethod: PaymentMethod,
    options?: { forceOfflineQueue?: boolean }
  ) => Promise<CreateOrderResult | null>;
}

const PAYMENT_METHODS: Array<{
  id: PaymentMethod;
  label: string;
  subtitle: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'qris', label: 'QRIS', subtitle: 'E-Wallet / Mobile Banking', icon: QrCode },
  { id: 'cash', label: 'Tunai', subtitle: 'Pembayaran Cash', icon: Banknote },
  { id: 'debit', label: 'Debit', subtitle: 'Kartu EDC Bank', icon: CreditCard },
];

export function PaymentModal({
  isOpen,
  orderNumber,
  summary,
  customer,
  employeeBillingNotice,
  settings,
  onClose,
  onConfirm,
}: PaymentModalProps) {
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('qris');
  const [cashReceived, setCashReceived] = useState<string>(String(summary.totalAmount));
  const [debitRef, setDebitRef] = useState<string>('');
  const [processing, setProcessing] = useState(false);
  const [completedResult, setCompletedResult] = useState<CreateOrderResult | null>(null);
  const [syncFailureResult, setSyncFailureResult] = useState<CreateOrderResult | null>(null);
  const [confirmedCashReceived, setConfirmedCashReceived] = useState<number>(0);
  const [confirmedCashChange, setConfirmedCashChange] = useState<number>(0);
  const [showReceiptPreview, setShowReceiptPreview] = useState<boolean>(false);
  const [printingReceipt, setPrintingReceipt] = useState<boolean>(false);
  const [printFeedback, setPrintFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (isOpen && !completedResult) {
      setCashReceived(String(summary.totalAmount));
    }
  }, [isOpen, summary.totalAmount, completedResult]);

  if (!isOpen) return null;

  const numericCash = Number(cashReceived.replace(/\D/g, '')) || 0;
  const cashChange = numericCash - summary.totalAmount;
  const canSubmitCash = paymentMethod !== 'cash' || numericCash >= summary.totalAmount;

  const quickCashOptions = [
    { label: 'Uang Pas', value: summary.totalAmount },
    { label: 'Rp 50.000', value: 50000 },
    { label: 'Rp 100.000', value: 100000 },
    { label: 'Rp 200.000', value: 200000 },
  ];

  const triggerReceiptPrint = async (
    result: CreateOrderResult,
    received: number,
    change: number
  ) => {
    setPrintingReceipt(true);
    const res = await printOrderReceipt(settings, result.order, {
      cashReceived: received,
      cashChange: change,
      pointsEarned: result.pointsEarned,
    });
    setPrintingReceipt(false);
    setPrintFeedback({ ok: res.ok, text: res.message });
  };

  const handleConfirm = async (options?: { forceOfflineQueue?: boolean }) => {
    if (!canSubmitCash || processing) return;
    const receivedSnapshot = paymentMethod === 'cash' ? numericCash : summary.totalAmount;
    const changeSnapshot =
      paymentMethod === 'cash' ? Math.max(0, numericCash - summary.totalAmount) : 0;
    setProcessing(true);
    setSyncFailureResult(null);
    const result = await onConfirm(paymentMethod, options);
    setProcessing(false);
    if (result) {
      if (!result.syncStatus.synced && !result.syncStatus.queuedOffline) {
        setSyncFailureResult(result);
        return;
      }
      setConfirmedCashReceived(receivedSnapshot);
      setConfirmedCashChange(changeSnapshot);
      setCompletedResult(result);
      setShowReceiptPreview(false);
      setPrintFeedback(null);

      if (settings.printerAutoPrintAfterPayment) {
        void triggerReceiptPrint(result, receivedSnapshot, changeSnapshot);
      }
    }
  };

  const handleCloseAll = () => {
    setCompletedResult(null);
    setSyncFailureResult(null);
    setConfirmedCashReceived(0);
    setConfirmedCashChange(0);
    setShowReceiptPreview(false);
    setPrintFeedback(null);
    setDebitRef('');
    onClose();
  };

  const isCompletedOfflineQueue = Boolean(completedResult?.syncStatus.queuedOffline);

  return (
    <ModalPortal>
      <div
        data-testid="payment-modal"
        className="fixed inset-0 z-[60] flex items-end justify-center bg-[#1A2E26]/45 p-0 backdrop-blur-[1px] sm:items-center sm:p-4"
        role="dialog"
        aria-modal="true"
        aria-label="Modal Pembayaran Pesanan"
      >
      <div className="flex max-h-[92dvh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl border border-[#E5E7EB] bg-[#FFFFFF] shadow-xl sm:rounded-2xl">
        {/* Header (Pinned Top) */}
        <div className="flex shrink-0 items-center justify-between border-b border-[#E5E7EB] px-5 py-3.5 sm:px-6 sm:py-4">
          <div>
            <h3 className="text-base font-semibold text-[#1A2E26]">
              {completedResult
                ? isCompletedOfflineQueue
                  ? 'Tersimpan (Antrean Offline)'
                  : 'Pembayaran Berhasil'
                : 'Proses Pembayaran'}
            </h3>
            <p className="mt-0.5 font-mono text-xs text-[#6B7280]">
              {completedResult ? completedResult.order.order_number : orderNumber}
            </p>
          </div>
          <button
            type="button"
            onClick={handleCloseAll}
            aria-label="Tutup modal pembayaran"
            className="rounded-lg p-1.5 text-[#6B7280] transition-colors hover:bg-[#F4F6F5] hover:text-[#1A2E26]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Post-payment Digital Receipt Summary */}
        {completedResult ? (
          <>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-5 [-webkit-overflow-scrolling:touch] sm:p-6">
              <div className="flex flex-col items-center text-center">
                <div
                  className={`flex h-12 w-12 items-center justify-center rounded-full ${
                    isCompletedOfflineQueue
                      ? 'bg-[#FFFBEB] text-[#D97706]'
                      : 'bg-[#E6F5EE] text-[#109A58]'
                  }`}
                >
                  {isCompletedOfflineQueue ? (
                    <CloudOff className="h-6 w-6" />
                  ) : (
                    <CheckCircle2 className="h-6 w-6" />
                  )}
                </div>
                <p className="mt-3 text-lg font-bold text-[#1A2E26] tabular-nums">
                  {formatRupiah(completedResult.order.total_amount)}
                </p>
                <p className="mt-0.5 text-xs text-[#6B7280]">
                  Metode:{' '}
                  {completedResult.order.payment_method === 'qris'
                    ? 'QRIS'
                    : completedResult.order.payment_method === 'debit'
                      ? 'Kartu Debit'
                      : 'Tunai'}
                  {completedResult.order.payment_method === 'cash' && confirmedCashChange > 0
                    ? ` · Kembalian ${formatRupiah(confirmedCashChange)}`
                    : ''}
                </p>
              </div>

              <div className="mt-5 space-y-2.5 rounded-xl border border-[#E5E7EB] bg-[#F4F6F5] p-4 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-[#6B7280]">
                    <ReceiptText
                      className={`h-3.5 w-3.5 ${
                        isCompletedOfflineQueue ? 'text-[#D97706]' : 'text-[#109A58]'
                      }`}
                    />
                    Status Transaksi
                  </span>
                  <span
                    data-testid="payment-sync-status"
                    className={`font-semibold ${
                      isCompletedOfflineQueue ? 'text-[#B45309]' : 'text-[#109A58]'
                    }`}
                  >
                    {isCompletedOfflineQueue
                      ? 'Tersimpan di Antrean Offline'
                      : completedResult.syncStatus.mode === 'supabase' &&
                          completedResult.syncStatus.synced
                        ? 'Tersimpan (Supabase)'
                        : 'Tersimpan (Mode Lokal)'}
                  </span>
                </div>

                {isCompletedOfflineQueue && (
                  <p className="rounded-lg border border-[#F59E0B]/30 bg-[#FFFBEB] px-2.5 py-2 text-[11px] leading-relaxed text-[#92400E]">
                    Transaksi disimpan aman di perangkat ini dan akan otomatis dikirim ke Supabase
                    begitu koneksi internet kembali normal.
                  </p>
                )}

                {completedResult.order.voucher_code &&
                  (completedResult.order.voucher_discount_amount ?? 0) > 0 && (
                    <div className="flex items-center justify-between">
                      <span className="text-[#6B7280]">
                        Voucher ({completedResult.order.voucher_code})
                      </span>
                      <span className="font-semibold text-[#109A58] tabular-nums">
                        -{formatRupiah(completedResult.order.voucher_discount_amount ?? 0)}
                      </span>
                    </div>
                  )}

                {completedResult.pointsEarned > 0 && completedResult.order.customer_name && (
                  <div className="flex items-center justify-between">
                    <span className="text-[#6B7280]">
                      Poin Member ({completedResult.order.customer_name})
                    </span>
                    <span className="font-semibold text-[#109A58] tabular-nums">
                      +{completedResult.pointsEarned} poin
                    </span>
                  </div>
                )}

                {completedResult.whatsappReceiptLog && (
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-[#6B7280]">
                      <MessageSquare className="h-3.5 w-3.5 text-[#109A58]" />
                      Struk WhatsApp Member
                    </span>
                    <span
                      className={`font-semibold ${
                        completedResult.whatsappReceiptLog.status === 'sent'
                          ? 'text-[#109A58]'
                          : 'text-[#EF4444]'
                      }`}
                    >
                      {completedResult.whatsappReceiptLog.status === 'sent'
                        ? 'Terkirim Otomatis'
                        : 'Gagal Kirim'}
                    </span>
                  </div>
                )}

                {completedResult.deductions.length > 0 && (
                  <div className="border-t border-[#E5E7EB] pt-2.5">
                    <p className="flex items-center gap-1.5 font-semibold text-[#1A2E26]">
                      <PackageCheck className="h-3.5 w-3.5 text-[#109A58]" />
                      Pengurangan Stok Otomatis (Resep BOM)
                    </p>
                    <ul className="mt-1.5 space-y-1 text-[11px] text-[#6B7280]">
                      {completedResult.deductions.slice(0, 4).map((d) => (
                        <li key={d.inventoryItemId} className="flex justify-between tabular-nums">
                          <span className="truncate pr-2">{d.itemName}</span>
                          <span className="shrink-0 font-medium text-[#1A2E26]">
                            -{d.quantityDeducted} {d.unit}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              {printFeedback && (
                <div
                  role="status"
                  className={`mt-3 rounded-xl border px-3 py-2 text-[11px] ${
                    printFeedback.ok
                      ? 'border-[#109A58]/30 bg-[#E6F5EE] text-[#109A58]'
                      : 'border-[#F59E0B]/40 bg-[#FFFBEB] text-[#B45309]'
                  }`}
                >
                  <p>{printFeedback.text}</p>
                  {!printFeedback.ok && (
                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="mt-1 font-semibold underline"
                    >
                      Cetak via Driver Browser Sekarang
                    </button>
                  )}
                </div>
              )}

              {/* Visible receipt preview (print target lives in PrintTargetPortal below) */}
              {showReceiptPreview && (
                <div className="mt-4 max-h-72 overflow-y-auto rounded-xl bg-[#F4F6F5] p-3">
                  <PrintableReceipt
                    settings={settings}
                    order={completedResult.order}
                    cashReceived={confirmedCashReceived}
                    cashChange={confirmedCashChange}
                    pointsEarned={completedResult.pointsEarned}
                  />
                </div>
              )}

              <div className="mt-4 flex items-center justify-center">
                <button
                  type="button"
                  onClick={() => setShowReceiptPreview((prev) => !prev)}
                  className="text-xs font-semibold text-[#109A58] hover:underline"
                >
                  {showReceiptPreview ? 'Sembunyikan Preview Struk' : 'Lihat Preview Struk Thermal'}
                </button>
              </div>
            </div>

            {/* Print-only receipt portaled to document.body so modal overflow/backdrop-filter never clips it */}
            <PrintTargetPortal>
              <PrintableReceipt
                settings={settings}
                order={completedResult.order}
                cashReceived={confirmedCashReceived}
                cashChange={confirmedCashChange}
                pointsEarned={completedResult.pointsEarned}
                isPrintTarget
              />
            </PrintTargetPortal>

            {/* Pinned Post-Payment Action Footer */}
            <div className="flex shrink-0 items-center gap-2.5 border-t border-[#E5E7EB] bg-[#FFFFFF] px-5 pt-3 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:px-6 sm:py-4">
              <button
                type="button"
                disabled={printingReceipt}
                onClick={() =>
                  void triggerReceiptPrint(
                    completedResult,
                    confirmedCashReceived,
                    confirmedCashChange
                  )
                }
                className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-full bg-[#E6F5EE] text-sm font-semibold text-[#109A58] transition-colors hover:bg-[#D5EFE2] disabled:opacity-50"
              >
                <Printer className="h-4 w-4" />
                <span>{printingReceipt ? 'Mencetak...' : 'Cetak Struk'}</span>
              </button>
              <button
                type="button"
                data-testid="payment-new-transaction-btn"
                onClick={handleCloseAll}
                className="flex h-11 flex-1 items-center justify-center rounded-full bg-[#109A58] text-sm font-semibold text-white transition-colors hover:bg-[#0D8A4E]"
              >
                Transaksi Baru
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-5 [-webkit-overflow-scrolling:touch] sm:p-6">
              {employeeBillingNotice && (
                <div
                  data-testid="payment-employee-excess-notice"
                  className="mb-3 rounded-xl border border-[#F59E0B]/40 bg-[#FFFBEB] px-3.5 py-2.5 text-xs font-medium text-[#92400E]"
                >
                  {employeeBillingNotice}
                </div>
              )}

              {/* Total Tagihan Card */}
              <div className="rounded-xl border border-[#E5E7EB] bg-[#F4F6F5] p-4">
                <div className="flex items-center justify-between text-xs text-[#6B7280]">
                  <span>Subtotal ({summary.itemCount} item)</span>
                  <span className="tabular-nums">{formatRupiah(summary.subtotal)}</span>
                </div>
                {summary.memberDiscountAmount > 0 && (
                  <div className="mt-1 flex items-center justify-between text-xs font-medium text-[#EF4444]">
                    <span>Diskon Member {customer?.tier}</span>
                    <span className="tabular-nums">
                      -{formatRupiah(summary.memberDiscountAmount)}
                    </span>
                  </div>
                )}
                {summary.voucherDiscountAmount > 0 && (
                  <div className="mt-1 flex items-center justify-between text-xs font-medium text-[#109A58]">
                    <span>Voucher {summary.voucherCode || 'Promo'}</span>
                    <span className="tabular-nums">
                      -{formatRupiah(summary.voucherDiscountAmount)}
                    </span>
                  </div>
                )}
                {summary.memberDiscountAmount === 0 &&
                  summary.voucherDiscountAmount === 0 &&
                  summary.discountAmount > 0 && (
                    <div className="mt-1 flex items-center justify-between text-xs font-medium text-[#EF4444]">
                      <span>Diskon</span>
                      <span className="tabular-nums">-{formatRupiah(summary.discountAmount)}</span>
                    </div>
                  )}
                {settings.taxEnabled && (
                  <div className="mt-1 flex items-center justify-between text-xs text-[#6B7280]">
                    <span>
                      {settings.taxLabel || 'Pajak'} ({settings.taxPercent}%)
                    </span>
                    <span className="tabular-nums">{formatRupiah(summary.taxAmount)}</span>
                  </div>
                )}
                <div className="mt-2.5 flex items-baseline justify-between border-t border-dashed border-[#D1D5DB] pt-2.5">
                  <span className="text-xs font-semibold text-[#1A2E26]">Total Tagihan</span>
                  <span className="text-2xl font-bold text-[#1A2E26] tabular-nums">
                    {formatRupiah(summary.totalAmount)}
                  </span>
                </div>
              </div>

              {/* Metode Pembayaran */}
              <div className="mt-4">
                <p className="text-xs font-semibold text-[#1A2E26]">Pilih Metode Pembayaran</p>
                <div className="mt-2 grid grid-cols-3 gap-2.5">
                  {PAYMENT_METHODS.map((method) => {
                    const Icon = method.icon;
                    const active = paymentMethod === method.id;
                    return (
                      <button
                        key={method.id}
                        type="button"
                        onClick={() => {
                          setPaymentMethod(method.id);
                          if (method.id === 'cash') {
                            setCashReceived(String(summary.totalAmount));
                          }
                        }}
                        className={`flex flex-col items-center gap-1 rounded-xl border px-2 py-3 text-center transition-colors ${
                          active
                            ? 'border-[#109A58] bg-[#E6F5EE] text-[#109A58]'
                            : 'border-[#E5E7EB] bg-[#FFFFFF] text-[#6B7280] hover:border-[#109A58]/40 hover:text-[#1A2E26]'
                        }`}
                      >
                        <Icon className="h-5 w-5" />
                        <span className="text-xs font-semibold">{method.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Dynamic Payment Method Body */}
              {paymentMethod === 'cash' && (
                <div className="mt-4 space-y-3">
                  <div>
                    <label
                      htmlFor="pos-cash-input"
                      className="block text-xs font-semibold text-[#1A2E26]"
                    >
                      Nominal Uang Diterima (Rp)
                    </label>
                    <input
                      id="pos-cash-input"
                      type="number"
                      min={0}
                      value={cashReceived}
                      onChange={(e) => setCashReceived(e.target.value)}
                      className="mt-1.5 h-10 w-full rounded-xl border border-[#E5E7EB] px-3.5 text-sm font-semibold text-[#1A2E26] tabular-nums focus:border-[#109A58] focus:outline-none"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                    {quickCashOptions.map((opt) => (
                      <button
                        key={opt.label}
                        type="button"
                        onClick={() => setCashReceived(String(opt.value))}
                        className="rounded-lg border border-[#E5E7EB] bg-[#F4F6F5] px-2 py-2 text-[11px] font-semibold text-[#1A2E26] transition-colors hover:border-[#109A58] hover:bg-[#E6F5EE] hover:text-[#109A58] whitespace-nowrap sm:py-1.5"
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center justify-between rounded-xl bg-[#F4F6F5] px-3.5 py-2.5 text-xs">
                    <span className="font-medium text-[#6B7280]">Kembalian</span>
                    <span
                      data-testid="payment-change"
                      className={`text-sm font-bold tabular-nums ${
                        cashChange < 0 ? 'text-[#EF4444]' : 'text-[#109A58]'
                      }`}
                    >
                      {cashChange < 0
                        ? `Kurang ${formatRupiah(Math.abs(cashChange))}`
                        : formatRupiah(cashChange)}
                    </span>
                  </div>
                </div>
              )}

              {paymentMethod === 'qris' && (
                <div className="mt-4 flex items-center gap-4 rounded-xl border border-[#E5E7EB] bg-[#F4F6F5] p-4">
                  <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] text-[#1A2E26]">
                    <QrCode className="h-10 w-10 text-[#1A2E26]" strokeWidth={1.6} />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[#1A2E26]">QRIS</p>
                    <p className="mt-0.5 text-[11px] text-[#6B7280]">
                      Pindai QRIS lalu konfirmasi pembayaran.
                    </p>
                  </div>
                </div>
              )}

              {paymentMethod === 'debit' && (
                <div className="mt-4">
                  <label
                    htmlFor="pos-debit-ref"
                    className="block text-xs font-semibold text-[#1A2E26]"
                  >
                    No. Approval / 4 Digit Terakhir Kartu (Opsional)
                  </label>
                  <input
                    id="pos-debit-ref"
                    type="text"
                    value={debitRef}
                    onChange={(e) => setDebitRef(e.target.value)}
                    placeholder="Misal: 4821 / EDC-BCA"
                    className="mt-1.5 h-10 w-full rounded-xl border border-[#E5E7EB] px-3.5 text-xs text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                  />
                </div>
              )}

              {syncFailureResult && (() => {
                const errText = syncFailureResult.syncStatus.error || '';
                const isStockShortage =
                  errText.includes('INSUFFICIENT_STOCK') ||
                  errText.toLowerCase().includes('stok bahan');
                return (
                  <div
                    role="alert"
                    data-testid="payment-sync-error"
                    className="mt-4 rounded-xl border border-[#FCA5A5] bg-[#FEF2F2] p-3.5 text-xs text-[#991B1B]"
                  >
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#DC2626]" />
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold">
                          {isStockShortage
                            ? 'Stok bahan baku tidak mencukupi'
                            : 'Transaksi belum tersimpan ke server Supabase'}
                        </p>
                        <p className="mt-1 leading-relaxed text-[#7F1D1D]">
                          {errText ||
                            'Terjadi kendala saat menyimpan pesanan. Keranjang dan stok Anda tetap aman.'}
                        </p>
                        {!isStockShortage && (
                          <div className="mt-2.5 flex flex-wrap gap-2">
                            <button
                              type="button"
                              disabled={processing}
                              onClick={() => void handleConfirm()}
                              className="inline-flex items-center gap-1 rounded-full bg-[#DC2626] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#B91C1C] disabled:opacity-50"
                            >
                              <RefreshCw className="h-3 w-3" />
                              <span>Coba Kirim Ulang</span>
                            </button>
                            <button
                              type="button"
                              disabled={processing}
                              onClick={() => void handleConfirm({ forceOfflineQueue: true })}
                              className="inline-flex items-center gap-1 rounded-full border border-[#D97706]/50 bg-[#FFFBEB] px-3 py-1.5 text-[11px] font-semibold text-[#92400E] hover:bg-[#FEF3C7] disabled:opacity-50"
                            >
                              <CloudOff className="h-3 w-3" />
                              <span>Simpan ke Antrean Offline</span>
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })()}
            </div>

            {/* Always-Pinned Footer Action Buttons */}
            <div className="flex shrink-0 items-center gap-2.5 border-t border-[#E5E7EB] bg-[#FFFFFF] px-5 pt-3 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:px-6 sm:py-4">
              <button
                type="button"
                onClick={handleCloseAll}
                className="h-11 flex-1 rounded-full border border-[#E5E7EB] bg-[#FFFFFF] text-sm font-semibold text-[#6B7280] transition-colors hover:text-[#1A2E26]"
              >
                Batal
              </button>
              <button
                type="button"
                data-testid="payment-confirm-btn"
                disabled={!canSubmitCash || processing}
                onClick={() => void handleConfirm()}
                className="h-11 flex-1 rounded-full bg-[#109A58] text-sm font-semibold text-white transition-colors hover:bg-[#0D8A4E] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {processing ? 'Menyimpan...' : 'Konfirmasi Bayar'}
              </button>
            </div>
          </>
        )}
      </div>
      </div>
    </ModalPortal>
  );
}
