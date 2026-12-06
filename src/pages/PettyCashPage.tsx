import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownCircle,
  ArrowUpCircle,
  Banknote,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  FileSpreadsheet,
  FileText,
  Plus,
  Printer,
  Search,
  Settings2,
  Trash2,
  UserCheck,
  X,
  XCircle,
} from 'lucide-react';
import { ConfirmDialog } from '../components/common/ConfirmDialog';
import { DataTablePagination } from '../components/common/DataTablePagination';
import { ModalPortal } from '../components/common/ModalPortal';
import { ModuleRefreshButton } from '../components/common/ModuleRefreshButton';
import { useAuth } from '../context/AuthContext';
import { useStore } from '../context/StoreContext';
import type { PettyCashCategoryId, PettyCashEntryType, PettyCashTransaction } from '../types';
import {
  downloadCsvFile,
  downloadExcelWorkbook,
  getCsvFileName,
} from '../utils/excelExport';
import { formatDateTime, formatPercent, formatRupiah } from '../utils/format';
import { DEFAULT_PAGE_SIZE, paginateItems } from '../utils/pagination';
import {
  PETTY_CASH_CATEGORIES,
  buildWeeklyPettyCashExcelData,
  calculateWeeklyPettyCashReport,
  getMondayOfWeek,
  getPettyCashCategoryLabel,
  resolvePettyCashApprovalStatus,
  shiftWeekStart,
} from '../utils/pettyCash';
import { getRoleDisplayLabel } from '../utils/rbac';
import { SearchableSelect } from '../components/common/SearchableSelect';

function toLocalDateInputValue(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function PettyCashPage() {
  const { user } = useAuth();
  const {
    pettyCashTransactions,
    pettyCashWeeklyBudgets,
    defaultWeeklyPettyCashBudget,
    setWeeklyPettyCashBudget,
    addPettyCashTransaction,
    deletePettyCashTransaction,
    settings,
  } = useStore();

  const currentWeekMonday = useMemo(() => getMondayOfWeek(new Date()), []);
  const [selectedWeekStart, setSelectedWeekStart] = useState<string>(currentWeekMonday);

  // Weekly report calculation
  const weeklyReport = useMemo(
    () =>
      calculateWeeklyPettyCashReport({
        weekStart: selectedWeekStart,
        transactions: pettyCashTransactions,
        weeklyBudgets: pettyCashWeeklyBudgets,
        defaultWeeklyBudget: defaultWeeklyPettyCashBudget,
      }),
    [selectedWeekStart, pettyCashTransactions, pettyCashWeeklyBudgets, defaultWeeklyPettyCashBudget]
  );

  // Filters for transaction ledger
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<PettyCashCategoryId | 'all'>('all');
  const [typeFilter, setTypeFilter] = useState<PettyCashEntryType | 'all'>('all');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);

  // Modals & forms
  const [budgetModalOpen, setBudgetModalOpen] = useState(false);
  const [budgetAmountInput, setBudgetAmountInput] = useState('');
  const [openingBalanceInput, setOpeningBalanceInput] = useState('');
  const [budgetNotesInput, setBudgetNotesInput] = useState('');

  const [txModalType, setTxModalType] = useState<PettyCashEntryType | null>(null);
  const [txCategory, setTxCategory] = useState<PettyCashCategoryId>('es_batu_air');
  const [txTitle, setTxTitle] = useState('');
  const [txRecipient, setTxRecipient] = useState('');
  const [txAmount, setTxAmount] = useState('');
  const [txDate, setTxDate] = useState(() => toLocalDateInputValue());
  const [txReceiptNote, setTxReceiptNote] = useState('');
  const [txNotes, setTxNotes] = useState('');

  const [pendingDelete, setPendingDelete] = useState<PettyCashTransaction | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const filteredTransactions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return weeklyReport.transactions.filter((tx) => {
      if (typeFilter !== 'all' && tx.entry_type !== typeFilter) return false;
      if (categoryFilter !== 'all' && tx.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        tx.title.toLowerCase().includes(q) ||
        tx.reference_number.toLowerCase().includes(q) ||
        (tx.recipient || '').toLowerCase().includes(q) ||
        tx.recorded_by_name.toLowerCase().includes(q) ||
        getPettyCashCategoryLabel(tx.category).toLowerCase().includes(q)
      );
    });
  }, [weeklyReport.transactions, searchQuery, categoryFilter, typeFilter]);

  const paginated = useMemo(
    () => paginateItems(filteredTransactions, page, pageSize),
    [filteredTransactions, page, pageSize]
  );

  if (!user) return null;

  const actor = { id: user.id, name: user.full_name, role: user.role };

  const flashNotice = (msg: string) => {
    setStatusNotice(msg);
    setErrorMsg(null);
    window.setTimeout(() => setStatusNotice(null), 6000);
  };

  const openBudgetModal = () => {
    setBudgetAmountInput(String(weeklyReport.allocatedBudget));
    setOpeningBalanceInput(String(weeklyReport.openingBalance));
    setBudgetNotesInput(weeklyReport.budgetNotes ?? '');
    setErrorMsg(null);
    setBudgetModalOpen(true);
  };

  const handleSaveWeeklyBudget = (e: React.FormEvent) => {
    e.preventDefault();
    const numericBudget = Number(budgetAmountInput.replace(/[^\d]/g, ''));
    const numericOpening = Number(openingBalanceInput.replace(/[^\d]/g, '') || '0');
    if (!Number.isFinite(numericBudget) || numericBudget < 0) {
      setErrorMsg('Masukkan nominal alokasi petty cash yang valid.');
      return;
    }

    const res = setWeeklyPettyCashBudget({
      weekStart: weeklyReport.weekStart,
      allocatedAmount: numericBudget,
      openingBalance: numericOpening,
      notes: budgetNotesInput,
      actor,
    });
    if (!res.ok) {
      setErrorMsg(res.error ?? 'Gagal menyimpan anggaran petty cash mingguan.');
      return;
    }
    setBudgetModalOpen(false);
    flashNotice(
      `Petty cash minggu ${weeklyReport.weekLabel} berhasil ditetapkan sebesar ${formatRupiah(numericBudget)} oleh ${user.full_name}.`
    );
  };

  const openTxModal = (entryType: PettyCashEntryType) => {
    setTxModalType(entryType);
    setTxCategory(entryType === 'topup' ? 'lainnya' : 'es_batu_air');
    setTxTitle('');
    setTxRecipient('');
    setTxAmount('');
    // Default transaction date inside the currently viewed week if not current week
    const todayYmd = toLocalDateInputValue();
    const defaultDate =
      todayYmd >= weeklyReport.weekStart && todayYmd <= weeklyReport.weekEnd
        ? todayYmd
        : weeklyReport.weekStart;
    setTxDate(defaultDate);
    setTxReceiptNote('');
    setTxNotes('');
    setErrorMsg(null);
  };

  const handleSubmitTx = (e: React.FormEvent) => {
    e.preventDefault();
    if (!txModalType) return;
    const numericAmount = Number(txAmount.replace(/[^\d]/g, ''));
    if (!txTitle.trim()) {
      setErrorMsg('Keperluan / deskripsi transaksi wajib diisi.');
      return;
    }
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      setErrorMsg('Nominal harus lebih besar dari Rp 0.');
      return;
    }

    const now = new Date();
    const timePart = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:00`;
    const dateIso = txDate ? new Date(`${txDate}T${timePart}`).toISOString() : now.toISOString();

    const res = addPettyCashTransaction({
      entryType: txModalType,
      category: txCategory,
      title: txTitle,
      recipient: txRecipient,
      amount: numericAmount,
      transactionDate: dateIso,
      receiptNote: txReceiptNote,
      notes: txNotes,
      actor,
    });
    if (!res.ok) {
      setErrorMsg(res.error ?? 'Gagal menyimpan transaksi petty cash.');
      return;
    }

    // Jump to the week of the recorded transaction so user immediately sees it
    const txWeekStart = getMondayOfWeek(dateIso);
    if (txWeekStart !== selectedWeekStart) {
      setSelectedWeekStart(txWeekStart);
    }
    setPage(1);
    setTxModalType(null);
    const needsOwnerApproval = user.role !== 'owner';
    flashNotice(
      txModalType === 'topup'
        ? `Penambahan saldo petty cash ${formatRupiah(numericAmount)} berhasil dicatat (${res.transaction?.reference_number})${needsOwnerApproval ? ' dan dikirim ke Keuangan untuk konfirmasi Owner.' : '.'}`
        : `Pengeluaran petty cash "${txTitle.trim()}" sebesar ${formatRupiah(numericAmount)} berhasil dicatat${needsOwnerApproval ? ' dan dikirim ke Keuangan untuk konfirmasi Owner.' : '.'}`
    );
  };

  const handleDeleteConfirmed = () => {
    if (!pendingDelete) return;
    const res = deletePettyCashTransaction({
      transactionId: pendingDelete.id,
      actor,
    });
    if (!res.ok) {
      setErrorMsg(res.error ?? 'Gagal menghapus transaksi petty cash.');
    } else {
      flashNotice(`Transaksi ${pendingDelete.reference_number} berhasil dihapus.`);
    }
    setPendingDelete(null);
  };

  const handleDownloadWeeklyExcel = () => {
    const payload = buildWeeklyPettyCashExcelData({
      report: weeklyReport,
      shopName: settings.shopName,
    });
    downloadExcelWorkbook(payload);
    flashNotice(`Laporan Mingguan Petty Cash Excel (${payload.fileName}) berhasil diunduh.`);
  };

  const handleDownloadWeeklyCsv = () => {
    const payload = buildWeeklyPettyCashExcelData({
      report: weeklyReport,
      shopName: settings.shopName,
    });
    downloadCsvFile(payload);
    flashNotice(`Laporan Mingguan Petty Cash CSV (${getCsvFileName(payload.fileName)}) berhasil diunduh.`);
  };

  const maxDailyExpense = Math.max(
    1,
    ...weeklyReport.dailyBreakdown.map((d) => d.expenseTotal)
  );
  const progressWidth = Math.min(100, Math.max(0, weeklyReport.usagePercent));
  const progressColor = weeklyReport.isOverBudget
    ? 'bg-[#EF4444]'
    : weeklyReport.usagePercent >= 80
      ? 'bg-[#F59E0B]'
      : 'bg-[#109A58]';

  const isViewingCurrentWeek = selectedWeekStart === currentWeekMonday;

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-4 lg:p-6">
      {/* Page Header + Week Navigator */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold text-[#1A2E26]">
            Petty Cash &amp; Laporan Mingguan
          </h1>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2 lg:flex-nowrap">
          <ModuleRefreshButton />
          <button
            type="button"
            data-testid="petty-cash-export-excel"
            onClick={handleDownloadWeeklyExcel}
            className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-[#109A58] bg-white px-3.5 text-xs font-semibold text-[#109A58] transition-colors hover:bg-[#E6F5EE] whitespace-nowrap"
          >
            <FileSpreadsheet className="h-4 w-4" />
            <span>Export Mingguan (.xlsx)</span>
          </button>
          <button
            type="button"
            data-testid="petty-cash-export-csv"
            onClick={handleDownloadWeeklyCsv}
            className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-[#E5E7EB] bg-white px-3.5 text-xs font-semibold text-[#1A2E26] transition-colors hover:bg-[#F4F6F5] whitespace-nowrap"
          >
            <FileText className="h-4 w-4 text-[#6B7280]" />
            <span>CSV</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-[#E5E7EB] bg-white px-3.5 text-xs font-semibold text-[#1A2E26] transition-colors hover:bg-[#F4F6F5] whitespace-nowrap"
          >
            <Printer className="h-4 w-4 text-[#6B7280]" />
            <span>Cetak</span>
          </button>
        </div>
      </div>

      {/* Notices */}
      {statusNotice && (
        <div
          role="status"
          data-testid="petty-cash-status-notice"
          className="flex items-center gap-2 rounded-xl border border-[#109A58]/30 bg-[#E6F5EE] px-4 py-3 text-xs font-semibold text-[#0E7A45]"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{statusNotice}</span>
        </div>
      )}
      {errorMsg && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-[#EF4444]/30 bg-[#FEF2F2] px-4 py-3 text-xs font-semibold text-[#DC2626]"
        >
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Week Selector & Cashier Action Bar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-[#E5E7EB] bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center rounded-xl border border-[#E5E7EB] bg-[#F4F6F5] p-1">
            <button
              type="button"
              aria-label="Minggu sebelumnya"
              data-testid="petty-cash-prev-week"
              onClick={() => {
                setSelectedWeekStart((prev) => shiftWeekStart(prev, -1));
                setPage(1);
              }}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[#1A2E26] hover:bg-white"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <div className="flex items-center gap-1.5 px-3 text-xs font-semibold text-[#1A2E26]">
              <Calendar className="h-3.5 w-3.5 text-[#109A58]" />
              <span data-testid="petty-cash-week-label">{weeklyReport.weekLabel}</span>
            </div>
            <button
              type="button"
              aria-label="Minggu berikutnya"
              data-testid="petty-cash-next-week"
              onClick={() => {
                setSelectedWeekStart((prev) => shiftWeekStart(prev, 1));
                setPage(1);
              }}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[#1A2E26] hover:bg-white"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          {!isViewingCurrentWeek && (
            <button
              type="button"
              onClick={() => {
                setSelectedWeekStart(currentWeekMonday);
                setPage(1);
              }}
              className="rounded-xl border border-[#E5E7EB] bg-white px-3 py-2 text-xs font-semibold text-[#109A58] hover:bg-[#E6F5EE]"
            >
              Minggu Ini
            </button>
          )}

          <label className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5E7EB] bg-white px-2.5 py-1.5 text-xs text-[#6B7280]">
            <span>Lompat Tanggal:</span>
            <input
              type="date"
              aria-label="Pilih tanggal untuk membuka minggu petty cash"
              value={weeklyReport.weekStart}
              onChange={(e) => {
                if (e.target.value) {
                  setSelectedWeekStart(getMondayOfWeek(e.target.value));
                  setPage(1);
                }
              }}
              className="bg-transparent font-semibold text-[#1A2E26] focus:outline-none"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="petty-cash-set-budget-btn"
            onClick={openBudgetModal}
            className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-[#1A2E26]/15 bg-[#F4F6F5] px-3.5 text-xs font-semibold text-[#1A2E26] transition-colors hover:bg-[#E6F5EE] hover:text-[#109A58] whitespace-nowrap"
          >
            <Settings2 className="h-4 w-4" />
            <span>Tentukan Petty Cash</span>
          </button>
          <button
            type="button"
            data-testid="petty-cash-add-topup-btn"
            onClick={() => openTxModal('topup')}
            className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-[#109A58] bg-white px-3.5 text-xs font-semibold text-[#109A58] transition-colors hover:bg-[#E6F5EE] whitespace-nowrap"
          >
            <ArrowUpCircle className="h-4 w-4" />
            <span>Top-Up Kas Kecil</span>
          </button>
          <button
            type="button"
            data-testid="petty-cash-add-expense-btn"
            onClick={() => openTxModal('expense')}
            className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#109A58] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#0D8A4E] whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            <span>Catat Pengeluaran</span>
          </button>
        </div>
      </div>

      {/* Printable Weekly Report Body */}
      <div id="brewflow-print-area" className="space-y-6">
        {/* 4 KPI Summary Cards */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-[#E5E7EB] bg-white p-5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-medium text-[#6B7280]">Alokasi Petty Cash Mingguan</p>
              <Banknote className="h-4 w-4 text-[#109A58]" />
            </div>
            <p
              data-testid="petty-cash-kpi-budget"
              className="mt-2 text-2xl font-bold text-[#1A2E26] tabular-nums"
            >
              {formatRupiah(weeklyReport.allocatedBudget)}
            </p>
            <p className="mt-1.5 flex items-center gap-1 text-[11px] text-[#6B7280]">
              <UserCheck className="h-3.5 w-3.5 text-[#109A58]" />
              <span>
                Ditentukan: <strong className="text-[#1A2E26]">{weeklyReport.budgetSetByName}</strong>
              </span>
            </p>
          </div>

          <div className="rounded-2xl border border-[#E5E7EB] bg-white p-5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-medium text-[#6B7280]">Total Dana Tersedia</p>
              <ArrowUpCircle className="h-4 w-4 text-[#109A58]" />
            </div>
            <p className="mt-2 text-2xl font-bold text-[#1A2E26] tabular-nums">
              {formatRupiah(weeklyReport.totalAvailableFunds)}
            </p>
            <p className="mt-1.5 text-[11px] text-[#6B7280] tabular-nums">
              Saldo awal {formatRupiah(weeklyReport.openingBalance)} · Top-up{' '}
              {formatRupiah(weeklyReport.totalTopUp)}
            </p>
          </div>

          <div className="rounded-2xl border border-[#E5E7EB] bg-white p-5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-medium text-[#6B7280]">Terpakai Minggu Ini</p>
              <ArrowDownCircle className="h-4 w-4 text-[#D97706]" />
            </div>
            <p
              data-testid="petty-cash-kpi-expense"
              className="mt-2 text-2xl font-bold text-[#D97706] tabular-nums"
            >
              {formatRupiah(weeklyReport.totalExpense)}
            </p>
            <div className="mt-2 space-y-1">
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#F4F6F5]">
                <div
                  className={`h-full rounded-full transition-all ${progressColor}`}
                  style={{ width: `${progressWidth}%` }}
                />
              </div>
              <p className="text-[11px] text-[#6B7280] tabular-nums">
                {formatPercent(weeklyReport.usagePercent)} terpakai · {weeklyReport.expenseCount}{' '}
                transaksi
              </p>
            </div>
          </div>

          <div
            className={`rounded-2xl border p-5 ${
              weeklyReport.isOverBudget
                ? 'border-[#EF4444]/40 bg-[#FEF2F2]'
                : 'border-[#109A58]/30 bg-[#E6F5EE]/50'
            }`}
          >
            <p
              className={`text-xs font-medium ${
                weeklyReport.isOverBudget ? 'text-[#B91C1C]' : 'text-[#065F46]'
              }`}
            >
              Sisa Saldo Petty Cash
            </p>
            <p
              data-testid="petty-cash-kpi-remaining"
              className={`mt-2 text-2xl font-bold tabular-nums ${
                weeklyReport.isOverBudget ? 'text-[#DC2626]' : 'text-[#109A58]'
              }`}
            >
              {formatRupiah(weeklyReport.remainingBalance)}
            </p>
            <p
              className={`mt-1.5 text-[11px] ${
                weeklyReport.isOverBudget ? 'text-[#B91C1C]' : 'text-[#065F46]'
              }`}
            >
              {weeklyReport.isOverBudget
                ? 'Melebihi anggaran minggu ini — perlu top-up'
                : `Rata-rata ${formatRupiah(weeklyReport.averageDailyExpense)}/hari aktif`}
            </p>
          </div>
        </div>

        {/* Weekly Breakdown: Daily Usage (Mon-Sun) + Category Breakdown */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Daily Usage Mon-Sun */}
          <div className="rounded-2xl border border-[#E5E7EB] bg-white p-5 lg:col-span-7">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-[#1A2E26]">
                  Penggunaan Harian ({weeklyReport.weekLabel})
                </h2>
              </div>
              <span className="rounded-lg bg-[#F4F6F5] px-2.5 py-1 text-[11px] font-semibold text-[#1A2E26] tabular-nums">
                {weeklyReport.expenseCount} pengeluaran
              </span>
            </div>

            <div className="mt-4 space-y-2.5">
              {weeklyReport.dailyBreakdown.map((day) => {
                const widthPct =
                  day.expenseTotal > 0 ? Math.max(6, (day.expenseTotal / maxDailyExpense) * 100) : 0;
                return (
                  <div key={day.dateYmd} className="grid grid-cols-12 items-center gap-2 text-xs">
                    <div className="col-span-3 sm:col-span-3">
                      <p className="font-semibold text-[#1A2E26]">{day.dayName}</p>
                      <p className="text-[10px] text-[#6B7280]">{day.shortDate}</p>
                    </div>
                    <div className="col-span-5 sm:col-span-6">
                      <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#F4F6F5]">
                        <div
                          className="h-full rounded-full bg-[#109A58] transition-all"
                          style={{ width: `${widthPct}%` }}
                        />
                      </div>
                    </div>
                    <div className="col-span-4 text-right sm:col-span-3">
                      <p className="font-semibold text-[#1A2E26] tabular-nums">
                        {formatRupiah(day.expenseTotal)}
                      </p>
                      <p className="text-[10px] text-[#6B7280] tabular-nums">
                        {day.expenseCount > 0 ? `${day.expenseCount} trx` : '-'}
                        {day.topUpTotal > 0 ? ` · +${formatRupiah(day.topUpTotal)}` : ''}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Category Breakdown */}
          <div className="rounded-2xl border border-[#E5E7EB] bg-white p-5 lg:col-span-5">
            <h2 className="text-sm font-semibold text-[#1A2E26]">
              Rincian per Kategori Penggunaan
            </h2>
            <p className="text-xs text-[#6B7280]">
              Proporsi pengeluaran petty cash berdasarkan pos kebutuhan kasir
            </p>

            {weeklyReport.categoryBreakdown.length === 0 ? (
              <div className="mt-6 rounded-xl border border-dashed border-[#E5E7EB] bg-[#F9FAFB] p-6 text-center">
                <p className="text-xs font-medium text-[#6B7280]">
                  Belum ada pengeluaran petty cash pada minggu ini.
                </p>
              </div>
            ) : (
              <div className="mt-4 space-y-3">
                {weeklyReport.categoryBreakdown.map((cat) => (
                  <div key={cat.categoryId} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="truncate font-medium text-[#1A2E26]">
                        {cat.label}{' '}
                        <span className="text-[11px] text-[#6B7280]">({cat.count}x)</span>
                      </span>
                      <span className="shrink-0 font-semibold text-[#1A2E26] tabular-nums">
                        {formatRupiah(cat.total)}{' '}
                        <span className="text-[11px] font-normal text-[#6B7280]">
                          ({formatPercent(cat.sharePercent)})
                        </span>
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-[#F4F6F5]">
                      <div
                        className="h-full rounded-full bg-[#D97706]"
                        style={{ width: `${Math.min(100, Math.max(4, cat.sharePercent))}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}

            {weeklyReport.budgetNotes && (
              <div className="mt-4 rounded-xl bg-[#F4F6F5] px-3.5 py-2.5 text-xs text-[#4B5563]">
                <p className="text-[11px] font-semibold text-[#1A2E26]">
                  Catatan Alokasi Kasir ({weeklyReport.budgetSetByName}):
                </p>
                <p className="mt-0.5">{weeklyReport.budgetNotes}</p>
              </div>
            )}
          </div>
        </div>

        {/* Weekly Transactions Ledger */}
        <div className="rounded-2xl border border-[#E5E7EB] bg-white">
          <div className="flex flex-col gap-3 border-b border-[#E5E7EB] p-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-sm font-semibold text-[#1A2E26]">
                Daftar Transaksi Petty Cash ({weeklyReport.weekLabel})
              </h2>
              <p className="text-xs text-[#6B7280]">
                {filteredTransactions.length} transaksi tercatat pada minggu terpilih
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6B7280]" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setPage(1);
                  }}
                  placeholder="Cari keperluan, nota, kasir..."
                  className="h-9 w-full rounded-xl border border-[#E5E7EB] bg-[#F4F6F5] pl-8 pr-3 text-xs text-[#1A2E26] placeholder:text-[#9CA3AF] focus:border-[#109A58] focus:bg-white focus:outline-none sm:w-52"
                />
              </div>
              <SearchableSelect
                aria-label="Filter jenis transaksi petty cash"
                value={typeFilter}
                onChange={(e) => {
                  setTypeFilter(e.target.value as PettyCashEntryType | 'all');
                  setPage(1);
                }}
                className="h-9 rounded-xl border border-[#E5E7EB] bg-white px-2.5 text-xs font-medium text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
              >
                <option value="all">Semua Jenis</option>
                <option value="expense">Pengeluaran</option>
                <option value="topup">Top-Up / Isi Ulang</option>
              </SearchableSelect>
              <SearchableSelect
                aria-label="Filter kategori petty cash"
                value={categoryFilter}
                onChange={(e) => {
                  setCategoryFilter(e.target.value as PettyCashCategoryId | 'all');
                  setPage(1);
                }}
                className="h-9 rounded-xl border border-[#E5E7EB] bg-white px-2.5 text-xs font-medium text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
              >
                <option value="all">Semua Kategori</option>
                {PETTY_CASH_CATEGORIES.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </SearchableSelect>
            </div>
          </div>

          {paginated.items.length === 0 ? (
            <div className="p-8 text-center">
              <p className="text-sm font-medium text-[#1A2E26]">
                Belum ada transaksi petty cash minggu ini
              </p>
            </div>
          ) : (
            <>
              <div className="divide-y divide-[#E5E7EB] md:hidden" data-testid="petty-cash-mobile-list">
                {paginated.items.map((tx) => {
                  const isTopUp = tx.entry_type === 'topup';
                  const approvalStatus = resolvePettyCashApprovalStatus(tx);
                  const canDelete =
                    user.role === 'owner' ||
                    user.role === 'manager' ||
                    tx.recorded_by_id === user.id ||
                    tx.recorded_by_id === 'cashier-seed';
                  return (
                    <div key={tx.id} className="space-y-1.5 px-4 py-3.5 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-semibold text-[#1A2E26]">{tx.title}</p>
                          <p className="mt-0.5 text-[11px] text-[#6B7280] tabular-nums">
                            <span className={isTopUp ? 'font-semibold text-[#109A58]' : 'font-semibold text-[#B45309]'}>
                              {isTopUp ? 'Top-Up' : getPettyCashCategoryLabel(tx.category)}
                            </span>{' '}
                            · {tx.reference_number} · {formatDateTime(tx.transaction_date)}
                          </p>
                          <div className="mt-1">
                            {approvalStatus === 'pending' ? (
                              <span
                                data-testid={`petty-cash-status-${tx.id}`}
                                className="inline-flex items-center gap-1 rounded-md border border-[#FDE68A] bg-[#FFFBEB] px-1.5 py-0.5 text-[10px] font-semibold text-[#B45309]"
                              >
                                <Clock className="h-2.5 w-2.5" />
                                Menunggu Konfirmasi Owner
                              </span>
                            ) : approvalStatus === 'rejected' ? (
                              <span
                                data-testid={`petty-cash-status-${tx.id}`}
                                className="inline-flex items-center gap-1 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-1.5 py-0.5 text-[10px] font-semibold text-[#DC2626]"
                              >
                                <XCircle className="h-2.5 w-2.5" />
                                Ditolak Owner
                              </span>
                            ) : (
                              <span
                                data-testid={`petty-cash-status-${tx.id}`}
                                className="inline-flex items-center gap-1 rounded-md border border-[#A7F3D0] bg-[#E6F5EE] px-1.5 py-0.5 text-[10px] font-semibold text-[#0E7A45]"
                              >
                                <CheckCircle2 className="h-2.5 w-2.5" />
                                Terkonfirmasi Owner
                              </span>
                            )}
                          </div>
                        </div>
                        <span
                          className={`shrink-0 text-sm font-bold tabular-nums ${
                            approvalStatus === 'rejected'
                              ? 'text-[#9CA3AF] line-through'
                              : isTopUp
                                ? 'text-[#109A58]'
                                : 'text-[#1A2E26]'
                          }`}
                        >
                          {isTopUp ? '+' : '-'}
                          {formatRupiah(tx.amount)}
                        </span>
                      </div>
                      {(tx.recipient || tx.notes || tx.receipt_note || tx.finance_confirmation_note) && (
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
                      <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px] text-[#6B7280]">
                        <span>
                          {tx.recorded_by_name} · {getRoleDisplayLabel(tx.recorded_by_role)}
                        </span>
                        {canDelete && (
                          <button
                            type="button"
                            aria-label={`Hapus transaksi ${tx.title}`}
                            onClick={() => setPendingDelete(tx)}
                            className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-[#EF4444] hover:bg-[#FEF2F2]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>Hapus</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="hidden overflow-x-auto md:block">
                <table className="w-full min-w-[720px] text-left text-xs">
                <thead className="border-b border-[#E5E7EB] bg-[#F9FAFB] text-[11px] font-semibold uppercase tracking-wide text-[#6B7280]">
                  <tr>
                    <th className="px-4 py-3">Tanggal &amp; Ref</th>
                    <th className="px-4 py-3">Jenis &amp; Kategori</th>
                    <th className="px-4 py-3">Keperluan &amp; Penerima</th>
                    <th className="px-4 py-3">Dicatat Oleh</th>
                    <th className="px-4 py-3">Status Keuangan</th>
                    <th className="px-4 py-3 text-right">Nominal</th>
                    <th className="px-4 py-3 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E7EB]">
                  {paginated.items.map((tx) => {
                    const isTopUp = tx.entry_type === 'topup';
                    const approvalStatus = resolvePettyCashApprovalStatus(tx);
                    const canDelete =
                      user.role === 'owner' ||
                      user.role === 'manager' ||
                      tx.recorded_by_id === user.id ||
                      tx.recorded_by_id === 'cashier-seed';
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
                            className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                              isTopUp
                                ? 'bg-[#E6F5EE] text-[#0E7A45]'
                                : 'bg-[#FFFBEB] text-[#B45309]'
                            }`}
                          >
                            {isTopUp ? 'Top-Up Kas Kecil' : getPettyCashCategoryLabel(tx.category)}
                          </span>
                          {tx.receipt_note && (
                            <p className="mt-1 text-[11px] text-[#6B7280]">
                              Nota: {tx.receipt_note}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3 align-top">
                          <p className="font-medium text-[#1A2E26]">{tx.title}</p>
                          {(tx.recipient || tx.notes) && (
                            <p className="mt-0.5 text-[11px] text-[#6B7280]">
                              {[tx.recipient, tx.notes].filter(Boolean).join(' · ')}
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
                        <td className="px-4 py-3 align-top">
                          {approvalStatus === 'pending' ? (
                            <span
                              data-testid={`petty-cash-desktop-status-${tx.id}`}
                              className="inline-flex items-center gap-1 rounded-md border border-[#FDE68A] bg-[#FFFBEB] px-2 py-0.5 text-[11px] font-semibold text-[#B45309]"
                            >
                              <Clock className="h-3 w-3" />
                              Menunggu Owner
                            </span>
                          ) : approvalStatus === 'rejected' ? (
                            <span
                              data-testid={`petty-cash-desktop-status-${tx.id}`}
                              className="inline-flex items-center gap-1 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-2 py-0.5 text-[11px] font-semibold text-[#DC2626]"
                            >
                              <XCircle className="h-3 w-3" />
                              Ditolak
                            </span>
                          ) : (
                            <span
                              data-testid={`petty-cash-desktop-status-${tx.id}`}
                              className="inline-flex items-center gap-1 rounded-md border border-[#A7F3D0] bg-[#E6F5EE] px-2 py-0.5 text-[11px] font-semibold text-[#0E7A45]"
                            >
                              <CheckCircle2 className="h-3 w-3" />
                              Terkonfirmasi
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right align-top">
                          <span
                            className={`font-bold tabular-nums ${
                              approvalStatus === 'rejected'
                                ? 'text-[#9CA3AF] line-through'
                                : isTopUp
                                  ? 'text-[#109A58]'
                                  : 'text-[#1A2E26]'
                            }`}
                          >
                            {isTopUp ? '+' : '-'}
                            {formatRupiah(tx.amount)}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right align-top">
                          {canDelete && (
                            <button
                              type="button"
                              aria-label={`Hapus transaksi ${tx.title}`}
                              onClick={() => setPendingDelete(tx)}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#FEF2F2] hover:text-[#EF4444]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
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

          {filteredTransactions.length > 0 && (
            <DataTablePagination
              currentPage={paginated.currentPage}
              totalPages={paginated.totalPages}
              totalItems={paginated.totalItems}
              startIndex={paginated.startIndex}
              endIndex={paginated.endIndex}
              pageSize={pageSize}
              onPageChange={setPage}
              onPageSizeChange={(nextSize) => {
                setPageSize(nextSize);
                setPage(1);
              }}
              itemLabel="transaksi"
            />
          )}
        </div>
      </div>

      {/* Modal 1: Tentukan Alokasi Petty Cash Mingguan oleh Kasir */}
      {budgetModalOpen && (
        <ModalPortal>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="petty-cash-budget-modal-title"
            data-testid="petty-cash-budget-modal"
            className="fixed inset-0 z-[60] flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs"
          >
            <form
              onSubmit={handleSaveWeeklyBudget}
              className="w-full max-w-md overflow-hidden rounded-2xl border border-[#E5E7EB] bg-white shadow-2xl"
            >
              <div className="flex items-center justify-between border-b border-[#E5E7EB] px-5 py-4">
                <div>
                  <h2
                    id="petty-cash-budget-modal-title"
                    className="text-sm font-bold text-[#1A2E26]"
                  >
                    Tentukan Petty Cash Mingguan
                  </h2>
                  <p className="text-xs text-[#6B7280]">Periode: {weeklyReport.weekLabel}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setBudgetModalOpen(false)}
                  aria-label="Tutup modal alokasi petty cash"
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#F4F6F5]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="space-y-4 p-5">
                <div>
                  <label
                    htmlFor="pc-budget-amount"
                    className="block text-xs font-semibold text-[#1A2E26]"
                  >
                    Nominal Alokasi Petty Cash Mingguan (Rp) *
                  </label>
                  <input
                    id="pc-budget-amount"
                    data-testid="petty-cash-budget-input"
                    type="number"
                    min={0}
                    step={1000}
                    required
                    value={budgetAmountInput}
                    onChange={(e) => setBudgetAmountInput(e.target.value)}
                    placeholder="Contoh: 500000"
                    className="mt-1.5 h-10 w-full rounded-xl border border-[#E5E7EB] px-3 text-sm font-semibold text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                  />
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {[300000, 500000, 750000, 1000000].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setBudgetAmountInput(String(preset))}
                        className="rounded-lg border border-[#E5E7EB] bg-[#F4F6F5] px-2.5 py-1 text-[11px] font-semibold text-[#1A2E26] hover:border-[#109A58] hover:bg-[#E6F5EE] hover:text-[#109A58]"
                      >
                        {formatRupiah(preset)}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="pc-opening-balance"
                    className="block text-xs font-semibold text-[#1A2E26]"
                  >
                    Saldo Sisa Minggu Lalu / Saldo Awal (Opsional)
                  </label>
                  <input
                    id="pc-opening-balance"
                    type="number"
                    min={0}
                    step={1000}
                    value={openingBalanceInput}
                    onChange={(e) => setOpeningBalanceInput(e.target.value)}
                    placeholder="0"
                    className="mt-1.5 h-10 w-full rounded-xl border border-[#E5E7EB] px-3 text-sm text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="pc-budget-notes"
                    className="block text-xs font-semibold text-[#1A2E26]"
                  >
                    Catatan Penentuan Kasir
                  </label>
                  <textarea
                    id="pc-budget-notes"
                    rows={2}
                    value={budgetNotesInput}
                    onChange={(e) => setBudgetNotesInput(e.target.value)}
                    placeholder="Contoh: Tambah anggaran es batu untuk promo akhir pekan"
                    className="mt-1.5 w-full rounded-xl border border-[#E5E7EB] px-3 py-2 text-xs text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                  />
                </div>

                <div className="rounded-xl bg-[#F4F6F5] px-3.5 py-2.5 text-[11px] text-[#4B5563]">
                  Ditetapkan oleh:{' '}
                  <strong className="text-[#1A2E26]">
                    {user.full_name} ({getRoleDisplayLabel(user.role)})
                  </strong>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-[#E5E7EB] bg-[#F9FAFB] px-5 py-3.5">
                <button
                  type="button"
                  onClick={() => setBudgetModalOpen(false)}
                  className="h-9 rounded-xl border border-[#E5E7EB] bg-white px-4 text-xs font-semibold text-[#6B7280] hover:bg-[#F4F6F5]"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  data-testid="petty-cash-save-budget-btn"
                  className="h-9 rounded-xl bg-[#109A58] px-4 text-xs font-semibold text-white hover:bg-[#0D8A4E]"
                >
                  Simpan Alokasi Mingguan
                </button>
              </div>
            </form>
          </div>
        </ModalPortal>
      )}

      {/* Modal 2: Catat Pengeluaran atau Top-Up Petty Cash */}
      {txModalType && (
        <ModalPortal>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="petty-cash-tx-modal-title"
            data-testid="petty-cash-tx-modal"
            className="fixed inset-0 z-[60] flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs"
          >
            <form
              onSubmit={handleSubmitTx}
              className="w-full max-w-md overflow-hidden rounded-2xl border border-[#E5E7EB] bg-white shadow-2xl"
            >
              <div className="flex items-center justify-between border-b border-[#E5E7EB] px-5 py-4">
                <div>
                  <h2 id="petty-cash-tx-modal-title" className="text-sm font-bold text-[#1A2E26]">
                    {txModalType === 'topup'
                      ? 'Catat Isi Ulang / Top-Up Petty Cash'
                      : 'Catat Pengeluaran Petty Cash'}
                  </h2>
                  <p className="text-xs text-[#6B7280]">
                    Otomatis masuk ke Laporan Mingguan &amp; Laporan Bulanan Store
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setTxModalType(null)}
                  aria-label="Tutup form transaksi petty cash"
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#F4F6F5]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="max-h-[72vh] space-y-3.5 overflow-y-auto p-5">
                {txModalType === 'expense' && (
                  <div>
                    <label
                      htmlFor="pc-tx-category"
                      className="block text-xs font-semibold text-[#1A2E26]"
                    >
                      Kategori Penggunaan *
                    </label>
                    <SearchableSelect
                      id="pc-tx-category"
                      data-testid="petty-cash-tx-category"
                      value={txCategory}
                      onChange={(e) => setTxCategory(e.target.value as PettyCashCategoryId)}
                      className="mt-1.5 h-10 w-full rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                    >
                      {PETTY_CASH_CATEGORIES.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.label}
                        </option>
                      ))}
                    </SearchableSelect>
                  </div>
                )}

                <div>
                  <label
                    htmlFor="pc-tx-title"
                    className="block text-xs font-semibold text-[#1A2E26]"
                  >
                    {txModalType === 'topup' ? 'Sumber / Keterangan Top-Up *' : 'Keperluan / Deskripsi *'}
                  </label>
                  <input
                    id="pc-tx-title"
                    data-testid="petty-cash-tx-title"
                    type="text"
                    required
                    value={txTitle}
                    onChange={(e) => setTxTitle(e.target.value)}
                    placeholder={
                      txModalType === 'topup'
                        ? 'Contoh: Isi ulang kas kecil dari kasir / owner'
                        : 'Contoh: Beli Es Batu Kristal 5 Bal'
                    }
                    className="mt-1.5 h-10 w-full rounded-xl border border-[#E5E7EB] px-3 text-xs text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="pc-tx-amount"
                      className="block text-xs font-semibold text-[#1A2E26]"
                    >
                      Nominal (Rp) *
                    </label>
                    <input
                      id="pc-tx-amount"
                      data-testid="petty-cash-tx-amount"
                      type="number"
                      min={1}
                      required
                      value={txAmount}
                      onChange={(e) => setTxAmount(e.target.value)}
                      placeholder="Contoh: 75000"
                      className="mt-1.5 h-10 w-full rounded-xl border border-[#E5E7EB] px-3 text-sm font-semibold text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="pc-tx-date"
                      className="block text-xs font-semibold text-[#1A2E26]"
                    >
                      Tanggal Transaksi *
                    </label>
                    <input
                      id="pc-tx-date"
                      type="date"
                      required
                      value={txDate}
                      onChange={(e) => setTxDate(e.target.value)}
                      className="mt-1.5 h-10 w-full rounded-xl border border-[#E5E7EB] px-3 text-xs font-medium text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="pc-tx-recipient"
                      className="block text-xs font-semibold text-[#1A2E26]"
                    >
                      {txModalType === 'topup' ? 'Pemberi Dana' : 'Toko / Penerima'}
                    </label>
                    <input
                      id="pc-tx-recipient"
                      data-testid="petty-cash-tx-recipient"
                      type="text"
                      value={txRecipient}
                      onChange={(e) => setTxRecipient(e.target.value)}
                      placeholder={txModalType === 'topup' ? 'Kas Utama / Owner' : 'Agen Es / Toko'}
                      className="mt-1.5 h-10 w-full rounded-xl border border-[#E5E7EB] px-3 text-xs text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="pc-tx-receipt"
                      className="block text-xs font-semibold text-[#1A2E26]"
                    >
                      No. Nota / Bukti (Opsional)
                    </label>
                    <input
                      id="pc-tx-receipt"
                      type="text"
                      value={txReceiptNote}
                      onChange={(e) => setTxReceiptNote(e.target.value)}
                      placeholder="Nota #001"
                      className="mt-1.5 h-10 w-full rounded-xl border border-[#E5E7EB] px-3 text-xs text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="pc-tx-notes"
                    className="block text-xs font-semibold text-[#1A2E26]"
                  >
                    Catatan Tambahan
                  </label>
                  <input
                    id="pc-tx-notes"
                    type="text"
                    value={txNotes}
                    onChange={(e) => setTxNotes(e.target.value)}
                    placeholder="Keterangan opsional..."
                    className="mt-1.5 h-10 w-full rounded-xl border border-[#E5E7EB] px-3 text-xs text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-[#E5E7EB] bg-[#F9FAFB] px-5 py-3.5">
                <button
                  type="button"
                  onClick={() => setTxModalType(null)}
                  className="h-9 rounded-xl border border-[#E5E7EB] bg-white px-4 text-xs font-semibold text-[#6B7280] hover:bg-[#F4F6F5]"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  data-testid="petty-cash-submit-tx-btn"
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#109A58] px-4 text-xs font-semibold text-white hover:bg-[#0D8A4E]"
                >
                  <Download className="h-3.5 w-3.5 rotate-180" />
                  <span>Simpan Transaksi</span>
                </button>
              </div>
            </form>
          </div>
        </ModalPortal>
      )}

      {/* Delete Confirmation */}
      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Hapus Transaksi Petty Cash?"
        description={
          pendingDelete
            ? `Transaksi "${pendingDelete.title}" (${pendingDelete.reference_number} · ${formatRupiah(pendingDelete.amount)}) akan dihapus dari laporan mingguan dan bulanan.`
            : ''
        }
        confirmLabel="Ya, Hapus"
        cancelLabel="Batal"
        variant="danger"
        onConfirm={handleDeleteConfirmed}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  );
}
