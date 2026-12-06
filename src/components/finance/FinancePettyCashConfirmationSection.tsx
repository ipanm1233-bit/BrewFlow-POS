import React, { useMemo, useState } from 'react';
import {
  ArrowDownCircle,
  ArrowUpCircle,
  CheckCircle2,
  Clock,
  Search,
  X,
  XCircle,
} from 'lucide-react';
import type {
  FinanceAuditActor,
  PettyCashFinanceApprovalStatus,
  PettyCashTransaction,
} from '../../types';
import { formatDateTime, formatRupiah } from '../../utils/format';
import {
  getPettyCashCategoryLabel,
  resolvePettyCashApprovalStatus,
  summarizePettyCashApprovals,
} from '../../utils/pettyCash';
import { getRoleDisplayLabel } from '../../utils/rbac';
import { DataTablePagination } from '../common/DataTablePagination';
import { ModalPortal } from '../common/ModalPortal';
import { DEFAULT_PAGE_SIZE, paginateItems } from '../../utils/pagination';

interface FinancePettyCashConfirmationSectionProps {
  transactions: PettyCashTransaction[];
  isOwner: boolean;
  actor: FinanceAuditActor;
  liveSupabaseEnabled: boolean;
  onConfirmDecision: (input: {
    transactionId: string;
    decision: 'confirmed' | 'rejected';
    note?: string;
    actor: FinanceAuditActor;
    enableSupabaseSync?: boolean;
  }) => Promise<{ ok: boolean; error?: string; linkedPurchaseId?: string }>;
  onFeedback: (msg: string) => void;
}

type StatusFilter = 'all' | PettyCashFinanceApprovalStatus;

export function FinancePettyCashConfirmationSection({
  transactions,
  isOwner,
  actor,
  liveSupabaseEnabled,
  onConfirmDecision,
  onFeedback,
}: FinancePettyCashConfirmationSectionProps) {
  const summary = useMemo(() => summarizePettyCashApprovals(transactions), [transactions]);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>(() =>
    summary.pendingCount > 0 ? 'pending' : 'all'
  );
  const [typeFilter, setTypeFilter] = useState<'all' | 'expense' | 'topup'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<PettyCashTransaction | null>(null);
  const [rejectNote, setRejectNote] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return [...transactions]
      .sort((a, b) => {
        const sa = resolvePettyCashApprovalStatus(a) === 'pending' ? 0 : 1;
        const sb = resolvePettyCashApprovalStatus(b) === 'pending' ? 0 : 1;
        if (sa !== sb) return sa - sb;
        return new Date(b.transaction_date).getTime() - new Date(a.transaction_date).getTime();
      })
      .filter((tx) => {
        const status = resolvePettyCashApprovalStatus(tx);
        if (statusFilter !== 'all' && status !== statusFilter) return false;
        if (typeFilter !== 'all' && tx.entry_type !== typeFilter) return false;
        if (!q) return true;
        return (
          tx.title.toLowerCase().includes(q) ||
          tx.reference_number.toLowerCase().includes(q) ||
          tx.recorded_by_name.toLowerCase().includes(q) ||
          (tx.recipient || '').toLowerCase().includes(q) ||
          getPettyCashCategoryLabel(tx.category).toLowerCase().includes(q)
        );
      });
  }, [transactions, statusFilter, typeFilter, searchQuery]);

  const paginated = useMemo(
    () => paginateItems(filtered, page, pageSize),
    [filtered, page, pageSize]
  );

  const handleConfirm = async (tx: PettyCashTransaction) => {
    if (!isOwner || processingId) return;
    setProcessingId(tx.id);
    setErrorMsg(null);
    try {
      const res = await onConfirmDecision({
        transactionId: tx.id,
        decision: 'confirmed',
        actor,
        enableSupabaseSync: liveSupabaseEnabled,
      });
      if (!res.ok) {
        setErrorMsg(res.error ?? 'Gagal mengonfirmasi transaksi Petty Cash.');
        return;
      }
      const label = tx.entry_type === 'topup' ? 'Penambahan saldo' : 'Pengeluaran';
      onFeedback(
        tx.entry_type === 'expense'
          ? `${label} Petty Cash "${tx.title}" (${formatRupiah(tx.amount)}) dikonfirmasi & tercatat di Pembelian & Pengeluaran.`
          : `${label} Petty Cash "${tx.title}" (${formatRupiah(tx.amount)}) berhasil dikonfirmasi.`
      );
    } finally {
      setProcessingId(null);
    }
  };

  const handleRejectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwner || !rejectTarget || processingId) return;
    setProcessingId(rejectTarget.id);
    setErrorMsg(null);
    try {
      const res = await onConfirmDecision({
        transactionId: rejectTarget.id,
        decision: 'rejected',
        note: rejectNote.trim() || undefined,
        actor,
        enableSupabaseSync: liveSupabaseEnabled,
      });
      if (!res.ok) {
        setErrorMsg(res.error ?? 'Gagal menolak transaksi Petty Cash.');
        return;
      }
      onFeedback(
        `Transaksi Petty Cash ${rejectTarget.reference_number} (${formatRupiah(rejectTarget.amount)}) ditolak.`
      );
      setRejectTarget(null);
      setRejectNote('');
    } finally {
      setProcessingId(null);
    }
  };

  const renderStatusBadge = (tx: PettyCashTransaction) => {
    const status = resolvePettyCashApprovalStatus(tx);
    if (status === 'pending') {
      return (
        <span className="inline-flex items-center gap-1 rounded-md border border-[#FDE68A] bg-[#FFFBEB] px-2 py-0.5 text-[11px] font-semibold text-[#B45309]">
          <Clock className="h-3 w-3" />
          Menunggu Owner
        </span>
      );
    }
    if (status === 'rejected') {
      return (
        <span className="inline-flex items-center gap-1 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-2 py-0.5 text-[11px] font-semibold text-[#DC2626]">
          <XCircle className="h-3 w-3" />
          Ditolak
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-[#A7F3D0] bg-[#E6F5EE] px-2 py-0.5 text-[11px] font-semibold text-[#0E7A45]">
        <CheckCircle2 className="h-3 w-3" />
        Terkonfirmasi
      </span>
    );
  };

  return (
    <div className="space-y-4" data-testid="finance-petty-cash-section">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-2xl border border-[#FDE68A] bg-[#FFFBEB] p-4">
          <p className="text-xs font-medium text-[#92400E]">Menunggu Konfirmasi</p>
          <p
            data-testid="finance-pc-pending-count"
            className="mt-1 text-2xl font-bold text-[#B45309] tabular-nums"
          >
            {summary.pendingCount}
          </p>
          <p className="mt-0.5 text-[11px] text-[#92400E]">Transaksi dari Kasir / Barista</p>
        </div>

        <div className="rounded-2xl border border-[#E5E7EB] bg-white p-4">
          <p className="text-xs font-medium text-[#6B7280]">Pengeluaran Pending</p>
          <p className="mt-1 text-xl font-bold text-[#1A2E26] tabular-nums">
            {formatRupiah(summary.pendingExpenseTotal)}
          </p>
          <p className="mt-0.5 text-[11px] text-[#6B7280]">Masuk pengeluaran saat dikonfirmasi</p>
        </div>

        <div className="rounded-2xl border border-[#E5E7EB] bg-white p-4">
          <p className="text-xs font-medium text-[#6B7280]">Penambahan Saldo Pending</p>
          <p className="mt-1 text-xl font-bold text-[#109A58] tabular-nums">
            {formatRupiah(summary.pendingTopUpTotal)}
          </p>
          <p className="mt-0.5 text-[11px] text-[#6B7280]">Top-up / isi ulang kas kecil</p>
        </div>

        <div className="rounded-2xl border border-[#E5E7EB] bg-white p-4">
          <p className="text-xs font-medium text-[#6B7280]">Sudah Terkonfirmasi</p>
          <p className="mt-1 text-2xl font-bold text-[#0E7A45] tabular-nums">
            {summary.confirmedCount}
          </p>
          <p className="mt-0.5 text-[11px] text-[#6B7280]">
            {summary.rejectedCount > 0 ? `${summary.rejectedCount} ditolak` : 'Semua tervalidasi'}
          </p>
        </div>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs font-semibold text-[#DC2626]"
        >
          {errorMsg}
        </div>
      )}

      <div className="rounded-2xl border border-[#E5E7EB] bg-white">
        <div className="flex flex-col gap-3 border-b border-[#E5E7EB] p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'pending', label: `Menunggu (${summary.pendingCount})` },
                { id: 'confirmed', label: `Terkonfirmasi (${summary.confirmedCount})` },
                { id: 'rejected', label: `Ditolak (${summary.rejectedCount})` },
                { id: 'all', label: `Semua (${transactions.length})` },
              ] as Array<{ id: StatusFilter; label: string }>
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                data-testid={`finance-pc-filter-${opt.id}`}
                onClick={() => {
                  setStatusFilter(opt.id);
                  setPage(1);
                }}
                className={`h-8 rounded-lg px-3 text-xs font-semibold transition-colors ${
                  statusFilter === opt.id
                    ? 'bg-[#109A58] text-white'
                    : 'bg-[#F4F6F5] text-[#4B5563] hover:bg-[#E6F5EE] hover:text-[#109A58]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 sm:flex-initial">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6B7280]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setPage(1);
                }}
                placeholder="Cari ref, keperluan, staf..."
                className="h-9 w-full rounded-xl border border-[#E5E7EB] bg-[#F4F6F5] pl-8 pr-3 text-xs text-[#1A2E26] placeholder:text-[#9CA3AF] focus:border-[#109A58] focus:bg-white focus:outline-none sm:w-52"
              />
            </div>
            <select
              aria-label="Filter jenis petty cash"
              value={typeFilter}
              onChange={(e) => {
                setTypeFilter(e.target.value as 'all' | 'expense' | 'topup');
                setPage(1);
              }}
              className="h-9 rounded-xl border border-[#E5E7EB] bg-white px-2.5 text-xs font-medium text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
            >
              <option value="all">Semua Jenis</option>
              <option value="expense">Pengeluaran</option>
              <option value="topup">Penambahan Saldo</option>
            </select>
          </div>
        </div>

        {paginated.items.length === 0 ? (
          <div className="p-8 text-center text-xs font-medium text-[#6B7280]">
            Tidak ada data Petty Cash pada filter ini.
          </div>
        ) : (
          <>
            {/* Mobile cards */}
            <div
              className="divide-y divide-[#E5E7EB] md:hidden"
              data-testid="finance-petty-cash-mobile-list"
            >
              {paginated.items.map((tx) => {
                const isTopUp = tx.entry_type === 'topup';
                const status = resolvePettyCashApprovalStatus(tx);
                const isBusy = processingId === tx.id;
                return (
                  <div key={tx.id} className="space-y-2 px-4 py-3.5 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                              isTopUp
                                ? 'bg-[#E6F5EE] text-[#0E7A45]'
                                : 'bg-[#FFFBEB] text-[#B45309]'
                            }`}
                          >
                            {isTopUp ? (
                              <ArrowUpCircle className="h-3 w-3" />
                            ) : (
                              <ArrowDownCircle className="h-3 w-3" />
                            )}
                            {isTopUp ? 'Penambahan Saldo' : getPettyCashCategoryLabel(tx.category)}
                          </span>
                          {renderStatusBadge(tx)}
                        </div>
                        <p className="mt-1 font-semibold text-[#1A2E26]">{tx.title}</p>
                        <p className="mt-0.5 text-[11px] text-[#6B7280] tabular-nums">
                          {tx.reference_number} · {formatDateTime(tx.transaction_date)}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 text-sm font-bold tabular-nums ${
                          isTopUp ? 'text-[#109A58]' : 'text-[#1A2E26]'
                        }`}
                      >
                        {isTopUp ? '+' : '-'}
                        {formatRupiah(tx.amount)}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#6B7280]">
                      <span>
                        Input: <strong className="text-[#1A2E26]">{tx.recorded_by_name}</strong> (
                        {getRoleDisplayLabel(tx.recorded_by_role)})
                      </span>
                      {tx.finance_confirmed_by_name && status !== 'pending' && (
                        <span>
                          {status === 'confirmed' ? 'Konfirmasi' : 'Ditolak'}:{' '}
                          {tx.finance_confirmed_by_name}
                        </span>
                      )}
                    </div>

                    {(tx.recipient || tx.receipt_note || tx.notes || tx.finance_confirmation_note) && (
                      <p className="text-[11px] text-[#6B7280]">
                        {[
                          tx.recipient,
                          tx.receipt_note ? `Nota: ${tx.receipt_note}` : '',
                          tx.notes,
                          tx.finance_confirmation_note
                            ? `Catatan Owner: ${tx.finance_confirmation_note}`
                            : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    )}

                    {isOwner && status === 'pending' && (
                      <div className="flex items-center gap-2 pt-1">
                        <button
                          type="button"
                          disabled={isBusy}
                          data-testid={`confirm-petty-cash-mobile-btn-${tx.id}`}
                          onClick={() => void handleConfirm(tx)}
                          className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#109A58] px-3 text-xs font-semibold text-white hover:bg-[#0D8A4E] disabled:opacity-50"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          <span>{isBusy ? 'Memproses...' : 'Konfirmasi'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          data-testid={`reject-petty-cash-mobile-btn-${tx.id}`}
                          onClick={() => {
                            setRejectTarget(tx);
                            setRejectNote('');
                          }}
                          className="inline-flex h-9 items-center justify-center gap-1 rounded-xl border border-[#FECACA] bg-white px-3 text-xs font-semibold text-[#DC2626] hover:bg-[#FEF2F2] disabled:opacity-50"
                        >
                          <XCircle className="h-3.5 w-3.5" />
                          <span>Tolak</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Desktop table */}
            <div className="hidden overflow-x-auto md:block" data-testid="finance-petty-cash-table">
              <table className="w-full min-w-[780px] text-left text-xs">
                <thead className="border-b border-[#E5E7EB] bg-[#F9FAFB] text-[11px] font-semibold uppercase tracking-wide text-[#6B7280]">
                  <tr>
                    <th className="px-4 py-3">Ref &amp; Waktu</th>
                    <th className="px-4 py-3">Jenis</th>
                    <th className="px-4 py-3">Keperluan &amp; Catatan</th>
                    <th className="px-4 py-3">Diinput Oleh</th>
                    <th className="px-4 py-3 text-right">Nominal</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Aksi Owner</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E7EB]">
                  {paginated.items.map((tx) => {
                    const isTopUp = tx.entry_type === 'topup';
                    const status = resolvePettyCashApprovalStatus(tx);
                    const isBusy = processingId === tx.id;
                    return (
                      <tr key={tx.id} className="hover:bg-[#F9FAFB]">
                        <td className="px-4 py-3 align-top">
                          <p className="font-semibold text-[#1A2E26]">{tx.reference_number}</p>
                          <p className="text-[11px] text-[#6B7280]">
                            {formatDateTime(tx.transaction_date)}
                          </p>
                        </td>
                        <td className="px-4 py-3 align-top">
                          <span
                            className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                              isTopUp
                                ? 'bg-[#E6F5EE] text-[#0E7A45]'
                                : 'bg-[#FFFBEB] text-[#B45309]'
                            }`}
                          >
                            {isTopUp ? 'Penambahan Saldo' : getPettyCashCategoryLabel(tx.category)}
                          </span>
                        </td>
                        <td className="px-4 py-3 align-top">
                          <p className="font-semibold text-[#1A2E26]">{tx.title}</p>
                          {(tx.recipient || tx.receipt_note || tx.notes) && (
                            <p className="mt-0.5 text-[11px] text-[#6B7280]">
                              {[
                                tx.recipient,
                                tx.receipt_note ? `Nota: ${tx.receipt_note}` : '',
                                tx.notes,
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </p>
                          )}
                          {tx.finance_confirmation_note && (
                            <p className="mt-0.5 text-[11px] font-medium text-[#DC2626]">
                              Catatan Owner: {tx.finance_confirmation_note}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3 align-top">
                          <p className="font-medium text-[#1A2E26]">{tx.recorded_by_name}</p>
                          <p className="text-[11px] text-[#6B7280]">
                            {getRoleDisplayLabel(tx.recorded_by_role)}
                          </p>
                        </td>
                        <td className="px-4 py-3 text-right align-top">
                          <span
                            className={`font-bold tabular-nums ${
                              isTopUp ? 'text-[#109A58]' : 'text-[#1A2E26]'
                            }`}
                          >
                            {isTopUp ? '+' : '-'}
                            {formatRupiah(tx.amount)}
                          </span>
                        </td>
                        <td className="px-4 py-3 align-top">
                          {renderStatusBadge(tx)}
                          {tx.finance_confirmed_by_name && status !== 'pending' && (
                            <p className="mt-1 text-[10px] text-[#6B7280]">
                              {tx.finance_confirmed_by_name}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right align-top">
                          {isOwner && status === 'pending' ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={isBusy}
                                data-testid={`confirm-petty-cash-btn-${tx.id}`}
                                onClick={() => void handleConfirm(tx)}
                                className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#109A58] px-2.5 text-[11px] font-semibold text-white hover:bg-[#0D8A4E] disabled:opacity-50"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                <span>{isBusy ? '...' : 'Konfirmasi'}</span>
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                data-testid={`reject-petty-cash-btn-${tx.id}`}
                                onClick={() => {
                                  setRejectTarget(tx);
                                  setRejectNote('');
                                }}
                                className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#FECACA] bg-white px-2.5 text-[11px] font-semibold text-[#DC2626] hover:bg-[#FEF2F2] disabled:opacity-50"
                              >
                                <XCircle className="h-3.5 w-3.5" />
                                <span>Tolak</span>
                              </button>
                            </div>
                          ) : (
                            <span className="text-[11px] text-[#9CA3AF]">
                              {status === 'pending' ? 'Khusus Owner' : 'Selesai'}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}

        {filtered.length > 0 && (
          <DataTablePagination
            currentPage={paginated.currentPage}
            totalPages={paginated.totalPages}
            totalItems={paginated.totalItems}
            startIndex={paginated.startIndex}
            endIndex={paginated.endIndex}
            pageSize={pageSize}
            onPageChange={setPage}
            onPageSizeChange={(next) => {
              setPageSize(next);
              setPage(1);
            }}
            itemLabel="transaksi"
          />
        )}
      </div>

      {rejectTarget && (
        <ModalPortal>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="reject-petty-cash-title"
            className="fixed inset-0 z-[70] flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs"
          >
            <form
              onSubmit={handleRejectSubmit}
              className="w-full max-w-md overflow-hidden rounded-2xl border border-[#E5E7EB] bg-white shadow-2xl"
            >
              <div className="flex items-center justify-between border-b border-[#E5E7EB] px-5 py-4">
                <h3 id="reject-petty-cash-title" className="text-sm font-bold text-[#1A2E26]">
                  Tolak Transaksi Petty Cash
                </h3>
                <button
                  type="button"
                  onClick={() => setRejectTarget(null)}
                  aria-label="Tutup modal tolak"
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#F4F6F5]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="space-y-3 p-5 text-xs">
                <div className="rounded-xl bg-[#F4F6F5] p-3">
                  <p className="font-semibold text-[#1A2E26]">{rejectTarget.title}</p>
                  <p className="mt-0.5 text-[#6B7280] tabular-nums">
                    {rejectTarget.reference_number} · {formatRupiah(rejectTarget.amount)} ·{' '}
                    {rejectTarget.recorded_by_name}
                  </p>
                </div>
                <div>
                  <label
                    htmlFor="reject-petty-cash-note"
                    className="block font-semibold text-[#1A2E26]"
                  >
                    Catatan Penolakan (Opsional)
                  </label>
                  <textarea
                    id="reject-petty-cash-note"
                    rows={2}
                    value={rejectNote}
                    onChange={(e) => setRejectNote(e.target.value)}
                    placeholder="Contoh: Nota tidak sesuai atau nominal salah input"
                    className="mt-1.5 w-full rounded-xl border border-[#E5E7EB] px-3 py-2 text-xs text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                  />
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 border-t border-[#E5E7EB] bg-[#F9FAFB] px-5 py-3">
                <button
                  type="button"
                  onClick={() => setRejectTarget(null)}
                  className="h-9 rounded-xl border border-[#E5E7EB] bg-white px-4 text-xs font-semibold text-[#6B7280] hover:bg-[#F4F6F5]"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  data-testid="confirm-reject-petty-cash-btn"
                  disabled={Boolean(processingId)}
                  className="h-9 rounded-xl bg-[#DC2626] px-4 text-xs font-semibold text-white hover:bg-[#B91C1C] disabled:opacity-50"
                >
                  Tolak Transaksi
                </button>
              </div>
            </form>
          </div>
        </ModalPortal>
      )}
    </div>
  );
}
