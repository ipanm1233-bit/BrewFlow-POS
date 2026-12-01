import React, { useMemo, useState } from 'react';
import { Check, Coffee, Search, UtensilsCrossed, X } from 'lucide-react';
import type {
  EmployeeAllowanceLog,
  EmployeeAllowanceQuota,
  UserProfile,
} from '../../types';
import {
  computeEmployeeAllowanceUsage,
  createDefaultAllowanceQuota,
} from '../../utils/employeeAllowance';
import { getRoleDisplayLabel } from '../../utils/rbac';
import { ModalPortal } from '../common/ModalPortal';

interface EmployeeAllowanceModalProps {
  isOpen: boolean;
  employees: UserProfile[];
  currentUserId: string | null;
  selectedEmployeeId: string | null;
  quotas: Record<string, EmployeeAllowanceQuota>;
  logs: EmployeeAllowanceLog[];
  onClose: () => void;
  onSelectEmployee: (employee: UserProfile | null) => void;
}

export function EmployeeAllowanceModal({
  isOpen,
  employees,
  currentUserId,
  selectedEmployeeId,
  quotas,
  logs,
  onClose,
  onSelectEmployee,
}: EmployeeAllowanceModalProps) {
  const [search, setSearch] = useState('');

  const activeEmployees = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = employees.filter((e) => {
      if (!e.is_active) return false;
      if (!q) return true;
      return (
        e.full_name.toLowerCase().includes(q) ||
        (e.position ?? '').toLowerCase().includes(q) ||
        e.role.toLowerCase().includes(q)
      );
    });
    // Put currently logged-in employee first for one-tap self claim
    return [...list].sort((a, b) => {
      if (a.id === currentUserId) return -1;
      if (b.id === currentUserId) return 1;
      return a.full_name.localeCompare(b.full_name);
    });
  }, [employees, currentUserId, search]);

  if (!isOpen) return null;

  return (
    <ModalPortal>
      <div
        className="fixed inset-0 z-[60] flex items-end justify-center bg-[#1A2E26]/45 p-0 backdrop-blur-[1px] sm:items-center sm:p-4"
        role="dialog"
        aria-modal="true"
        aria-label="Pilih Karyawan untuk Klaim Jatah"
        data-testid="pos-employee-allowance-modal"
      >
      <div className="flex max-h-[88dvh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl border border-[#E5E7EB] bg-[#FFFFFF] shadow-xl sm:rounded-2xl">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-[#E5E7EB] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#E6F5EE] text-[#109A58]">
              <UtensilsCrossed className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-base font-semibold text-[#1A2E26]">Klaim Jatah Karyawan</h2>
              <p className="text-xs text-[#6B7280]">
                Pilih karyawan. Jika kuota habis, kelebihan otomatis jadi tagihan.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup pilihan jatah karyawan"
            className="rounded-lg p-1.5 text-[#6B7280] hover:bg-[#F4F6F5] hover:text-[#1A2E26]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Search */}
        <div className="shrink-0 border-b border-[#E5E7EB] px-5 py-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B7280]" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari nama atau jabatan karyawan..."
              aria-label="Cari karyawan"
              className="h-10 w-full rounded-xl border border-[#E5E7EB] bg-[#F4F6F5] pl-9 pr-3 text-xs text-[#1A2E26] focus:border-[#109A58] focus:bg-white focus:outline-none"
            />
          </div>
        </div>

        {/* Employee List */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 space-y-2">
          {activeEmployees.length === 0 ? (
            <p className="py-8 text-center text-xs text-[#6B7280]">
              Tidak ada karyawan aktif yang sesuai pencarian.
            </p>
          ) : (
            activeEmployees.map((emp) => {
              const quota = quotas[emp.id] ?? createDefaultAllowanceQuota(emp.id);
              const usage = computeEmployeeAllowanceUsage(emp.id, quota, logs);
              const isSelected = selectedEmployeeId === emp.id;
              const isSelf = emp.id === currentUserId;
              const isExhausted =
                !quota.is_active ||
                (usage.todayFoodRemaining <= 0 && usage.todayDrinkRemaining <= 0);

              return (
                <button
                  key={emp.id}
                  type="button"
                  data-testid={`allowance-emp-option-${emp.id}`}
                  onClick={() => {
                    onSelectEmployee(emp);
                    onClose();
                  }}
                  className={`flex w-full items-center justify-between gap-3 rounded-xl border p-3 text-left transition-colors ${
                    isSelected
                      ? 'border-[#109A58] bg-[#E6F5EE]/70'
                      : 'border-[#E5E7EB] bg-white hover:border-[#109A58]/50 hover:bg-[#F9FAFB]'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-sm font-semibold text-[#1A2E26]">
                        {emp.full_name}
                      </span>
                      {isSelf && (
                        <span className="rounded-full bg-[#109A58] px-2 py-0.5 text-[10px] font-semibold text-white">
                          Saya
                        </span>
                      )}
                      <span className="rounded-full bg-[#F4F6F5] px-2 py-0.5 text-[10px] font-medium text-[#6B7280]">
                        {getRoleDisplayLabel(emp.role)}
                      </span>
                    </div>

                    {!quota.is_active ? (
                      <p className="mt-1 text-[11px] font-medium text-[#D97706]">
                        Jatah nonaktif · Pesanan dikenakan tagihan normal
                      </p>
                    ) : (
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] tabular-nums">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold ${
                            usage.todayDrinkRemaining > 0
                              ? 'bg-[#E6F5EE] text-[#109A58]'
                              : 'bg-[#FEF2F2] text-[#DC2626]'
                          }`}
                        >
                          <Coffee className="h-3 w-3" />
                          Minuman: {usage.todayDrinkRemaining}/{quota.daily_drink_quota}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold ${
                            usage.todayFoodRemaining > 0
                              ? 'bg-[#E6F5EE] text-[#109A58]'
                              : 'bg-[#FEF2F2] text-[#DC2626]'
                          }`}
                        >
                          <UtensilsCrossed className="h-3 w-3" />
                          Makanan: {usage.todayFoodRemaining}/{quota.daily_food_quota}
                        </span>
                        {isExhausted && (
                          <span className="text-[10px] font-semibold text-[#D97706]">
                            (Habis → Tagihan)
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {isSelected && (
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#109A58] text-white">
                      <Check className="h-3.5 w-3.5" />
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[#E5E7EB] px-5 py-3">
          {selectedEmployeeId ? (
            <button
              type="button"
              onClick={() => {
                onSelectEmployee(null);
                onClose();
              }}
              className="text-xs font-semibold text-[#EF4444] hover:underline"
            >
              Keluar dari Mode Jatah Karyawan
            </button>
          ) : (
            <span className="text-[11px] text-[#6B7280]">
              Jatah tersisa gratis Rp 0 · Kelebihan ditagihkan normal
            </span>
          )}
          <button
            type="button"
            onClick={onClose}
            className="h-9 rounded-full border border-[#E5E7EB] bg-white px-4 text-xs font-semibold text-[#1A2E26] hover:bg-[#F4F6F5]"
          >
            Tutup
          </button>
        </div>
      </div>
      </div>
    </ModalPortal>
  );
}
