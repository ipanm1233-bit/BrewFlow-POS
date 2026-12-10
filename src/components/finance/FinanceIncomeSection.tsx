import React, { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  CheckCircle2,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import type {
  ExpensePaymentMethod,
  FinanceAuditActor,
  FinanceIncomeCategoryId,
  FinanceIncomeRecord,
  OrderRecord,
} from '../../types';
import {
  buildUnifiedIncomeLedger,
  FINANCE_INCOME_CATEGORIES,
  getFinanceIncomeCategory,
  isOrderCancelled,
  type UnifiedIncomeRow,
} from '../../utils/financeAnalytics';
import { formatDateTime, formatRupiah } from '../../utils/format';
import { DEFAULT_PAGE_SIZE, paginateItems } from '../../utils/pagination';
import { ConfirmDialog } from '../common/ConfirmDialog';
import { DataTablePagination } from '../common/DataTablePagination';
import { EditIncomeModal } from './FinanceEditModals';
import { SearchableSelect } from '../common/SearchableSelect';

interface FinanceIncomeSectionProps {
  orders: OrderRecord[];
  financeIncomes: FinanceIncomeRecord[];
  recordedByName: string;
  canEditFinance: boolean;
  actor: FinanceAuditActor;
  onAddIncome: (input: {
    category: FinanceIncomeCategoryId;
    source_name: string;
    reference_number?: string;
    amount: number;
    payment_method: ExpensePaymentMethod;
    notes?: string;
    recorded_by_name: string;
    income_date?: string;
  }) => Promise<FinanceIncomeRecord>;
  onUpdateIncome: (input: {
    incomeId: string;
    patch: {
      category: FinanceIncomeCategoryId;
      source_name: string;
      reference_number: string;
      amount: number;
      payment_method: ExpensePaymentMethod;
      notes?: string;
      income_date: string;
    };
    actor: FinanceAuditActor;
  }) => Promise<{ ok: boolean; income?: FinanceIncomeRecord; error?: string }>;
  onDeleteIncome: (
    incomeId: string,
    actor: FinanceAuditActor
  ) => Promise<{ ok: boolean; error?: string }>;
}

const INCOME_PAYMENT_METHODS: Array<{ id: ExpensePaymentMethod; label: string }> = [
  { id: 'transfer', label: 'Transfer Bank' },
  { id: 'cash', label: 'Tunai / Kas Kedai' },
  { id: 'qris', label: 'QRIS' },
  { id: 'debit', label: 'Kartu Debit / EDC' },
];

function getTodayDateInputValue(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function FinanceIncomeSection({
  orders,
  financeIncomes,
  recordedByName,
  canEditFinance,
  actor,
  onAddIncome,
  onUpdateIncome,
  onDeleteIncome,
}: FinanceIncomeSectionProps) {
  const [category, setCategory] = useState<FinanceIncomeCategoryId>('investor');
  const [sourceName, setSourceName] = useState('');
  const [amount, setAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<ExpensePaymentMethod>('transfer');
  const [incomeDate, setIncomeDate] = useState<string>(getTodayDateInputValue);
  const [referenceNumber, setReferenceNumber] = useState('');
  const [notes, setNotes] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [sourceFilter, setSourceFilter] = useState<'all' | 'pos_auto' | 'manual'>('all');
  const [categoryFilter, setCategoryFilter] = useState<'all' | 'pos_sales' | FinanceIncomeCategoryId>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [editingIncome, setEditingIncome] = useState<FinanceIncomeRecord | null>(null);
  const [pendingDelete, setPendingDelete] = useState<UnifiedIncomeRow | null>(null);

  const incomeById = useMemo(
    () => new Map(financeIncomes.map((inc) => [inc.id, inc])),
    [financeIncomes]
  );

  const selectedCategoryDef = useMemo(() => getFinanceIncomeCategory(category), [category]);

  const cancelledOrdersCount = useMemo(
    () => orders.filter((o) => isOrderCancelled(o)).length,
    [orders]
  );

  const unifiedLedger = useMemo(
    () =>
      buildUnifiedIncomeLedger({
        orders,
        financeIncomes,
        periodFilter: { preset: 'all' },
      }),
    [orders, financeIncomes]
  );

  const summary = useMemo(() => {
    let posTotal = 0;
    let posCount = 0;
    let manualTotal = 0;
    let manualCount = 0;
    for (const row of unifiedLedger) {
      if (row.sourceType === 'pos_auto') {
        posTotal += row.amount;
        posCount += 1;
      } else {
        manualTotal += row.amount;
        manualCount += 1;
      }
    }
    return {
      allTotal: posTotal + manualTotal,
      posTotal,
      posCount,
      manualTotal,
      manualCount,
    };
  }, [unifiedLedger]);

  const filteredLedger = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return unifiedLedger.filter((row) => {
      if (sourceFilter !== 'all' && row.sourceType !== sourceFilter) return false;
      if (categoryFilter !== 'all' && row.categoryId !== categoryFilter) return false;
      if (!q) return true;
      return (
        row.sourceName.toLowerCase().includes(q) ||
        row.reference.toLowerCase().includes(q) ||
        row.categoryLabel.toLowerCase().includes(q) ||
        (row.notes ?? '').toLowerCase().includes(q)
      );
    });
  }, [unifiedLedger, sourceFilter, categoryFilter, searchQuery]);

  const paginatedLedger = useMemo(
    () => paginateItems(filteredLedger, currentPage, pageSize),
    [filteredLedger, currentPage, pageSize]
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericAmount = Number(amount);
    if (!sourceName.trim()) {
      setErrorMsg('Sumber pemasukan / nama pemberi dana wajib diisi.');
      return;
    }
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      setErrorMsg('Nominal pemasukan harus lebih besar dari Rp 0.');
      return;
    }

    const typedReference = referenceNumber.trim();
    if (
      typedReference &&
      financeIncomes.some(
        (inc) => inc.reference_number.trim().toUpperCase() === typedReference.toUpperCase()
      )
    ) {
      setErrorMsg(`Nomor referensi "${typedReference}" sudah dipakai pemasukan lain.`);
      return;
    }

    const now = new Date();
    const timePart = `${String(now.getHours()).padStart(2, '0')}:${String(
      now.getMinutes()
    ).padStart(2, '0')}:00`;
    const resolvedIsoDate = incomeDate
      ? new Date(`${incomeDate}T${timePart}`).toISOString()
      : now.toISOString();

    setSaving(true);
    const saved = await onAddIncome({
      category,
      source_name: sourceName.trim(),
      reference_number: referenceNumber.trim() || undefined,
      amount: Math.round(numericAmount),
      payment_method: paymentMethod,
      notes: notes.trim() || undefined,
      recorded_by_name: recordedByName,
      income_date: resolvedIsoDate,
    });

    setSaving(false);
    setSourceName('');
    setAmount('');
    setReferenceNumber('');
    setNotes('');
    setErrorMsg(null);
    setSavedMsg(
      `Pemasukan "${getFinanceIncomeCategory(saved.category).label}" dari ${saved.source_name} sebesar ${formatRupiah(saved.amount)} berhasil dicatat (${saved.reference_number}).`
    );
    window.setTimeout(() => setSavedMsg(null), 6500);
  };

  return (
    <div className="space-y-5" data-testid="finance-income-section">
      {/* Summary Strip (3 Cards) */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div
          data-testid="income-total-all"
          className="rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] p-4"
        >
          <p className="text-xs font-medium text-[#6B7280]">Total Seluruh Pemasukan</p>
          <p className="mt-1.5 text-xl font-bold text-[#1A2E26] tabular-nums">
            {formatRupiah(summary.allTotal)}
          </p>
          <p className="mt-1 text-[11px] text-[#6B7280]">
            {summary.posCount + summary.manualCount} transaksi tercatat
          </p>
        </div>

        <div
          data-testid="income-total-pos"
          className="rounded-2xl border border-[#109A58]/25 bg-[#E6F5EE]/45 p-4"
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-[#065F46]">Otomatis · Penjualan Kasir POS</p>
            <Sparkles className="h-4 w-4 text-[#109A58]" />
          </div>
          <p className="mt-1.5 text-xl font-bold text-[#109A58] tabular-nums">
            {formatRupiah(summary.posTotal)}
          </p>
          <p className="mt-1 text-[11px] text-[#065F46]/80" data-testid="income-pos-subtext">
            {summary.posCount} pesanan selesai masuk otomatis
            {cancelledOrdersCount > 0 && ` · ${cancelledOrdersCount} pesanan batal dikecualikan`}
          </p>
        </div>

        <div
          data-testid="income-total-manual"
          className="rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] p-4"
        >
          <p className="text-xs font-medium text-[#6B7280]">Non-Penjualan, Investor &amp; Modal</p>
          <p className="mt-1.5 text-xl font-bold text-[#1A2E26] tabular-nums">
            {formatRupiah(summary.manualTotal)}
          </p>
          <p className="mt-1 text-[11px] text-[#6B7280]">
            {summary.manualCount} catatan pemasukan luar kasir
          </p>
        </div>
      </div>

      {savedMsg && (
        <div
          role="status"
          data-testid="income-saved-banner"
          className="flex items-center justify-between gap-3 rounded-xl border border-[#109A58]/30 bg-[#E6F5EE] px-4 py-3 text-xs font-semibold text-[#109A58]"
        >
          <span className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{savedMsg}</span>
          </span>
          <button
            type="button"
            onClick={() => setSavedMsg(null)}
            aria-label="Tutup pesan sukses pemasukan"
            className="text-[#109A58] hover:text-[#0D8A4E]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Form Input Pemasukan Non-Penjualan */}
      <form
        onSubmit={handleSubmit}
        data-testid="finance-income-form"
        className="rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E7EB] pb-3.5">
          <div>
            <h2 className="text-base font-semibold text-[#1A2E26]">
              Catat Pemasukan Non-Penjualan
            </h2>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#E6F5EE] px-3 py-1 text-[11px] font-semibold text-[#109A58]">
            <Wallet className="h-3.5 w-3.5" />
            <span>Langsung masuk ke Dashboard Keuangan</span>
          </span>
        </div>

        {errorMsg && (
          <div
            role="alert"
            className="rounded-xl border border-[#EF4444]/30 bg-[#FEF2F2] px-3.5 py-2.5 text-xs font-medium text-[#EF4444]"
          >
            {errorMsg}
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <label htmlFor="income-category" className="block text-xs font-semibold text-[#1A2E26]">
              Kategori Pemasukan *
            </label>
            <SearchableSelect
              id="income-category"
              data-testid="income-category-select"
              value={category}
              onChange={(e) => setCategory(e.target.value as FinanceIncomeCategoryId)}
              className="mt-1.5 h-10 w-full rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-semibold text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
            >
              {FINANCE_INCOME_CATEGORIES.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.label}
                </option>
              ))}
            </SearchableSelect>
            <p className="mt-1 text-[11px] text-[#6B7280]">{selectedCategoryDef.description}</p>
          </div>

          <div>
            <label htmlFor="income-source" className="block text-xs font-semibold text-[#1A2E26]">
              Sumber / Pemberi Dana *
            </label>
            <input
              id="income-source"
              data-testid="income-source-input"
              type="text"
              value={sourceName}
              onChange={(e) => setSourceName(e.target.value)}
              placeholder="Misal: Bpk. Hendra (Investor) / Event Kantor XYZ"
              className="mt-1.5 h-10 w-full rounded-xl border border-[#E5E7EB] px-3 text-sm text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="income-amount" className="block text-xs font-semibold text-[#1A2E26]">
              Nominal Pemasukan (Rp) *
            </label>
            <input
              id="income-amount"
              data-testid="income-amount-input"
              type="number"
              min={1}
              step={1}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="Contoh: 10000000"
              className="mt-1.5 h-10 w-full rounded-xl border border-[#E5E7EB] px-3 text-sm font-semibold text-[#1A2E26] tabular-nums focus:border-[#109A58] focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="income-payment-method" className="block text-xs font-semibold text-[#1A2E26]">
              Metode Terima Dana
            </label>
            <SearchableSelect
              id="income-payment-method"
              data-testid="income-method-select"
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value as ExpensePaymentMethod)}
              className="mt-1.5 h-10 w-full rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-semibold text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
            >
              {INCOME_PAYMENT_METHODS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </SearchableSelect>
          </div>

          <div>
            <label htmlFor="income-date" className="block text-xs font-semibold text-[#1A2E26]">
              Tanggal Diterima
            </label>
            <input
              id="income-date"
              data-testid="income-date-input"
              type="date"
              value={incomeDate}
              onChange={(e) => setIncomeDate(e.target.value)}
              className="mt-1.5 h-10 w-full rounded-xl border border-[#E5E7EB] px-3 text-sm text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="income-ref" className="block text-xs font-semibold text-[#1A2E26]">
              No. Referensi / Bukti (Opsional)
            </label>
            <input
              id="income-ref"
              data-testid="income-ref-input"
              type="text"
              value={referenceNumber}
              onChange={(e) => setReferenceNumber(e.target.value)}
              placeholder="Otomatis jika dikosongkan"
              className="mt-1.5 h-10 w-full rounded-xl border border-[#E5E7EB] px-3 text-sm text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-end justify-between gap-3 pt-1">
          <div className="flex-1 min-w-[220px]">
            <label htmlFor="income-notes" className="block text-xs font-semibold text-[#1A2E26]">
              Catatan Tambahan (Opsional)
            </label>
            <input
              id="income-notes"
              data-testid="income-notes-input"
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Misal: Termin 1 pendanaan mesin grinder / Pelunasan coffee cart"
              className="mt-1.5 h-10 w-full rounded-xl border border-[#E5E7EB] px-3 text-sm text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={saving}
            data-testid="income-submit-btn"
            className="inline-flex h-10 items-center gap-2 rounded-full bg-[#109A58] px-6 text-xs font-semibold text-white transition-colors hover:bg-[#0D8A4E] disabled:cursor-not-allowed disabled:opacity-60"
          >
            <Plus className="h-4 w-4" />
            <span>{saving ? 'Menyimpan…' : 'Simpan Pemasukan'}</span>
          </button>
        </div>
      </form>

      {/* Unified Income Ledger Table */}
      <div className="rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E7EB] px-5 py-4">
          <div>
            <h2 className="text-sm font-semibold text-[#1A2E26]">
              Buku Pemasukan Terpadu ({filteredLedger.length})
            </h2>
            <p className="mt-0.5 text-xs text-[#6B7280]">
              Menggabungkan penjualan kasir selesai secara otomatis dan pemasukan non-penjualan.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl border border-[#E5E7EB] bg-[#F4F6F5] p-0.5">
              {(
                [
                  { id: 'all', label: 'Semua' },
                  { id: 'pos_auto', label: 'Otomatis Kasir' },
                  { id: 'manual', label: 'Non-Penjualan' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  data-testid={`income-filter-${opt.id}`}
                  onClick={() => {
                    setSourceFilter(opt.id);
                    setCurrentPage(1);
                  }}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                    sourceFilter === opt.id
                      ? 'bg-white text-[#109A58] shadow-xs'
                      : 'text-[#6B7280] hover:text-[#1A2E26]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <SearchableSelect
              aria-label="Filter kategori pemasukan"
              data-testid="income-category-filter"
              value={categoryFilter}
              onChange={(e) => {
                setCategoryFilter(e.target.value as 'all' | 'pos_sales' | FinanceIncomeCategoryId);
                setCurrentPage(1);
              }}
              className="h-9 rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-semibold text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
            >
              <option value="all">Semua Kategori</option>
              <option value="pos_sales">Penjualan Kasir POS</option>
              {FINANCE_INCOME_CATEGORIES.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.label}
                </option>
              ))}
            </SearchableSelect>

            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6B7280]" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setCurrentPage(1);
                }}
                placeholder="Cari sumber / no. bukti..."
                aria-label="Cari pemasukan"
                className="h-9 w-52 rounded-xl border border-[#E5E7EB] bg-white pl-8 pr-3 text-xs text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
              />
            </div>
          </div>
        </div>

        <div className="divide-y divide-[#E5E7EB] md:hidden" data-testid="income-mobile-list">
          {paginatedLedger.items.length === 0 ? (
            <div className="px-4 py-8 text-center text-xs text-[#6B7280]">
              Belum ada catatan pemasukan yang sesuai filter.
            </div>
          ) : (
            paginatedLedger.items.map((row) => (
              <div key={row.id} className="space-y-2 px-4 py-3.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold text-[#1A2E26]">{row.sourceName}</p>
                    <p className="mt-0.5 text-[11px] text-[#6B7280]">
                      {row.sourceType === 'pos_auto' ? 'Otomatis · POS' : row.categoryLabel} ·{' '}
                      <span className="font-mono">{row.reference}</span>
                    </p>
                  </div>
                  <span className="shrink-0 font-bold text-[#109A58] tabular-nums">
                    +{formatRupiah(row.amount)}
                  </span>
                </div>
                <p className="text-[11px] text-[#6B7280] tabular-nums">
                  {formatDateTime(row.date)} · {row.paymentMethod} · {row.recordedBy}
                </p>
                {row.notes && <p className="text-[11px] text-[#6B7280]">{row.notes}</p>}
                {row.sourceType === 'manual' && row.manualRecordId && canEditFinance && (
                  <div className="flex items-center gap-2 pt-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        const record = incomeById.get(row.manualRecordId!);
                        if (record) setEditingIncome(record);
                      }}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#E5E7EB] px-2.5 text-[11px] font-semibold text-[#2563EB]"
                    >
                      <Pencil className="h-3 w-3" />
                      <span>Edit</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPendingDelete(row)}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#FECACA] px-2.5 text-[11px] font-semibold text-[#EF4444]"
                    >
                      <Trash2 className="h-3 w-3" />
                      <span>Hapus</span>
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>

        <div className="hidden overflow-x-auto md:block">
          <table className="w-full text-left text-xs" data-testid="income-ledger-table">
            <thead>
              <tr className="border-b border-[#E5E7EB] bg-[#F9FAFB] text-[11px] font-semibold uppercase tracking-wide text-[#6B7280]">
                <th className="px-5 py-3">Tanggal</th>
                <th className="px-4 py-3">Sumber &amp; Kategori</th>
                <th className="px-4 py-3">No. Referensi</th>
                <th className="px-4 py-3">Metode</th>
                <th className="px-4 py-3 text-right">Nominal Masuk</th>
                <th className="px-5 py-3 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB]">
              {paginatedLedger.items.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-8 text-center text-xs text-[#6B7280]">
                    Belum ada catatan pemasukan yang sesuai filter.
                  </td>
                </tr>
              ) : (
                paginatedLedger.items.map((row) => (
                  <tr key={row.id} className="hover:bg-[#F9FAFB]/80 transition-colors">
                    <td className="px-5 py-3.5 whitespace-nowrap text-[#4B5563] tabular-nums">
                      {formatDateTime(row.date)}
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {row.sourceType === 'pos_auto' ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#E6F5EE] px-2 py-0.5 text-[10px] font-semibold text-[#109A58]">
                            <ArrowUpRight className="h-3 w-3" />
                            Otomatis · Kasir POS
                          </span>
                        ) : (
                          <span className="inline-flex items-center rounded-full bg-[#EFF6FF] px-2 py-0.5 text-[10px] font-semibold text-[#2563EB]">
                            {row.categoryLabel}
                          </span>
                        )}
                      </div>
                      <p className="mt-1 font-semibold text-[#1A2E26]">{row.sourceName}</p>
                      {row.notes && (
                        <p className="mt-0.5 text-[11px] text-[#6B7280]">{row.notes}</p>
                      )}
                    </td>
                    <td className="px-4 py-3.5 whitespace-nowrap font-mono text-[11px] font-semibold text-[#4B5563]">
                      {row.reference}
                    </td>
                    <td className="px-4 py-3.5 whitespace-nowrap text-[#4B5563]">
                      <div>{row.paymentMethod}</div>
                      <div className="text-[11px] text-[#9CA3AF]">Oleh {row.recordedBy}</div>
                    </td>
                    <td className="px-4 py-3.5 text-right whitespace-nowrap font-bold text-[#109A58] tabular-nums">
                      +{formatRupiah(row.amount)}
                    </td>
                    <td className="px-5 py-3.5 text-right whitespace-nowrap">
                      {row.sourceType === 'manual' && row.manualRecordId ? (
                        canEditFinance ? (
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              data-testid={`edit-income-btn-${row.manualRecordId}`}
                              onClick={() => {
                                const record = incomeById.get(row.manualRecordId!);
                                if (record) setEditingIncome(record);
                              }}
                              aria-label={`Edit pemasukan ${row.sourceName}`}
                              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-[#2563EB] hover:bg-[#EFF6FF]"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                              <span>Edit</span>
                            </button>
                            <button
                              type="button"
                              data-testid={`delete-income-btn-${row.manualRecordId}`}
                              onClick={() => setPendingDelete(row)}
                              aria-label={`Hapus pemasukan ${row.sourceName}`}
                              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-[#EF4444] hover:bg-[#FEF2F2]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              <span>Hapus</span>
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] text-[#9CA3AF]">Hanya Owner</span>
                        )
                      ) : (
                        <span className="text-[11px] text-[#9CA3AF]">Tersinkron POS</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <DataTablePagination
          currentPage={paginatedLedger.currentPage}
          totalPages={paginatedLedger.totalPages}
          totalItems={paginatedLedger.totalItems}
          startIndex={paginatedLedger.startIndex}
          endIndex={paginatedLedger.endIndex}
          pageSize={paginatedLedger.pageSize}
          onPageChange={setCurrentPage}
          onPageSizeChange={setPageSize}
          itemLabel="catatan pemasukan"
        />
      </div>

      {editingIncome && canEditFinance && (
        <EditIncomeModal
          income={editingIncome}
          actorName={actor.name}
          onClose={() => setEditingIncome(null)}
          onSave={async (patch) => {
            const res = await onUpdateIncome({
              incomeId: editingIncome.id,
              patch,
              actor,
            });
            if (res.ok && res.income) {
              setSavedMsg(
                `Pemasukan "${res.income.source_name}" (${res.income.reference_number}) berhasil diperbarui dan dicatat di Log Aktivitas atas nama ${actor.name}.`
              );
              setErrorMsg(null);
              window.setTimeout(() => setSavedMsg(null), 6500);
            }
            return res;
          }}
        />
      )}

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        variant="danger"
        title="Hapus Catatan Pemasukan?"
        description={
          pendingDelete ? (
            <span>
              Catatan pemasukan <strong>{pendingDelete.categoryLabel}</strong> dari{' '}
              <strong>{pendingDelete.sourceName}</strong> sebesar{' '}
              <strong>{formatRupiah(pendingDelete.amount)}</strong> akan dihapus dari laporan
              keuangan dan dicatat ke <strong>Log Aktivitas Sistem</strong> atas nama{' '}
              <strong>{actor.name}</strong>.
            </span>
          ) : null
        }
        confirmLabel="Ya, Hapus Pemasukan"
        onCancel={() => setPendingDelete(null)}
        onConfirm={async () => {
          if (pendingDelete?.manualRecordId) {
            const res = await onDeleteIncome(pendingDelete.manualRecordId, actor);
            if (res.ok) {
              setSavedMsg(
                `Pemasukan "${pendingDelete.sourceName}" (${pendingDelete.reference}) berhasil dihapus dan dicatat di Log Aktivitas atas nama ${actor.name}.`
              );
              setErrorMsg(null);
              window.setTimeout(() => setSavedMsg(null), 6500);
            } else {
              setErrorMsg(res.error ?? 'Gagal menghapus catatan pemasukan.');
            }
          }
          setPendingDelete(null);
        }}
      />
    </div>
  );
}
