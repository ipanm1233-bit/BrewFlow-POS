import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Coffee,
  Plus,
  Trash2,
  Users,
  UtensilsCrossed,
  Wallet,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useStore } from '../../context/StoreContext';
import type { EmployeeAllowanceLog } from '../../types';
import {
  computeEmployeeAllowanceUsage,
  createDefaultAllowanceQuota,
  inferAllowanceKindFromMenu,
  summarizeMonthlyEmployeeAllowances,
} from '../../utils/employeeAllowance';
import { formatDateTime, formatRupiah } from '../../utils/format';
import { calculateMenuHpp } from '../../utils/posCalculations';
import { getRoleDisplayLabel } from '../../utils/rbac';
import { ConfirmDialog } from '../common/ConfirmDialog';
import { SearchableSelect } from '../common/SearchableSelect';

export function EmployeeAllowancePanel() {
  const { user, canSeeHPP } = useAuth();
  const {
    employees,
    categories,
    menus,
    inventory,
    employeeAllowances,
    employeeAllowanceQuotas,
    setEmployeeAllowanceQuota,
    recordEmployeeAllowance,
    deleteEmployeeAllowance,
  } = useStore();

  const activeEmployees = useMemo(() => employees.filter((e) => e.is_active), [employees]);
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string>(
    activeEmployees[0]?.id ?? ''
  );
  const [selectedMenuId, setSelectedMenuId] = useState<string>(menus[0]?.id ?? '');
  const [quantity, setQuantity] = useState<string>('1');
  const [notes, setNotes] = useState<string>('');
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [deletingLog, setDeletingLog] = useState<EmployeeAllowanceLog | null>(null);

  useEffect(() => {
    if ((!selectedEmployeeId || !activeEmployees.some((e) => e.id === selectedEmployeeId)) && activeEmployees[0]) {
      setSelectedEmployeeId(activeEmployees[0].id);
    }
  }, [activeEmployees, selectedEmployeeId]);

  useEffect(() => {
    if ((!selectedMenuId || !menus.some((m) => m.id === selectedMenuId)) && menus[0]) {
      setSelectedMenuId(menus[0].id);
    }
  }, [menus, selectedMenuId]);

  const currentMonthKey = useMemo(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  }, []);

  const monthlySummary = useMemo(
    () => summarizeMonthlyEmployeeAllowances(employeeAllowances, currentMonthKey),
    [employeeAllowances, currentMonthKey]
  );

  const selectedMenu = menus.find((m) => m.id === selectedMenuId);
  const selectedMenuKind = selectedMenu
    ? inferAllowanceKindFromMenu(selectedMenu, categories)
    : 'drink';
  const estimatedUnitHpp = selectedMenu
    ? calculateMenuHpp(selectedMenu.selling_price, selectedMenu.recipes, inventory).totalHpp
    : 0;
  const parsedQty = Math.max(1, Number(quantity) || 1);

  const handleRecordAllowance = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEmployeeId || !selectedMenuId) {
      setFeedback({ ok: false, text: 'Pilih karyawan dan menu terlebih dahulu.' });
      return;
    }
    const res = recordEmployeeAllowance({
      employeeId: selectedEmployeeId,
      menuId: selectedMenuId,
      quantity: parsedQty,
      notes,
      recordedByName: user?.full_name ?? 'Owner',
    });
    setFeedback({ ok: res.ok, text: res.message });
    if (res.ok) {
      setQuantity('1');
      setNotes('');
    }
  };

  return (
    <div data-testid="employee-allowance-panel" className="space-y-5">
      {/* KPI Row */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-[#E5E7EB] bg-white p-4">
          <div className="flex items-center gap-2 text-xs text-[#6B7280]">
            <Coffee className="h-4 w-4 text-[#109A58]" />
            <span>Klaim Minuman Bulan Ini</span>
          </div>
          <p className="mt-1.5 text-xl font-bold text-[#1A2E26] tabular-nums">
            {monthlySummary.totalDrinkQty} cup
          </p>
        </div>

        <div className="rounded-2xl border border-[#E5E7EB] bg-white p-4">
          <div className="flex items-center gap-2 text-xs text-[#6B7280]">
            <UtensilsCrossed className="h-4 w-4 text-[#109A58]" />
            <span>Klaim Makanan Bulan Ini</span>
          </div>
          <p className="mt-1.5 text-xl font-bold text-[#1A2E26] tabular-nums">
            {monthlySummary.totalFoodQty} porsi
          </p>
        </div>

        {canSeeHPP ? (
          <div className="rounded-2xl border border-[#E5E7EB] bg-white p-4">
            <div className="flex items-center gap-2 text-xs text-[#6B7280]">
              <Wallet className="h-4 w-4 text-[#D97706]" />
              <span>Total Beban HPP Jatah (Bulan Ini)</span>
            </div>
            <p
              data-testid="allowance-monthly-hpp"
              className="mt-1.5 text-xl font-bold text-[#D97706] tabular-nums"
            >
              {formatRupiah(monthlySummary.totalHppCost)}
            </p>
          </div>
        ) : (
          <div className="rounded-2xl border border-[#E5E7EB] bg-white p-4">
            <div className="flex items-center gap-2 text-xs text-[#6B7280]">
              <Users className="h-4 w-4 text-[#109A58]" />
              <span>Total Klaim Jatah Bulan Ini</span>
            </div>
            <p className="mt-1.5 text-xl font-bold text-[#1A2E26] tabular-nums">
              {monthlySummary.totalDrinkQty + monthlySummary.totalFoodQty} item
            </p>
          </div>
        )}
      </div>

      {/* Record Allowance Claim Form */}
      <form
        onSubmit={handleRecordAllowance}
        className="rounded-2xl border border-[#E5E7EB] bg-white p-5 space-y-4"
      >
        <div>
          <h2 className="text-sm font-semibold text-[#1A2E26]">
            Catat Jatah Makanan &amp; Minuman
          </h2>
        </div>

        {feedback && (
          <div
            role="status"
            data-testid="allowance-feedback"
            className={`flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-semibold ${
              feedback.ok
                ? 'border-[#109A58]/30 bg-[#E6F5EE] text-[#109A58]'
                : 'border-[#EF4444]/30 bg-[#FEF2F2] text-[#EF4444]'
            }`}
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{feedback.text}</span>
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
          <div className="sm:col-span-3">
            <label htmlFor="alw-employee" className="block text-xs font-medium text-[#6B7280]">
              Karyawan
            </label>
            <SearchableSelect
              id="alw-employee"
              value={selectedEmployeeId}
              onChange={(e) => setSelectedEmployeeId(e.target.value)}
              className="mt-1 h-10 w-full rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
            >
              {activeEmployees.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.full_name} ({getRoleDisplayLabel(emp.role)})
                </option>
              ))}
            </SearchableSelect>
          </div>

          <div className="sm:col-span-4">
            <label htmlFor="alw-menu" className="block text-xs font-medium text-[#6B7280]">
              Menu ({selectedMenuKind === 'food' ? 'Makanan' : 'Minuman'})
            </label>
            <SearchableSelect
              id="alw-menu"
              value={selectedMenuId}
              onChange={(e) => setSelectedMenuId(e.target.value)}
              className="mt-1 h-10 w-full rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
            >
              {menus.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </SearchableSelect>
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="alw-qty" className="block text-xs font-medium text-[#6B7280]">
              Qty
            </label>
            <input
              id="alw-qty"
              type="number"
              min={1}
              max={10}
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              className="mt-1 h-10 w-full rounded-xl border border-[#E5E7EB] px-3 text-xs font-semibold text-[#1A2E26] tabular-nums focus:border-[#109A58] focus:outline-none"
            />
          </div>

          <div className="sm:col-span-3">
            <label htmlFor="alw-notes" className="block text-xs font-medium text-[#6B7280]">
              Catatan (Opsional)
            </label>
            <input
              id="alw-notes"
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Misal: Shift pagi"
              className="mt-1 h-10 w-full rounded-xl border border-[#E5E7EB] px-3 text-xs text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E5E7EB] pt-3">
          {canSeeHPP ? (
            <p className="text-xs text-[#6B7280]">
              Estimasi Beban HPP:{' '}
              <strong className="text-[#1A2E26] tabular-nums">
                {formatRupiah(estimatedUnitHpp * parsedQty)}
              </strong>{' '}
              ({parsedQty} × {formatRupiah(estimatedUnitHpp)})
            </p>
          ) : (
            <p className="text-xs text-[#6B7280]">
              Jenis menu:{' '}
              <strong className="text-[#1A2E26]">
                {selectedMenuKind === 'food' ? 'Makanan' : 'Minuman'} ({parsedQty}x)
              </strong>
            </p>
          )}
          <button
            type="submit"
            data-testid="allowance-submit-claim"
            className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[#109A58] px-5 text-xs font-semibold text-white hover:bg-[#0D8A4E]"
          >
            <Plus className="h-4 w-4" />
            <span>Catat Jatah Karyawan</span>
          </button>
        </div>
      </form>

      {/* Per-Employee Quota Configuration Table */}
      <div className="overflow-hidden rounded-2xl border border-[#E5E7EB] bg-white">
        <div className="border-b border-[#E5E7EB] px-5 py-3.5">
          <h3 className="text-sm font-semibold text-[#1A2E26]">
            Kuota Harian{canSeeHPP ? ' & Batas HPP Bulanan' : ''} per Karyawan
          </h3>
        </div>
        <div className="divide-y divide-[#E5E7EB] md:hidden" data-testid="allowance-quota-mobile-list">
          {activeEmployees.map((emp) => {
            const quota =
              employeeAllowanceQuotas[emp.id] ?? createDefaultAllowanceQuota(emp.id);
            const usage = computeEmployeeAllowanceUsage(emp.id, quota, employeeAllowances);
            return (
              <div key={emp.id} className="space-y-2.5 px-4 py-3.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold text-[#1A2E26]">{emp.full_name}</p>
                    <p className="text-[11px] text-[#6B7280]">
                      {emp.position || getRoleDisplayLabel(emp.role)} · Hari ini {usage.todayFoodUsed}/
                      {quota.daily_food_quota} mkn · {usage.todayDrinkUsed}/{quota.daily_drink_quota} mnm
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setEmployeeAllowanceQuota(emp.id, { is_active: !quota.is_active })
                    }
                    className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                      quota.is_active
                        ? 'bg-[#E6F5EE] text-[#109A58]'
                        : 'bg-[#F4F6F5] text-[#6B7280]'
                    }`}
                  >
                    {quota.is_active ? 'Aktif' : 'Nonaktif'}
                  </button>
                </div>

                <div className={`grid gap-2 ${canSeeHPP ? 'grid-cols-3' : 'grid-cols-2'}`}>
                  <div>
                    <label className="block text-[10px] text-[#6B7280]">Makanan / hari</label>
                    <input
                      type="number"
                      min={0}
                      max={10}
                      aria-label={`Kuota makanan harian ${emp.full_name}`}
                      value={quota.daily_food_quota}
                      onChange={(e) =>
                        setEmployeeAllowanceQuota(emp.id, {
                          daily_food_quota: Number(e.target.value) || 0,
                        })
                      }
                      className="mt-1 h-9 w-full rounded-lg border border-[#E5E7EB] px-2 text-center font-semibold text-[#1A2E26] tabular-nums focus:border-[#109A58] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-[#6B7280]">Minuman / hari</label>
                    <input
                      type="number"
                      min={0}
                      max={10}
                      aria-label={`Kuota minuman harian ${emp.full_name}`}
                      value={quota.daily_drink_quota}
                      onChange={(e) =>
                        setEmployeeAllowanceQuota(emp.id, {
                          daily_drink_quota: Number(e.target.value) || 0,
                        })
                      }
                      className="mt-1 h-9 w-full rounded-lg border border-[#E5E7EB] px-2 text-center font-semibold text-[#1A2E26] tabular-nums focus:border-[#109A58] focus:outline-none"
                    />
                  </div>
                  {canSeeHPP && (
                    <div>
                      <label className="block text-[10px] text-[#6B7280]">Batas HPP/bln</label>
                      <input
                        type="number"
                        min={0}
                        step={25000}
                        aria-label={`Batas anggaran HPP bulanan ${emp.full_name}`}
                        value={quota.monthly_budget_limit ?? 0}
                        onChange={(e) =>
                          setEmployeeAllowanceQuota(emp.id, {
                            monthly_budget_limit: Number(e.target.value) || 0,
                          })
                        }
                        className="mt-1 h-9 w-full rounded-lg border border-[#E5E7EB] px-2 text-right font-semibold text-[#1A2E26] tabular-nums focus:border-[#109A58] focus:outline-none"
                      />
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <div className="hidden overflow-x-auto md:block">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#E5E7EB] bg-[#F4F6F5]/70 text-[11px] font-semibold text-[#6B7280]">
                <th className="px-4 py-3">Karyawan</th>
                <th className="px-3 py-3 text-center">Kuota Makanan / Hari</th>
                <th className="px-3 py-3 text-center">Kuota Minuman / Hari</th>
                {canSeeHPP && <th className="px-3 py-3 text-right">Batas HPP / Bulan (Rp)</th>}
                <th className="px-4 py-3 text-right">Terpakai Hari Ini</th>
                <th className="px-4 py-3 text-center">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB]">
              {activeEmployees.map((emp) => {
                const quota =
                  employeeAllowanceQuotas[emp.id] ?? createDefaultAllowanceQuota(emp.id);
                const usage = computeEmployeeAllowanceUsage(emp.id, quota, employeeAllowances);
                return (
                  <tr key={emp.id} className="hover:bg-[#F4F6F5]/40">
                    <td className="px-4 py-3">
                      <p className="font-semibold text-[#1A2E26]">{emp.full_name}</p>
                      <p className="text-[11px] text-[#6B7280]">
                        {emp.position || getRoleDisplayLabel(emp.role)}
                      </p>
                    </td>
                    <td className="px-3 py-3 text-center">
                      <input
                        type="number"
                        min={0}
                        max={10}
                        data-testid={`allowance-food-quota-${emp.id}`}
                        aria-label={`Kuota makanan harian ${emp.full_name}`}
                        value={quota.daily_food_quota}
                        onChange={(e) =>
                          setEmployeeAllowanceQuota(emp.id, {
                            daily_food_quota: Number(e.target.value) || 0,
                          })
                        }
                        className="h-8 w-16 rounded-lg border border-[#E5E7EB] px-2 text-center font-semibold text-[#1A2E26] tabular-nums focus:border-[#109A58] focus:outline-none"
                      />
                    </td>
                    <td className="px-3 py-3 text-center">
                      <input
                        type="number"
                        min={0}
                        max={10}
                        data-testid={`allowance-drink-quota-${emp.id}`}
                        aria-label={`Kuota minuman harian ${emp.full_name}`}
                        value={quota.daily_drink_quota}
                        onChange={(e) =>
                          setEmployeeAllowanceQuota(emp.id, {
                            daily_drink_quota: Number(e.target.value) || 0,
                          })
                        }
                        className="h-8 w-16 rounded-lg border border-[#E5E7EB] px-2 text-center font-semibold text-[#1A2E26] tabular-nums focus:border-[#109A58] focus:outline-none"
                      />
                    </td>
                    {canSeeHPP && (
                      <td className="px-3 py-3 text-right">
                        <input
                          type="number"
                          min={0}
                          step={25000}
                          aria-label={`Batas anggaran HPP bulanan ${emp.full_name}`}
                          value={quota.monthly_budget_limit ?? 0}
                          onChange={(e) =>
                            setEmployeeAllowanceQuota(emp.id, {
                              monthly_budget_limit: Number(e.target.value) || 0,
                            })
                          }
                          className="h-8 w-28 rounded-lg border border-[#E5E7EB] px-2 text-right font-semibold text-[#1A2E26] tabular-nums focus:border-[#109A58] focus:outline-none"
                        />
                      </td>
                    )}
                    <td className="px-4 py-3 text-right tabular-nums">
                      <span className="font-medium text-[#1A2E26]">
                        {usage.todayFoodUsed}/{quota.daily_food_quota} mkn · {usage.todayDrinkUsed}/
                        {quota.daily_drink_quota} mnm
                      </span>
                      {canSeeHPP && (
                        <p className="text-[10px] text-[#6B7280]">
                          Bulan ini: {formatRupiah(usage.monthTotalHpp)}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3 text-center">
                      <button
                        type="button"
                        onClick={() =>
                          setEmployeeAllowanceQuota(emp.id, { is_active: !quota.is_active })
                        }
                        className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                          quota.is_active
                            ? 'bg-[#E6F5EE] text-[#109A58]'
                            : 'bg-[#F4F6F5] text-[#6B7280]'
                        }`}
                      >
                        {quota.is_active ? 'Aktif' : 'Nonaktif'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* History Log Table */}
      <div className="overflow-hidden rounded-2xl border border-[#E5E7EB] bg-white">
        <div className="border-b border-[#E5E7EB] px-5 py-3.5">
          <h3 className="text-sm font-semibold text-[#1A2E26]">
            Riwayat Pengambilan Jatah Karyawan ({employeeAllowances.length})
          </h3>
        </div>
        {employeeAllowances.length === 0 ? (
          <div className="px-5 py-8 text-center text-xs text-[#6B7280]">
            Belum ada catatan pengambilan jatah makan/minum karyawan.
          </div>
        ) : (
          <>
            <div className="divide-y divide-[#E5E7EB] md:hidden">
              {employeeAllowances.map((log) => (
                <div key={log.id} className="space-y-1.5 px-4 py-3 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold text-[#1A2E26]">
                        {log.employee_name} · {log.quantity}x {log.menu_name}
                      </p>
                      <p className="mt-0.5 text-[11px] text-[#6B7280] tabular-nums">
                        {log.category_kind === 'food' ? 'Makanan' : 'Minuman'} ·{' '}
                        {formatDateTime(log.consumed_at)}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {canSeeHPP && (
                        <span className="font-semibold text-[#D97706] tabular-nums">
                          {formatRupiah(log.total_hpp)}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => setDeletingLog(log)}
                        aria-label={`Hapus catatan jatah ${log.employee_name}`}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#FEF2F2] hover:text-[#EF4444]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  {log.notes && <p className="text-[11px] text-[#6B7280]">{log.notes}</p>}
                </div>
              ))}
            </div>

            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#E5E7EB] bg-[#F4F6F5]/70 text-[11px] font-semibold text-[#6B7280]">
                  <th className="px-4 py-3">Waktu</th>
                  <th className="px-4 py-3">Karyawan</th>
                  <th className="px-4 py-3">Menu &amp; Jenis</th>
                  <th className="px-3 py-3 text-right">Qty</th>
                  {canSeeHPP && <th className="px-4 py-3 text-right">Beban HPP</th>}
                  <th className="px-4 py-3">Catatan</th>
                  <th className="px-4 py-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB]">
                {employeeAllowances.map((log) => (
                  <tr key={log.id} className="hover:bg-[#F4F6F5]/40">
                    <td className="px-4 py-3 text-[#6B7280] tabular-nums whitespace-nowrap">
                      {formatDateTime(log.consumed_at)}
                    </td>
                    <td className="px-4 py-3 font-semibold text-[#1A2E26]">
                      {log.employee_name}
                    </td>
                    <td className="px-4 py-3">
                      <span className="font-medium text-[#1A2E26]">{log.menu_name}</span>
                      <span className="ml-1.5 rounded bg-[#E6F5EE] px-1.5 py-0.5 text-[10px] font-semibold text-[#109A58]">
                        {log.category_kind === 'food' ? 'Makanan' : 'Minuman'}
                      </span>
                    </td>
                    <td className="px-3 py-3 text-right font-semibold tabular-nums">
                      {log.quantity}x
                    </td>
                    {canSeeHPP && (
                      <td className="px-4 py-3 text-right font-semibold text-[#D97706] tabular-nums whitespace-nowrap">
                        {formatRupiah(log.total_hpp)}
                      </td>
                    )}
                    <td className="px-4 py-3 text-[#6B7280]">{log.notes || '—'}</td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => setDeletingLog(log)}
                        aria-label={`Hapus catatan jatah ${log.employee_name}`}
                        className="rounded-lg p-1.5 text-[#6B7280] hover:bg-[#FEF2F2] hover:text-[#EF4444]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(deletingLog)}
        variant="danger"
        title="Hapus Catatan Jatah Karyawan?"
        description={
          deletingLog && (
            <span>
              Hapus catatan pengambilan{' '}
              <strong className="text-[#1A2E26]">
                {deletingLog.quantity}x {deletingLog.menu_name}
              </strong>{' '}
              oleh <strong>{deletingLog.employee_name}</strong>?
            </span>
          )
        }
        confirmLabel="Ya, Hapus"
        cancelLabel="Batal"
        onCancel={() => setDeletingLog(null)}
        onConfirm={() => {
          if (deletingLog) {
            deleteEmployeeAllowance(deletingLog.id);
            setDeletingLog(null);
          }
        }}
      />
    </div>
  );
}
