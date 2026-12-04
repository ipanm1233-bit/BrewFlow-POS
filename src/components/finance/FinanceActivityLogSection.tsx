import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  History,
  Pencil,
  Search,
  ShieldCheck,
  Trash2,
  UserCheck,
} from 'lucide-react';
import type {
  FinanceActivityAction,
  FinanceActivityLogEntry,
  FinanceActivityTargetType,
  UserRole,
} from '../../types';
import { formatDateTime, formatRupiah } from '../../utils/format';
import { DEFAULT_PAGE_SIZE, paginateItems } from '../../utils/pagination';
import { DataTablePagination } from '../common/DataTablePagination';
import { SearchableSelect } from '../common/SearchableSelect';

interface FinanceActivityLogSectionProps {
  logs: FinanceActivityLogEntry[];
}

function getRoleLabel(role: UserRole): string {
  if (role === 'owner') return 'Owner';
  if (role === 'manager') return 'Manager';
  return 'Kasir';
}

export function FinanceActivityLogSection({ logs }: FinanceActivityLogSectionProps) {
  const [actionFilter, setActionFilter] = useState<'all' | FinanceActivityAction>('all');
  const [targetFilter, setTargetFilter] = useState<'all' | FinanceActivityTargetType>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);

  const summary = useMemo(() => {
    let editCount = 0;
    let deleteCount = 0;
    for (const log of logs) {
      if (log.action === 'edit') editCount += 1;
      else deleteCount += 1;
    }
    return {
      total: logs.length,
      editCount,
      deleteCount,
    };
  }, [logs]);

  const filteredLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return logs.filter((log) => {
      if (actionFilter !== 'all' && log.action !== actionFilter) return false;
      if (targetFilter !== 'all' && log.target_type !== targetFilter) return false;
      if (!q) return true;
      return (
        log.actor_name.toLowerCase().includes(q) ||
        log.reference_number.toLowerCase().includes(q) ||
        log.record_title.toLowerCase().includes(q) ||
        log.summary.toLowerCase().includes(q)
      );
    });
  }, [logs, actionFilter, targetFilter, searchQuery]);

  const paginatedLogs = useMemo(
    () => paginateItems(filteredLogs, currentPage, pageSize),
    [filteredLogs, currentPage, pageSize]
  );

  return (
    <div className="space-y-5" data-testid="finance-activity-log-section">
      {/* Audit Summary Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] p-4">
          <p className="text-xs font-medium text-[#6B7280]">Total Aktivitas Tercatat</p>
          <p className="mt-1.5 text-xl font-bold text-[#1A2E26] tabular-nums">{summary.total}</p>
          <p className="mt-1 text-[11px] text-[#6B7280]">
            Semua riwayat edit &amp; hapus data keuangan
          </p>
        </div>

        <div className="rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] p-4">
          <p className="text-xs font-medium text-[#6B7280]">Data Keuangan Diedit</p>
          <p className="mt-1.5 text-xl font-bold text-[#2563EB] tabular-nums">
            {summary.editCount}
          </p>
          <p className="mt-1 text-[11px] text-[#6B7280]">
            Perubahan nominal, kategori, atau item
          </p>
        </div>

        <div className="rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] p-4">
          <p className="text-xs font-medium text-[#6B7280]">Data Keuangan Dihapus</p>
          <p className="mt-1.5 text-xl font-bold text-[#EF4444] tabular-nums">
            {summary.deleteCount}
          </p>
          <p className="mt-1 text-[11px] text-[#6B7280]">
            Tersimpan permanen sebagai jejak audit
          </p>
        </div>
      </div>

      {/* Audit Policy Note */}
      <div className="flex items-start gap-2.5 rounded-2xl border border-[#109A58]/25 bg-[#E6F5EE]/45 px-4 py-3 text-xs text-[#065F46]">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#109A58]" />
        <p className="leading-relaxed">
          Hanya role <strong>Owner</strong> yang dapat mengedit atau menghapus data pemasukan dan
          pengeluaran. Setiap perubahan maupun penghapusan otomatis tercatat bersama nama pelaku,
          nominal sebelum/sesudah, dan waktu kejadian.
        </p>
      </div>

      {/* Filter & Activity List Card */}
      <div className="overflow-hidden rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E7EB] px-5 py-4">
          <div>
            <h2 className="text-sm font-semibold text-[#1A2E26]">
              Log Aktivitas Sistem Keuangan ({filteredLogs.length})
            </h2>
            <p className="mt-0.5 text-xs text-[#6B7280]">
              Menampilkan siapa yang mengedit atau menghapus catatan pemasukan &amp; pengeluaran.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl border border-[#E5E7EB] bg-[#F4F6F5] p-0.5">
              {(
                [
                  { id: 'all', label: 'Semua' },
                  { id: 'edit', label: 'Diedit' },
                  { id: 'delete', label: 'Dihapus' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  data-testid={`activity-filter-action-${opt.id}`}
                  onClick={() => {
                    setActionFilter(opt.id);
                    setCurrentPage(1);
                  }}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                    actionFilter === opt.id
                      ? 'bg-white text-[#109A58] shadow-xs'
                      : 'text-[#6B7280] hover:text-[#1A2E26]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <SearchableSelect
              aria-label="Filter jenis transaksi"
              value={targetFilter}
              onChange={(e) => {
                setTargetFilter(e.target.value as 'all' | FinanceActivityTargetType);
                setCurrentPage(1);
              }}
              className="h-9 rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-semibold text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
            >
              <option value="all">Semua Jenis</option>
              <option value="income">Pemasukan</option>
              <option value="expense">Pengeluaran</option>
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
                placeholder="Cari pelaku / no. nota..."
                aria-label="Cari log aktivitas keuangan"
                className="h-9 w-52 rounded-xl border border-[#E5E7EB] bg-white pl-8 pr-3 text-xs text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
              />
            </div>
          </div>
        </div>

        {filteredLogs.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#F4F6F5] text-[#9CA3AF]">
              <History className="h-5 w-5" />
            </div>
            <p className="mt-3 text-sm font-semibold text-[#1A2E26]">
              Belum ada log aktivitas keuangan
            </p>
            <p className="mt-1 max-w-md text-xs text-[#6B7280]">
              Setiap kali Owner mengedit atau menghapus data pemasukan maupun pengeluaran, jejak
              lengkap beserta nama pelakunya akan muncul otomatis di sini.
            </p>
          </div>
        ) : (
          <>
            <div className="divide-y divide-[#E5E7EB]">
              {paginatedLogs.items.map((log) => {
              const isDelete = log.action === 'delete';
              const targetLabel = log.target_type === 'income' ? 'Pemasukan' : 'Pengeluaran';
              const actorActionText = isDelete ? 'Dihapus oleh' : 'Diedit oleh';
              return (
                <div
                  key={log.id}
                  data-testid="finance-activity-log-item"
                  className="flex flex-col gap-2.5 px-5 py-4 transition-colors hover:bg-[#F9FAFB]/80 sm:flex-row sm:items-start sm:justify-between"
                >
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                          isDelete
                            ? 'bg-[#FEF2F2] text-[#DC2626]'
                            : 'bg-[#EFF6FF] text-[#2563EB]'
                        }`}
                      >
                        {isDelete ? (
                          <Trash2 className="h-3 w-3" />
                        ) : (
                          <Pencil className="h-3 w-3" />
                        )}
                        <span>{isDelete ? 'Dihapus' : 'Diedit'}</span>
                      </span>

                      <span className="rounded-md bg-[#F4F6F5] px-2 py-0.5 text-[11px] font-semibold text-[#374151]">
                        {targetLabel}
                      </span>

                      <span className="font-mono text-[11px] font-semibold text-[#4B5563]">
                        {log.reference_number}
                      </span>
                    </div>

                    <p className="text-sm font-semibold text-[#1A2E26]">{log.record_title}</p>
                    <p className="text-xs leading-relaxed text-[#4B5563]">{log.summary}</p>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5 text-[11px] text-[#6B7280]">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-[#1A2E26]">
                        <UserCheck className="h-3.5 w-3.5 text-[#109A58]" />
                        <span>
                          {actorActionText} {log.actor_name} ({getRoleLabel(log.actor_role)})
                        </span>
                      </span>
                      <span className="tabular-nums">{formatDateTime(log.created_at)}</span>
                    </div>
                  </div>

                  <div className="shrink-0 text-left sm:text-right">
                    {log.action === 'edit' &&
                    log.amount_after !== undefined &&
                    log.amount_after !== log.amount_before ? (
                      <div className="inline-flex items-center gap-1.5 text-xs font-bold tabular-nums">
                        <span className="text-[#9CA3AF] line-through">
                          {formatRupiah(log.amount_before)}
                        </span>
                        <ArrowRight className="h-3.5 w-3.5 text-[#6B7280]" />
                        <span className="text-[#1A2E26]">{formatRupiah(log.amount_after)}</span>
                      </div>
                    ) : (
                      <p
                        className={`text-sm font-bold tabular-nums ${
                          isDelete ? 'text-[#DC2626] line-through' : 'text-[#1A2E26]'
                        }`}
                      >
                        {formatRupiah(log.amount_before)}
                      </p>
                    )}
                    <p className="mt-0.5 text-[10px] font-medium text-[#9CA3AF]">
                      {isDelete ? 'Nominal dihapus' : 'Nominal tercatat'}
                    </p>
                  </div>
                </div>
              );
            })}
            </div>
            <DataTablePagination
              currentPage={paginatedLogs.currentPage}
              totalPages={paginatedLogs.totalPages}
              totalItems={paginatedLogs.totalItems}
              startIndex={paginatedLogs.startIndex}
              endIndex={paginatedLogs.endIndex}
              pageSize={paginatedLogs.pageSize}
              onPageChange={setCurrentPage}
              onPageSizeChange={setPageSize}
              itemLabel="aktivitas"
            />
          </>
        )}
      </div>
    </div>
  );
}
