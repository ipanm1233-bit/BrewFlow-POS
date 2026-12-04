import React, { useEffect, useState } from 'react';
import {
  Building2,
  CalendarClock,
  CheckCircle2,
  Clock,
  Loader2,
  RotateCcw,
  User,
  Wallet,
  X,
} from 'lucide-react';
import type {
  ExpenseFundingSource,
  ExpensePaymentMethod,
  ExpensePaymentStatus,
  PurchaseRecord,
} from '../../types';
import {
  EXPENSE_FUNDING_SOURCES,
  evaluateTempoDueStatus,
  formatDueDateShort,
  getFundingSourceLabel,
  getPayeeTypeLabel,
  getPaymentStatusLabel,
  resolvePurchasePayeeType,
  resolvePurchasePaymentSource,
  resolvePurchasePaymentStatus,
  resolvePurchasePaymentTerm,
} from '../../utils/expenseTempo';
import { formatDateTime, formatRupiah } from '../../utils/format';
import { ModalPortal } from '../common/ModalPortal';
import { SearchableSelect } from '../common/SearchableSelect';

interface TempoSettlementModalProps {
  purchase: PurchaseRecord;
  defaultPayerName?: string;
  payerSuggestions?: string[];
  onClose: () => void;
  onConfirm: (payload: {
    nextStatus: ExpensePaymentStatus;
    paymentSource: ExpenseFundingSource;
    paidByName?: string;
    settlementMethod?: ExpensePaymentMethod;
    settlementDate?: string;
    settlementNotes?: string;
  }) => Promise<{ ok: boolean; error?: string }>;
}

const PAYMENT_METHOD_OPTIONS: Array<{ id: ExpensePaymentMethod; label: string }> = [
  { id: 'transfer', label: 'Transfer Bank' },
  { id: 'cash', label: 'Tunai / Kas' },
  { id: 'qris', label: 'QRIS' },
  { id: 'debit', label: 'Kartu Debit / EDC' },
];

export const TempoSettlementModal: React.FC<TempoSettlementModalProps> = ({
  purchase,
  defaultPayerName = '',
  payerSuggestions = [],
  onClose,
  onConfirm,
}) => {
  const currentStatus = resolvePurchasePaymentStatus(purchase);
  const currentSource = resolvePurchasePaymentSource(purchase);
  const currentTerm = resolvePurchasePaymentTerm(purchase);
  const payeeType = resolvePurchasePayeeType(purchase);
  const dueEval = evaluateTempoDueStatus(purchase);

  const [targetStatus, setTargetStatus] = useState<ExpensePaymentStatus>(
    currentStatus === 'unpaid' ? 'paid' : 'paid'
  );
  const [paymentSource, setPaymentSource] = useState<ExpenseFundingSource>(currentSource);
  const [paidByName, setPaidByName] = useState<string>(
    purchase.paid_by_name?.trim() || defaultPayerName || ''
  );
  const [settlementMethod, setSettlementMethod] = useState<ExpensePaymentMethod>(
    purchase.settlement_payment_method ?? purchase.payment_method ?? 'transfer'
  );
  const [settlementDate, setSettlementDate] = useState<string>(
    purchase.paid_at
      ? purchase.paid_at.slice(0, 10)
      : new Date().toISOString().slice(0, 10)
  );
  const [settlementNotes, setSettlementNotes] = useState<string>(
    purchase.settlement_notes ?? ''
  );
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const uniqueSuggestions = Array.from(
    new Set(
      [defaultPayerName, ...payerSuggestions]
        .map((n) => n.trim())
        .filter(Boolean)
    )
  ).slice(0, 6);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, saving]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (targetStatus === 'paid' && !paidByName.trim()) {
      setErrorMsg('Isi nama pihak yang membayarkan pengeluaran ini.');
      return;
    }
    setSaving(true);
    setErrorMsg(null);
    const res = await onConfirm({
      nextStatus: targetStatus,
      paymentSource,
      paidByName: paidByName.trim() || undefined,
      settlementMethod: targetStatus === 'paid' ? settlementMethod : undefined,
      settlementDate: targetStatus === 'paid' ? settlementDate : undefined,
      settlementNotes: targetStatus === 'paid' ? settlementNotes.trim() : undefined,
    });
    setSaving(false);
    if (!res.ok) {
      setErrorMsg(res.error ?? 'Gagal memperbarui status pembayaran pengeluaran.');
      return;
    }
    onClose();
  };

  return (
    <ModalPortal>
      <div
        className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
        role="dialog"
        aria-modal="true"
        aria-labelledby="tempo-settlement-title"
        data-testid="tempo-settlement-modal"
      >
        <form
          onSubmit={handleSubmit}
          className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-[#E5E7EB] bg-white shadow-2xl"
        >
          {/* Header */}
          <div className="flex items-start justify-between gap-3 border-b border-[#E5E7EB] px-5 py-4">
            <div className="min-w-0">
              <h3
                id="tempo-settlement-title"
                className="text-base font-bold text-[#1A2E26]"
              >
                Status, Pembayar &amp; Sumber Dana
              </h3>
              <p className="mt-0.5 text-xs text-[#6B7280]">
                Invoice{' '}
                <span className="font-mono font-semibold text-[#1A2E26]">
                  {purchase.invoice_number}
                </span>{' '}
                · dicatat {formatDateTime(purchase.purchase_date)}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              aria-label="Tutup modal status pembayaran"
              className="rounded-lg p-1.5 text-[#6B7280] transition-colors hover:bg-[#F4F6F5] hover:text-[#1A2E26] disabled:opacity-50"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Body */}
          <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
            {/* Summary Strip */}
            <div className="rounded-xl border border-[#E5E7EB] bg-[#F8FAF9] p-3.5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#6B7280]">
                    {payeeType === 'individual' ? (
                      <User className="h-3.5 w-3.5 text-[#109A58]" />
                    ) : (
                      <Building2 className="h-3.5 w-3.5 text-[#109A58]" />
                    )}
                    <span>{getPayeeTypeLabel(payeeType)}</span>
                  </div>
                  <p className="mt-0.5 truncate text-sm font-bold text-[#1A2E26]">
                    {purchase.supplier_name}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-[11px] font-medium text-[#6B7280]">Total Pengeluaran</p>
                  <p className="text-lg font-extrabold tabular-nums text-[#1A2E26]">
                    {formatRupiah(purchase.total_cost)}
                  </p>
                </div>
              </div>

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#E5E7EB] pt-2.5 text-xs">
                <span className="inline-flex items-center gap-1.5 text-[#4B5563]">
                  <Wallet className="h-3.5 w-3.5 text-[#6B7280]" />
                  <span>
                    Sumber saat ini:{' '}
                    <strong className="text-[#1A2E26]">{getFundingSourceLabel(currentSource)}</strong>
                  </span>
                </span>
                <span
                  className={`font-semibold ${
                    currentStatus === 'paid' ? 'text-[#109A58]' : 'text-[#D97706]'
                  }`}
                >
                  {getPaymentStatusLabel(currentStatus)}
                </span>
              </div>

              {currentTerm === 'tempo' && purchase.due_date && (
                <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-[#4B5563]">
                  <CalendarClock className="h-3.5 w-3.5 text-[#6B7280]" />
                  <span>
                    Jatuh tempo:{' '}
                    <strong className="text-[#1A2E26]">
                      {formatDueDateShort(purchase.due_date)}
                    </strong>
                    {currentStatus === 'unpaid' ? (
                      <span
                        className={`ml-1.5 font-semibold ${
                          dueEval.state === 'overdue'
                            ? 'text-[#DC2626]'
                            : dueEval.state === 'due_soon'
                              ? 'text-[#D97706]'
                              : 'text-[#6B7280]'
                        }`}
                      >
                        ({dueEval.label})
                      </span>
                    ) : null}
                  </span>
                </div>
              )}

              {currentStatus === 'paid' && (purchase.paid_by_name || purchase.paid_at) && (
                <p className="mt-1.5 text-[11px] text-[#4B5563]">
                  Dibayar
                  {purchase.paid_by_name ? ` oleh ${purchase.paid_by_name}` : ''}
                  {purchase.paid_at ? ` pada ${formatDateTime(purchase.paid_at)}` : ''}
                  {purchase.settlement_notes ? ` · ${purchase.settlement_notes}` : ''}
                </p>
              )}
            </div>

            {/* Target Status Selector */}
            <div>
              <label className="mb-2 block text-xs font-semibold text-[#1A2E26]">
                Status Pembayaran
              </label>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  data-testid="tempo-status-paid-btn"
                  onClick={() => setTargetStatus('paid')}
                  className={`flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-xs font-semibold transition-all ${
                    targetStatus === 'paid'
                      ? 'border-[#109A58] bg-[#E6F5EE] text-[#0E7A45] shadow-xs'
                      : 'border-[#E5E7EB] bg-white text-[#4B5563] hover:bg-[#F9FAFB]'
                  }`}
                >
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>Sudah Dibayar</span>
                </button>
                <button
                  type="button"
                  data-testid="tempo-status-unpaid-btn"
                  onClick={() => setTargetStatus('unpaid')}
                  className={`flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-xs font-semibold transition-all ${
                    targetStatus === 'unpaid'
                      ? 'border-[#D97706] bg-[#FFFBEB] text-[#B45309] shadow-xs'
                      : 'border-[#E5E7EB] bg-white text-[#4B5563] hover:bg-[#F9FAFB]'
                  }`}
                >
                  <Clock className="h-4 w-4 shrink-0" />
                  <span>Belum Dibayar</span>
                </button>
              </div>
            </div>

            {/* Funding Source Selector */}
            <div>
              <label className="mb-2 block text-xs font-semibold text-[#1A2E26]">
                Sumber Pembayaran / Dana
              </label>
              <div className="grid grid-cols-2 gap-2">
                {EXPENSE_FUNDING_SOURCES.map((src) => {
                  const active = paymentSource === src.id;
                  return (
                    <button
                      key={src.id}
                      type="button"
                      data-testid={`tempo-settlement-source-${src.id}`}
                      onClick={() => setPaymentSource(src.id)}
                      className={`rounded-xl border px-3 py-2 text-left transition-all ${
                        active
                          ? 'border-[#109A58] bg-[#E6F5EE] text-[#0E7A45] shadow-xs'
                          : 'border-[#E5E7EB] bg-white text-[#374151] hover:bg-[#F9FAFB]'
                      }`}
                    >
                      <div className="text-xs font-bold">{src.label}</div>
                      <div className="mt-0.5 line-clamp-1 text-[10px] opacity-80">
                        {src.description}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Paid By Input */}
            <div>
              <label
                htmlFor="tempo-settlement-paid-by"
                className="mb-1 block text-xs font-semibold text-[#1A2E26]"
              >
                Dibayarkan Oleh {targetStatus === 'paid' ? '*' : '(Opsional)'}
              </label>
              <input
                id="tempo-settlement-paid-by"
                data-testid="tempo-settlement-paid-by"
                type="text"
                value={paidByName}
                onChange={(e) => setPaidByName(e.target.value)}
                placeholder={
                  targetStatus === 'paid'
                    ? 'Nama pembayar, misal: Owner / Pak Budi / Kasir'
                    : 'Kosongkan jika belum ada yang membayarkan'
                }
                className="w-full rounded-xl border border-[#D1D5DB] bg-white px-3 py-2 text-xs font-medium text-[#1A2E26] outline-none placeholder:text-[#9CA3AF] focus:border-[#109A58]"
              />
              {uniqueSuggestions.length > 0 && (
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <span className="text-[10px] font-medium text-[#6B7280]">Pilih cepat:</span>
                  {uniqueSuggestions.map((name) => (
                    <button
                      key={name}
                      type="button"
                      onClick={() => setPaidByName(name)}
                      className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                        paidByName.trim() === name
                          ? 'border-[#109A58] bg-[#E6F5EE] text-[#0E7A45]'
                          : 'border-[#E5E7EB] bg-[#F9FAFB] text-[#4B5563] hover:border-[#109A58] hover:text-[#109A58]'
                      }`}
                    >
                      {name}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {targetStatus === 'paid' ? (
              <div className="space-y-3 rounded-xl border border-[#D1FAE5] bg-[#F4FBF7] p-3.5">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="tempo-settlement-method"
                      className="mb-1 block text-xs font-semibold text-[#1A2E26]"
                    >
                      Metode Pembayaran
                    </label>
                    <SearchableSelect
                      id="tempo-settlement-method"
                      data-testid="tempo-settlement-method"
                      value={settlementMethod}
                      onChange={(e) => setSettlementMethod(e.target.value as ExpensePaymentMethod)}
                      className="w-full rounded-xl border border-[#D1D5DB] bg-white px-3 py-2 text-xs font-medium text-[#1A2E26] outline-none focus:border-[#109A58]"
                    >
                      {PAYMENT_METHOD_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </SearchableSelect>
                  </div>
                  <div>
                    <label
                      htmlFor="tempo-settlement-date"
                      className="mb-1 block text-xs font-semibold text-[#1A2E26]"
                    >
                      Tanggal Pembayaran
                    </label>
                    <input
                      id="tempo-settlement-date"
                      data-testid="tempo-settlement-date"
                      type="date"
                      required
                      value={settlementDate}
                      onChange={(e) => setSettlementDate(e.target.value)}
                      className="w-full rounded-xl border border-[#D1D5DB] bg-white px-3 py-2 text-xs font-medium text-[#1A2E26] outline-none focus:border-[#109A58]"
                    />
                  </div>
                </div>
                <div>
                  <label
                    htmlFor="tempo-settlement-notes"
                    className="mb-1 block text-xs font-semibold text-[#1A2E26]"
                  >
                    Catatan / No. Bukti Transfer (Opsional)
                  </label>
                  <input
                    id="tempo-settlement-notes"
                    data-testid="tempo-settlement-notes"
                    type="text"
                    value={settlementNotes}
                    onChange={(e) => setSettlementNotes(e.target.value)}
                    placeholder="Contoh: TF BCA #9981 a.n. Pak Hendra"
                    className="w-full rounded-xl border border-[#D1D5DB] bg-white px-3 py-2 text-xs text-[#1A2E26] outline-none placeholder:text-[#9CA3AF] focus:border-[#109A58]"
                  />
                </div>
              </div>
            ) : (
              <div className="flex items-start gap-2.5 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-3.5 text-xs text-[#92400E]">
                <RotateCcw className="mt-0.5 h-4 w-4 shrink-0 text-[#D97706]" />
                <p>
                  Pengeluaran ini akan ditandai sebagai <strong>Belum Dibayar</strong> dan nominal{' '}
                  <strong className="tabular-nums">{formatRupiah(purchase.total_cost)}</strong> akan
                  masuk ke daftar tagihan belum dibayar.
                </p>
              </div>
            )}

            {errorMsg && (
              <p className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                {errorMsg}
              </p>
            )}
          </div>

          {/* Footer */}
          <div className="flex items-center justify-end gap-2 border-t border-[#E5E7EB] bg-[#FAFAFA] px-5 py-3.5">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="rounded-xl border border-[#D1D5DB] bg-white px-4 py-2 text-xs font-semibold text-[#374151] transition-colors hover:bg-[#F3F4F6] disabled:opacity-50"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              data-testid="tempo-settlement-submit-btn"
              className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-white transition-colors disabled:opacity-50 ${
                targetStatus === 'paid'
                  ? 'bg-[#109A58] hover:bg-[#0D7E47]'
                  : 'bg-[#D97706] hover:bg-[#B45309]'
              }`}
            >
              {saving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : targetStatus === 'paid' ? (
                <CheckCircle2 className="h-3.5 w-3.5" />
              ) : (
                <Clock className="h-3.5 w-3.5" />
              )}
              <span>
                {targetStatus === 'paid' ? 'Simpan Sudah Dibayar' : 'Simpan Belum Dibayar'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </ModalPortal>
  );
};
