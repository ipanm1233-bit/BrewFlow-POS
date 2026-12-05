import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useStore } from '../../context/StoreContext';
import type {
  EmployeeShiftSchedule,
  ShiftScheduleType,
  ShiftStation,
} from '../../types';
import {
  computeShiftDurationMinutes,
  formatDayHeaderId,
  formatLocalDateKey,
  formatShortDateId,
  formatWeekRangeLabelId,
  getWeekDates,
  isOvernightShift,
  SHIFT_STATIONS,
  SHIFT_TEMPLATES,
  shiftDateByDays,
  summarizeWeekRoster,
  validateShiftScheduleCandidate,
  validateShiftSwap,
  type ShiftTemplate,
} from '../../utils/employeeShifting';
import { getRoleDisplayLabel } from '../../utils/rbac';
import { ConfirmDialog } from '../common/ConfirmDialog';
import { ModalPortal } from '../common/ModalPortal';
import { SearchableSelect } from '../common/SearchableSelect';

interface ShiftFormState {
  editingId: string | null;
  employee_id: string;
  date: string;
  shift_label: string;
  start_time: string;
  end_time: string;
  station: ShiftStation;
  type: ShiftScheduleType;
  notes: string;
}

export function EmployeeShiftingPanel() {
  const { user } = useAuth();
  const {
    employees,
    employeeShiftSchedules,
    addEmployeeShift,
    updateEmployeeShift,
    deleteEmployeeShift,
    swapEmployeeShifts,
    copyPreviousWeekShifts,
  } = useStore();

  const todayKey = useMemo(() => formatLocalDateKey(new Date()), []);
  const [anchorDate, setAnchorDate] = useState<string>(() => todayKey);
  const [selectedMobileDay, setSelectedMobileDay] = useState<string>(() => todayKey);
  const [employeeFilter, setEmployeeFilter] = useState<string>('all');
  const [stationFilter, setStationFilter] = useState<'all' | ShiftStation>('all');
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'warning' | 'error'; text: string } | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [formState, setFormState] = useState<ShiftFormState>(() => ({
    editingId: null,
    employee_id: employees.find((e) => e.is_active)?.id ?? '',
    date: todayKey,
    shift_label: 'Shift Pagi',
    start_time: '07:00',
    end_time: '15:00',
    station: 'Barista & Kasir',
    type: 'work',
    notes: '',
  }));

  const [swapModalOpen, setSwapModalOpen] = useState(false);
  const [swapShiftAId, setSwapShiftAId] = useState<string>('');
  const [swapShiftBId, setSwapShiftBId] = useState<string>('');

  const [pendingDeleteShift, setPendingDeleteShift] = useState<EmployeeShiftSchedule | null>(null);

  const weekDates = useMemo(() => getWeekDates(anchorDate), [anchorDate]);
  const weekDateSet = useMemo(() => new Set(weekDates), [weekDates]);
  const weekRangeLabel = useMemo(() => formatWeekRangeLabelId(weekDates), [weekDates]);

  const activeEmployees = useMemo(() => employees.filter((e) => e.is_active), [employees]);

  const weekShifts = useMemo(
    () =>
      employeeShiftSchedules.filter((s) => {
        if (!weekDateSet.has(s.date)) return false;
        if (stationFilter !== 'all' && s.type === 'work' && s.station !== stationFilter) {
          return false;
        }
        return true;
      }),
    [employeeShiftSchedules, weekDateSet, stationFilter]
  );

  const rosterSummary = useMemo(
    () => summarizeWeekRoster(weekDates, employeeShiftSchedules, employees),
    [weekDates, employeeShiftSchedules, employees]
  );

  const visibleEmployees = useMemo(() => {
    const scheduledInactiveIds = new Set(
      weekShifts.map((s) => s.employee_id)
    );
    const pool = employees.filter(
      (e) => e.is_active || scheduledInactiveIds.has(e.id)
    );
    if (employeeFilter === 'all') return pool;
    return pool.filter((e) => e.id === employeeFilter);
  }, [employees, employeeFilter, weekShifts]);

  const shiftsByEmpAndDate = useMemo(() => {
    const map = new Map<string, EmployeeShiftSchedule[]>();
    for (const shift of weekShifts) {
      const key = `${shift.employee_id}::${shift.date}`;
      const list = map.get(key) ?? [];
      list.push(shift);
      map.set(key, list);
    }
    return map;
  }, [weekShifts]);

  const swappableShifts = useMemo(
    () =>
      employeeShiftSchedules
        .filter((s) => weekDateSet.has(s.date) && s.type === 'work')
        .sort((a, b) => a.date.localeCompare(b.date) || a.start_time.localeCompare(b.start_time)),
    [employeeShiftSchedules, weekDateSet]
  );

  const liveValidation = useMemo(
    () =>
      validateShiftScheduleCandidate(
        {
          employee_id: formState.employee_id,
          date: formState.date,
          shift_label: formState.shift_label,
          start_time: formState.start_time,
          end_time: formState.end_time,
          station: formState.station,
          type: formState.type,
          notes: formState.notes,
        },
        employeeShiftSchedules,
        employees,
        formState.editingId ? { excludeShiftId: formState.editingId } : undefined
      ),
    [formState, employeeShiftSchedules, employees]
  );

  const liveSwapValidation = useMemo(() => {
    if (!swapShiftAId || !swapShiftBId) return null;
    return validateShiftSwap(swapShiftAId, swapShiftBId, employeeShiftSchedules, employees);
  }, [swapShiftAId, swapShiftBId, employeeShiftSchedules, employees]);

  const showFeedback = (tone: 'success' | 'warning' | 'error', text: string) => {
    setFeedback({ tone, text });
    window.setTimeout(() => {
      setFeedback((curr) => (curr?.text === text ? null : curr));
    }, 6000);
  };

  const openCreateModal = (prefill?: { employeeId?: string; date?: string }) => {
    const defaultEmpId =
      prefill?.employeeId ??
      (employeeFilter !== 'all' ? employeeFilter : activeEmployees[0]?.id ?? '');
    setFormState({
      editingId: null,
      employee_id: defaultEmpId,
      date: prefill?.date ?? (weekDateSet.has(todayKey) ? todayKey : weekDates[0]),
      shift_label: 'Shift Pagi',
      start_time: '07:00',
      end_time: '15:00',
      station: 'Barista & Kasir',
      type: 'work',
      notes: '',
    });
    setFormOpen(true);
  };

  const openEditModal = (shift: EmployeeShiftSchedule) => {
    setFormState({
      editingId: shift.id,
      employee_id: shift.employee_id,
      date: shift.date,
      shift_label: shift.shift_label,
      start_time: shift.start_time,
      end_time: shift.end_time,
      station: shift.station,
      type: shift.type,
      notes: shift.notes ?? '',
    });
    setFormOpen(true);
  };

  const applyTemplate = (tpl: ShiftTemplate) => {
    setFormState((prev) => ({
      ...prev,
      shift_label: tpl.label,
      start_time: tpl.start_time,
      end_time: tpl.end_time,
      type: tpl.type,
      station: tpl.type === 'work' ? prev.station || tpl.defaultStation : prev.station,
    }));
  };

  const handleSaveShift = (e: React.FormEvent) => {
    e.preventDefault();
    if (!liveValidation.ok) return;

    if (formState.editingId) {
      const res = updateEmployeeShift(formState.editingId, {
        employee_id: formState.employee_id,
        date: formState.date,
        shift_label: formState.shift_label,
        start_time: formState.start_time,
        end_time: formState.end_time,
        station: formState.station,
        type: formState.type,
        notes: formState.notes,
      });
      if (!res.ok) {
        showFeedback('error', res.errors[0]?.message ?? 'Gagal memperbarui jadwal shift.');
        return;
      }
      setFormOpen(false);
      showFeedback(
        res.warnings.length > 0 ? 'warning' : 'success',
        res.warnings.length > 0
          ? `Jadwal diperbarui dengan catatan: ${res.warnings[0].message}`
          : `Jadwal "${res.shift?.shift_label}" berhasil diperbarui.`
      );
      return;
    }

    const res = addEmployeeShift({
      employee_id: formState.employee_id,
      date: formState.date,
      shift_label: formState.shift_label,
      start_time: formState.start_time,
      end_time: formState.end_time,
      station: formState.station,
      type: formState.type,
      notes: formState.notes,
      created_by: user?.full_name ?? 'Owner',
    });
    if (!res.ok) {
      showFeedback('error', res.errors[0]?.message ?? 'Jadwal ditolak karena bentrok.');
      return;
    }
    setFormOpen(false);
    showFeedback(
      res.warnings.length > 0 ? 'warning' : 'success',
      res.warnings.length > 0
        ? `Jadwal disimpan dengan peringatan: ${res.warnings[0].message}`
        : `Jadwal "${res.shift?.shift_label}" untuk ${res.shift?.employee_name} berhasil ditambahkan.`
    );
  };

  const handleOpenSwapModal = () => {
    const first = swappableShifts[0]?.id ?? '';
    const second =
      swappableShifts.find((s) => s.employee_id !== swappableShifts[0]?.employee_id)?.id ?? '';
    setSwapShiftAId(first);
    setSwapShiftBId(second);
    setSwapModalOpen(true);
  };

  const handleConfirmSwap = (e: React.FormEvent) => {
    e.preventDefault();
    if (!swapShiftAId || !swapShiftBId) return;
    const res = swapEmployeeShifts(swapShiftAId, swapShiftBId);
    if (!res.ok) {
      showFeedback('error', res.errors[0]?.message ?? 'Tukar shift dibatalkan karena bentrok jadwal.');
      return;
    }
    setSwapModalOpen(false);
    showFeedback('success', 'Tukar shift berhasil diproses tanpa bentrok jadwal.');
  };

  const handleCopyPreviousWeek = () => {
    const currentMonday = weekDates[0];
    const prevMonday = shiftDateByDays(currentMonday, -7);
    const res = copyPreviousWeekShifts(prevMonday, currentMonday, user?.full_name ?? 'Owner');
    if (res.addedCount === 0 && res.skippedCount === 0) {
      showFeedback('warning', 'Belum ada jadwal shift pada minggu sebelumnya untuk disalin.');
      return;
    }
    if (res.skippedCount > 0) {
      showFeedback(
        'warning',
        `${res.addedCount} jadwal berhasil disalin dari minggu lalu; ${res.skippedCount} jadwal dilewati otomatis karena bentrok atau karyawan nonaktif.`
      );
      return;
    }
    showFeedback('success', `${res.addedCount} jadwal shift berhasil disalin dari minggu lalu.`);
  };

  const formatShiftOptionLabel = (shift: EmployeeShiftSchedule): string =>
    `${shift.employee_name} · ${formatShortDateId(shift.date)} · ${shift.start_time}–${shift.end_time} (${shift.shift_label})`;

  return (
    <div data-testid="employee-shifting-panel" className="space-y-4">
      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-2xl border border-[#E5E7EB] bg-white p-4">
          <div className="flex items-center gap-2 text-xs text-[#6B7280]">
            <CalendarDays className="h-4 w-4 text-[#109A58]" />
            <span>Shift Kerja Minggu Ini</span>
          </div>
          <p
            data-testid="shifting-kpi-work-count"
            className="mt-1.5 text-xl font-bold text-[#1A2E26] tabular-nums"
          >
            {rosterSummary.totalWorkShifts} shift
          </p>
          <p className="mt-0.5 text-[11px] text-[#6B7280] tabular-nums">
            {rosterSummary.totalOffEntries > 0
              ? `${rosterSummary.totalOffEntries} jadwal libur / izin`
              : 'Belum ada catatan libur / izin'}
          </p>
        </div>

        <div className="rounded-2xl border border-[#E5E7EB] bg-white p-4">
          <div className="flex items-center gap-2 text-xs text-[#6B7280]">
            <Clock className="h-4 w-4 text-[#109A58]" />
            <span>Total Jam Terjadwal</span>
          </div>
          <p
            data-testid="shifting-kpi-hours"
            className="mt-1.5 text-xl font-bold text-[#1A2E26] tabular-nums"
          >
            {rosterSummary.totalScheduledHours} jam
          </p>
          <p className="mt-0.5 text-[11px] text-[#6B7280] tabular-nums">
            {rosterSummary.overtimeEmployeeIds.length > 0
              ? `${rosterSummary.overtimeEmployeeIds.length} karyawan > 48 jam/minggu`
              : 'Seluruh staf dalam batas jam normal'}
          </p>
        </div>

        <div className="rounded-2xl border border-[#E5E7EB] bg-white p-4">
          <div className="flex items-center gap-2 text-xs text-[#6B7280]">
            <Users className="h-4 w-4 text-[#109A58]" />
            <span>Karyawan Bertugas</span>
          </div>
          <p className="mt-1.5 text-xl font-bold text-[#1A2E26] tabular-nums">
            {rosterSummary.activeScheduledEmployees} / {activeEmployees.length}
          </p>
          <p className="mt-0.5 text-[11px] text-[#6B7280]">
            Staf aktif terjadwal minggu ini
          </p>
        </div>

        <div className="rounded-2xl border border-[#E5E7EB] bg-white p-4">
          <div className="flex items-center gap-2 text-xs text-[#6B7280]">
            {rosterSummary.uncoveredDates.length === 0 ? (
              <ShieldCheck className="h-4 w-4 text-[#109A58]" />
            ) : (
              <AlertTriangle className="h-4 w-4 text-[#D97706]" />
            )}
            <span>Cakupan Operasional</span>
          </div>
          <p
            className={`mt-1.5 text-xl font-bold tabular-nums ${
              rosterSummary.uncoveredDates.length === 0 ? 'text-[#109A58]' : 'text-[#D97706]'
            }`}
          >
            {7 - rosterSummary.uncoveredDates.length} / 7 hari
          </p>
          <p className="mt-0.5 text-[11px] text-[#6B7280]">
            {rosterSummary.uncoveredDates.length === 0
              ? 'Semua hari terisi staf'
              : `${rosterSummary.uncoveredDates.length} hari belum ada jadwal`}
          </p>
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          role={feedback.tone === 'error' ? 'alert' : 'status'}
          data-testid="shifting-feedback-banner"
          className={`flex items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-xs font-medium ${
            feedback.tone === 'error'
              ? 'border-[#EF4444]/30 bg-[#FEF2F2] text-[#B91C1C]'
              : feedback.tone === 'warning'
                ? 'border-[#F59E0B]/40 bg-[#FFFBEB] text-[#92400E]'
                : 'border-[#109A58]/30 bg-[#E6F5EE] text-[#0E7A45]'
          }`}
        >
          <div className="flex items-center gap-2">
            {feedback.tone === 'error' ? (
              <ShieldAlert className="h-4 w-4 shrink-0" />
            ) : feedback.tone === 'warning' ? (
              <AlertTriangle className="h-4 w-4 shrink-0" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="Tutup pesan"
            className="rounded-lg p-1 opacity-70 hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Toolbar: Week Navigation, Filters, Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E5E7EB] bg-white p-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] p-0.5">
            <button
              type="button"
              data-testid="shifting-prev-week"
              onClick={() => setAnchorDate((prev) => shiftDateByDays(prev, -7))}
              aria-label="Minggu sebelumnya"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#4B5563] hover:bg-white hover:text-[#1A2E26]"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              data-testid="shifting-this-week"
              onClick={() => setAnchorDate(todayKey)}
              className="h-8 rounded-lg px-3 text-xs font-semibold text-[#1A2E26] hover:bg-white whitespace-nowrap"
            >
              Minggu Ini
            </button>
            <button
              type="button"
              data-testid="shifting-next-week"
              onClick={() => setAnchorDate((prev) => shiftDateByDays(prev, 7))}
              aria-label="Minggu berikutnya"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#4B5563] hover:bg-white hover:text-[#1A2E26]"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <span className="text-sm font-semibold text-[#1A2E26] tabular-nums">
            {weekRangeLabel}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <SearchableSelect
            aria-label="Filter karyawan"
            data-testid="shifting-filter-employee"
            value={employeeFilter}
            onChange={(e) => setEmployeeFilter(e.target.value)}
            className="h-9 min-w-[165px] rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
          >
            <option value="all">Semua Karyawan</option>
            {employees.map((emp) => (
              <option key={emp.id} value={emp.id}>
                {emp.full_name} {!emp.is_active ? '(Nonaktif)' : ''}
              </option>
            ))}
          </SearchableSelect>

          <SearchableSelect
            aria-label="Filter pos tugas"
            data-testid="shifting-filter-station"
            value={stationFilter}
            onChange={(e) => setStationFilter(e.target.value as 'all' | ShiftStation)}
            className="h-9 min-w-[140px] rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
          >
            <option value="all">Semua Pos Tugas</option>
            {SHIFT_STATIONS.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </SearchableSelect>

          <button
            type="button"
            data-testid="copy-prev-week-btn"
            onClick={handleCopyPreviousWeek}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-semibold text-[#1A2E26] hover:border-[#109A58] hover:text-[#109A58] whitespace-nowrap"
          >
            <Copy className="h-3.5 w-3.5" />
            <span>Salin Minggu Lalu</span>
          </button>

          <button
            type="button"
            data-testid="swap-shift-btn"
            disabled={swappableShifts.length < 2}
            onClick={handleOpenSwapModal}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-semibold text-[#1A2E26] hover:border-[#109A58] hover:text-[#109A58] disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap"
          >
            <ArrowLeftRight className="h-3.5 w-3.5" />
            <span>Tukar Shift</span>
          </button>

          <button
            type="button"
            data-testid="add-shift-btn"
            disabled={activeEmployees.length === 0}
            onClick={() => openCreateModal()}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#109A58] px-3.5 text-xs font-semibold text-white hover:bg-[#0D8A4E] disabled:opacity-50 whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            <span>Tambah Jadwal Shift</span>
          </button>
        </div>
      </div>

      {/* Coverage Alert Strip (only when days have 0 staff) */}
      {rosterSummary.uncoveredDates.length > 0 && rosterSummary.totalWorkShifts > 0 && (
        <div
          data-testid="shifting-coverage-alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#F59E0B]/35 bg-[#FFFBEB] px-4 py-2.5 text-xs text-[#92400E]"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-[#D97706]" />
            <span>
              <strong>Hari belum ada staf terjadwal:</strong>{' '}
              {rosterSummary.uncoveredDates
                .map((d) => {
                  const h = formatDayHeaderId(d);
                  return `${h.dayName} ${h.dateLabel}`;
                })
                .join(', ')}
            </span>
          </div>
          <span className="text-[11px] font-medium text-[#B45309]">
            Klik tombol + pada sel tabel untuk mengisi jadwal
          </span>
        </div>
      )}

      {/* Anti-Conflict Guardrail Info Strip (quiet inline metadata) */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-[11px] text-[#6B7280]">
        <span className="inline-flex items-center gap-1 font-semibold text-[#109A58]">
          <ShieldCheck className="h-3.5 w-3.5" />
          Proteksi Anti-Bentrok Aktif:
        </span>
        <span>Tolak tumpang tindih jam (termasuk lintas hari)</span>
        <span aria-hidden="true">·</span>
        <span>Tolak bentrok Libur/Izin</span>
        <span aria-hidden="true">·</span>
        <span>Maks. 12 jam/hari</span>
        <span aria-hidden="true">·</span>
        <span>Istirahat antar hari min. 8 jam</span>
        <span aria-hidden="true">·</span>
        <span>Peringatan lembur &gt; 48 jam/minggu</span>
      </div>

      {/* Weekly Roster Matrix Table */}
      <div className="overflow-hidden rounded-2xl border border-[#E5E7EB] bg-white">
        {visibleEmployees.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
            <Users className="h-8 w-8 text-[#9CA3AF]" />
            <p className="mt-2 text-sm font-semibold text-[#1A2E26]">
              Belum ada karyawan aktif untuk dijadwalkan
            </p>
          </div>
        ) : (
          <>
            {/* Mobile Day Picker + Stacked Employee Roster */}
            <div className="md:hidden" data-testid="shifting-mobile-roster">
              {(() => {
                const activeMobileDate = weekDateSet.has(selectedMobileDay)
                  ? selectedMobileDay
                  : weekDateSet.has(todayKey)
                    ? todayKey
                    : weekDates[0];
                return (
                  <>
                    <div className="grid grid-cols-7 gap-1 border-b border-[#E5E7EB] bg-[#F9FAFB] p-2">
                      {weekDates.map((dateStr) => {
                        const header = formatDayHeaderId(dateStr);
                        const isSelected = dateStr === activeMobileDate;
                        const headcount = rosterSummary.dailyHeadcount[dateStr] ?? 0;
                        return (
                          <button
                            key={dateStr}
                            type="button"
                            onClick={() => setSelectedMobileDay(dateStr)}
                            className={`flex flex-col items-center rounded-xl py-1.5 text-center transition-colors ${
                              isSelected
                                ? 'bg-[#109A58] text-white'
                                : 'bg-white text-[#1A2E26] border border-[#E5E7EB]'
                            }`}
                          >
                            <span className="text-[10px] font-semibold">
                              {header.dayName.slice(0, 3)}
                            </span>
                            <span className="text-[11px] font-bold tabular-nums">
                              {header.dateLabel.split(' ')[0]}
                            </span>
                            <span
                              className={`mt-0.5 text-[9px] tabular-nums ${
                                isSelected
                                  ? 'text-white/90'
                                  : headcount === 0
                                    ? 'text-[#D97706]'
                                    : 'text-[#109A58]'
                              }`}
                            >
                              {headcount}
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    <div className="divide-y divide-[#E5E7EB]">
                      {visibleEmployees.map((emp) => {
                        const cellShifts =
                          shiftsByEmpAndDate.get(`${emp.id}::${activeMobileDate}`) ?? [];
                        const empHours = rosterSummary.employeeWeeklyHours[emp.id] ?? 0;
                        const empDays = rosterSummary.employeeWeeklyWorkDays[emp.id] ?? 0;
                        return (
                          <div key={emp.id} className="space-y-2 px-4 py-3 text-xs">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex min-w-0 items-center gap-2">
                                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#E6F5EE] text-xs font-bold text-[#109A58]">
                                  {emp.avatar_initials}
                                </div>
                                <div className="min-w-0">
                                  <p className="truncate font-semibold text-[#1A2E26]">
                                    {emp.full_name}
                                  </p>
                                  <p className="truncate text-[11px] text-[#6B7280] tabular-nums">
                                    {emp.position || getRoleDisplayLabel(emp.role)} · {empHours} jam ·{' '}
                                    {empDays} hari
                                  </p>
                                </div>
                              </div>
                              {emp.is_active && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    openCreateModal({ employeeId: emp.id, date: activeMobileDate })
                                  }
                                  className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-[#E5E7EB] px-2.5 text-[11px] font-semibold text-[#109A58]"
                                >
                                  <Plus className="h-3.5 w-3.5" />
                                  <span>Shift</span>
                                </button>
                              )}
                            </div>

                            {cellShifts.length === 0 ? (
                              <p className="text-[11px] text-[#9CA3AF]">Belum ada shift hari ini.</p>
                            ) : (
                              <div className="space-y-1.5">
                                {cellShifts.map((shift) => {
                                  const surfaceClass =
                                    shift.type === 'off'
                                      ? 'border-[#E5E7EB] bg-[#F3F4F6] text-[#4B5563]'
                                      : shift.type === 'sick'
                                        ? 'border-[#F59E0B]/40 bg-[#FFFBEB] text-[#92400E]'
                                        : 'border-[#109A58]/30 bg-[#E6F5EE]/65 text-[#1A2E26]';
                                  return (
                                    <button
                                      key={shift.id}
                                      type="button"
                                      onClick={() => openEditModal(shift)}
                                      className={`flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left ${surfaceClass}`}
                                    >
                                      <div>
                                        <p className="text-xs font-semibold">{shift.shift_label}</p>
                                        <p className="text-[11px] opacity-80">
                                          {shift.type === 'work'
                                            ? shift.station
                                            : shift.type === 'off'
                                              ? 'Jadwal libur'
                                              : 'Izin / sakit'}
                                        </p>
                                      </div>
                                      {shift.type === 'work' && (
                                        <span className="shrink-0 font-semibold text-[#0E7A45] tabular-nums">
                                          {shift.start_time}–{shift.end_time}
                                        </span>
                                      )}
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </>
                );
              })()}
            </div>

            {/* Desktop 7-Day Weekly Roster Table */}
            <div className="hidden overflow-x-auto md:block">
              <table
                data-testid="shifting-roster-table"
                className="w-full min-w-[920px] border-collapse text-left"
              >
              <thead>
                <tr className="border-b border-[#E5E7EB] bg-[#F9FAFB]">
                  <th className="w-[210px] px-4 py-3 text-xs font-semibold text-[#4B5563]">
                    Karyawan
                  </th>
                  {weekDates.map((dateStr) => {
                    const header = formatDayHeaderId(dateStr);
                    const isToday = dateStr === todayKey;
                    const headcount = rosterSummary.dailyHeadcount[dateStr] ?? 0;
                    return (
                      <th
                        key={dateStr}
                        className={`min-w-[116px] border-l border-[#E5E7EB] px-2.5 py-2.5 text-center ${
                          isToday ? 'bg-[#E6F5EE]/50' : ''
                        }`}
                      >
                        <div className="flex items-center justify-center gap-1 text-xs font-semibold text-[#1A2E26]">
                          <span>{header.dayName}</span>
                          <span className="font-normal text-[#6B7280] tabular-nums">
                            {header.dateLabel}
                          </span>
                        </div>
                        <p
                          className={`mt-0.5 text-[11px] font-medium tabular-nums ${
                            headcount === 0 ? 'text-[#D97706]' : 'text-[#109A58]'
                          }`}
                        >
                          {headcount === 0 ? 'Kosong' : `${headcount} staf`}
                        </p>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB]">
                {visibleEmployees.map((emp) => {
                  const empHours = rosterSummary.employeeWeeklyHours[emp.id] ?? 0;
                  const empDays = rosterSummary.employeeWeeklyWorkDays[emp.id] ?? 0;
                  const isOvertime = empHours > 48;

                  return (
                    <tr
                      key={emp.id}
                      data-testid={`shifting-row-${emp.id}`}
                      className="align-top transition-colors hover:bg-[#F9FAFB]/60"
                    >
                      <td className="px-4 py-3">
                        <div className="flex items-start gap-2.5">
                          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#E6F5EE] text-xs font-bold text-[#109A58]">
                            {emp.avatar_initials}
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-semibold text-[#1A2E26]">
                              {emp.full_name}
                            </p>
                            <p className="mt-0.5 truncate text-[11px] text-[#6B7280]">
                              {emp.position || getRoleDisplayLabel(emp.role)}
                              {!emp.is_active ? ' · Nonaktif' : ''}
                            </p>
                            <p
                              className={`mt-1 text-[11px] font-semibold tabular-nums ${
                                isOvertime ? 'text-[#D97706]' : 'text-[#4B5563]'
                              }`}
                            >
                              {empHours} jam · {empDays} hari
                              {isOvertime ? ' (Lembur)' : ''}
                            </p>
                          </div>
                        </div>
                      </td>

                      {weekDates.map((dateStr) => {
                        const cellShifts =
                          shiftsByEmpAndDate.get(`${emp.id}::${dateStr}`) ?? [];
                        const isToday = dateStr === todayKey;

                        return (
                          <td
                            key={dateStr}
                            data-testid={`shifting-cell-${emp.id}-${dateStr}`}
                            className={`border-l border-[#E5E7EB] p-2 ${
                              isToday ? 'bg-[#E6F5EE]/20' : ''
                            }`}
                          >
                            <div className="flex min-h-[68px] flex-col gap-1.5">
                              {cellShifts.map((shift) => {
                                const overnight =
                                  shift.type === 'work' &&
                                  isOvernightShift(shift.start_time, shift.end_time);
                                const durationHrs =
                                  shift.type === 'work'
                                    ? Math.round(
                                        (computeShiftDurationMinutes(
                                          shift.start_time,
                                          shift.end_time
                                        ) /
                                          60) *
                                          10
                                      ) / 10
                                    : 0;

                                const surfaceClass =
                                  shift.type === 'off'
                                    ? 'border-[#E5E7EB] bg-[#F3F4F6] text-[#4B5563] hover:border-[#9CA3AF]'
                                    : shift.type === 'sick'
                                      ? 'border-[#F59E0B]/40 bg-[#FFFBEB] text-[#92400E] hover:border-[#D97706]'
                                      : 'border-[#109A58]/30 bg-[#E6F5EE]/65 text-[#1A2E26] hover:border-[#109A58]';

                                return (
                                  <button
                                    key={shift.id}
                                    type="button"
                                    data-testid={`shift-card-${shift.id}`}
                                    onClick={() => openEditModal(shift)}
                                    className={`w-full rounded-lg border px-2 py-1.5 text-left transition-colors ${surfaceClass}`}
                                  >
                                    <p className="truncate text-[11px] font-semibold leading-tight">
                                      {shift.shift_label}
                                    </p>
                                    {shift.type === 'work' ? (
                                      <>
                                        <p className="mt-0.5 text-[11px] font-medium text-[#0E7A45] tabular-nums">
                                          {shift.start_time}–{shift.end_time}
                                        </p>
                                        <p className="mt-0.5 truncate text-[10px] text-[#6B7280] tabular-nums">
                                          {shift.station} · {durationHrs}j
                                          {overnight ? ' · +1h' : ''}
                                        </p>
                                      </>
                                    ) : (
                                      <p className="mt-0.5 text-[10px] opacity-80">
                                        {shift.type === 'off' ? 'Jadwal libur' : 'Izin / sakit'}
                                      </p>
                                    )}
                                  </button>
                                );
                              })}

                              {emp.is_active && (
                                <button
                                  type="button"
                                  data-testid={`add-cell-shift-${emp.id}-${dateStr}`}
                                  onClick={() =>
                                    openCreateModal({ employeeId: emp.id, date: dateStr })
                                  }
                                  aria-label={`Tambah shift untuk ${emp.full_name} pada ${formatShortDateId(dateStr)}`}
                                  className={`flex items-center justify-center rounded-lg border border-dashed border-[#D1D5DB] text-[#9CA3AF] transition-colors hover:border-[#109A58] hover:bg-[#E6F5EE]/40 hover:text-[#109A58] ${
                                    cellShifts.length === 0 ? 'h-full min-h-[64px]' : 'h-6'
                                  }`}
                                >
                                  <Plus className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          </>
        )}
      </div>

      {/* Add / Edit Shift Modal with Real-Time Conflict Validation */}
      {formOpen && (
        <ModalPortal>
          <div
            className="fixed inset-0 z-[70] flex items-center justify-center bg-[#1A2E26]/45 p-4 backdrop-blur-[1px]"
            role="dialog"
            aria-modal="true"
            aria-label={formState.editingId ? 'Edit Jadwal Shift' : 'Tambah Jadwal Shift'}
            data-testid="shift-form-modal"
          >
            <form
              onSubmit={handleSaveShift}
              className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-[#E5E7EB] bg-white shadow-xl"
            >
              <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[#E5E7EB] px-5 py-4">
                <div>
                  <h2 className="text-base font-semibold text-[#1A2E26]">
                    {formState.editingId ? 'Edit Jadwal Shift' : 'Tambah Jadwal Shift'}
                  </h2>
                  <p className="mt-0.5 text-xs text-[#6B7280]">
                    Sistem otomatis memeriksa bentrok jam, batas jam harian, dan jeda istirahat.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setFormOpen(false)}
                  aria-label="Tutup modal shift"
                  className="rounded-lg p-1.5 text-[#6B7280] hover:bg-[#F4F6F5] hover:text-[#1A2E26]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
                {/* Quick Shift Presets */}
                <div>
                  <p className="text-xs font-semibold text-[#1A2E26]">Template Shift Cepat</p>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {SHIFT_TEMPLATES.map((tpl) => {
                      const active =
                        formState.type === tpl.type &&
                        formState.shift_label === tpl.label &&
                        (tpl.type !== 'work' ||
                          (formState.start_time === tpl.start_time &&
                            formState.end_time === tpl.end_time));
                      return (
                        <button
                          key={tpl.id}
                          type="button"
                          data-testid={`shift-preset-${tpl.id}`}
                          onClick={() => applyTemplate(tpl)}
                          className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                            active
                              ? 'border-[#109A58] bg-[#E6F5EE] text-[#0E7A45]'
                              : 'border-[#E5E7EB] bg-white text-[#4B5563] hover:border-[#109A58] hover:text-[#1A2E26]'
                          }`}
                        >
                          <span>{tpl.shortLabel}</span>
                          {tpl.type === 'work' && (
                            <span className="ml-1 text-[11px] opacity-75 tabular-nums">
                              {tpl.start_time}–{tpl.end_time}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Employee & Date */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="shift-employee"
                      className="block text-xs font-semibold text-[#1A2E26]"
                    >
                      Karyawan *
                    </label>
                    <SearchableSelect
                      id="shift-employee"
                      data-testid="shift-form-employee"
                      value={formState.employee_id}
                      onChange={(e) =>
                        setFormState((prev) => ({ ...prev, employee_id: e.target.value }))
                      }
                      className="mt-1.5 h-10 w-full rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                    >
                      {employees.map((emp) => (
                        <option key={emp.id} value={emp.id}>
                          {emp.full_name} ({emp.position || getRoleDisplayLabel(emp.role)}
                          {!emp.is_active ? ' · Nonaktif' : ''})
                        </option>
                      ))}
                    </SearchableSelect>
                  </div>

                  <div>
                    <label
                      htmlFor="shift-date"
                      className="block text-xs font-semibold text-[#1A2E26]"
                    >
                      Tanggal Shift *
                    </label>
                    <input
                      id="shift-date"
                      data-testid="shift-form-date"
                      type="date"
                      required
                      value={formState.date}
                      onChange={(e) =>
                        setFormState((prev) => ({ ...prev, date: e.target.value }))
                      }
                      className="mt-1.5 h-10 w-full rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-semibold text-[#1A2E26] tabular-nums focus:border-[#109A58] focus:outline-none"
                    />
                  </div>
                </div>

                {/* Shift Type & Label */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="shift-type"
                      className="block text-xs font-semibold text-[#1A2E26]"
                    >
                      Jenis Jadwal *
                    </label>
                    <SearchableSelect
                      id="shift-type"
                      data-testid="shift-form-type"
                      value={formState.type}
                      onChange={(e) => {
                        const nextType = e.target.value as ShiftScheduleType;
                        setFormState((prev) => ({
                          ...prev,
                          type: nextType,
                          shift_label:
                            nextType === 'off'
                              ? 'Libur / Cuti'
                              : nextType === 'sick'
                                ? 'Izin / Sakit'
                                : prev.type !== 'work'
                                  ? 'Shift Pagi'
                                  : prev.shift_label,
                          start_time: nextType === 'work' && prev.start_time === '00:00' ? '07:00' : prev.start_time,
                          end_time: nextType === 'work' && prev.end_time === '00:00' ? '15:00' : prev.end_time,
                        }));
                      }}
                      className="mt-1.5 h-10 w-full rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                    >
                      <option value="work">Shift Kerja</option>
                      <option value="off">Libur / Cuti</option>
                      <option value="sick">Izin / Sakit</option>
                    </SearchableSelect>
                  </div>

                  <div>
                    <label
                      htmlFor="shift-label"
                      className="block text-xs font-semibold text-[#1A2E26]"
                    >
                      Label Shift
                    </label>
                    <input
                      id="shift-label"
                      data-testid="shift-form-label"
                      type="text"
                      value={formState.shift_label}
                      onChange={(e) =>
                        setFormState((prev) => ({ ...prev, shift_label: e.target.value }))
                      }
                      placeholder="Misal: Shift Pagi"
                      className="mt-1.5 h-10 w-full rounded-xl border border-[#E5E7EB] px-3 text-xs text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                    />
                  </div>
                </div>

                {/* Time & Station (only for work shifts) */}
                {formState.type === 'work' && (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div>
                      <label
                        htmlFor="shift-start"
                        className="block text-xs font-semibold text-[#1A2E26]"
                      >
                        Jam Mulai *
                      </label>
                      <input
                        id="shift-start"
                        data-testid="shift-form-start"
                        type="time"
                        required
                        value={formState.start_time}
                        onChange={(e) =>
                          setFormState((prev) => ({ ...prev, start_time: e.target.value }))
                        }
                        className="mt-1.5 h-10 w-full rounded-xl border border-[#E5E7EB] px-3 text-xs font-semibold text-[#1A2E26] tabular-nums focus:border-[#109A58] focus:outline-none"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="shift-end"
                        className="block text-xs font-semibold text-[#1A2E26]"
                      >
                        Jam Selesai *
                      </label>
                      <input
                        id="shift-end"
                        data-testid="shift-form-end"
                        type="time"
                        required
                        value={formState.end_time}
                        onChange={(e) =>
                          setFormState((prev) => ({ ...prev, end_time: e.target.value }))
                        }
                        className="mt-1.5 h-10 w-full rounded-xl border border-[#E5E7EB] px-3 text-xs font-semibold text-[#1A2E26] tabular-nums focus:border-[#109A58] focus:outline-none"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="shift-station"
                        className="block text-xs font-semibold text-[#1A2E26]"
                      >
                        Pos Tugas
                      </label>
                      <SearchableSelect
                        id="shift-station"
                        data-testid="shift-form-station"
                        value={formState.station}
                        onChange={(e) =>
                          setFormState((prev) => ({
                            ...prev,
                            station: e.target.value as ShiftStation,
                          }))
                        }
                        className="mt-1.5 h-10 w-full rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                      >
                        {SHIFT_STATIONS.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </SearchableSelect>
                    </div>
                  </div>
                )}

                {/* Notes */}
                <div>
                  <label
                    htmlFor="shift-notes"
                    className="block text-xs font-semibold text-[#1A2E26]"
                  >
                    Catatan Operasional (Opsional)
                  </label>
                  <input
                    id="shift-notes"
                    type="text"
                    value={formState.notes}
                    onChange={(e) =>
                      setFormState((prev) => ({ ...prev, notes: e.target.value }))
                    }
                    placeholder="Misal: Briefing pembukaan, pegang kunci outlet, atau pengganti shift"
                    className="mt-1.5 h-10 w-full rounded-xl border border-[#E5E7EB] px-3 text-xs text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                  />
                </div>

                {/* Real-Time Conflict Guard Feedback */}
                <div data-testid="shift-validation-panel" className="space-y-2">
                  {liveValidation.errors.length > 0 ? (
                    <div
                      role="alert"
                      data-testid="shift-validation-errors"
                      className="rounded-xl border border-[#EF4444]/35 bg-[#FEF2F2] p-3 text-xs text-[#B91C1C]"
                    >
                      <div className="flex items-center gap-1.5 font-semibold">
                        <ShieldAlert className="h-4 w-4 shrink-0" />
                        <span>Jadwal Tidak Dapat Disimpan ({liveValidation.errors.length} kendala)</span>
                      </div>
                      <ul className="mt-1.5 list-disc space-y-1 pl-5 text-[11px] leading-relaxed">
                        {liveValidation.errors.map((err, idx) => (
                          <li key={`${err.code}-${idx}`}>{err.message}</li>
                        ))}
                      </ul>
                    </div>
                  ) : (
                    <div
                      data-testid="shift-validation-ok"
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#109A58]/30 bg-[#E6F5EE]/70 px-3 py-2.5 text-xs text-[#0E7A45]"
                    >
                      <span className="inline-flex items-center gap-1.5 font-semibold">
                        <ShieldCheck className="h-4 w-4 shrink-0" />
                        Jadwal aman · Tidak ada bentrok
                      </span>
                      {formState.type === 'work' && (
                        <span className="text-[11px] font-medium tabular-nums">
                          Durasi {liveValidation.durationHours} jam · Total minggu:{' '}
                          {liveValidation.projectedWeeklyHours} jam
                        </span>
                      )}
                    </div>
                  )}

                  {liveValidation.warnings.length > 0 && (
                    <div
                      data-testid="shift-validation-warnings"
                      className="rounded-xl border border-[#F59E0B]/40 bg-[#FFFBEB] p-3 text-xs text-[#92400E]"
                    >
                      <div className="flex items-center gap-1.5 font-semibold">
                        <AlertTriangle className="h-4 w-4 shrink-0 text-[#D97706]" />
                        <span>Peringatan Operasional</span>
                      </div>
                      <ul className="mt-1 list-disc space-y-1 pl-5 text-[11px] leading-relaxed">
                        {liveValidation.warnings.map((warn, idx) => (
                          <li key={`${warn.code}-${idx}`}>{warn.message}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              </div>

              <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[#E5E7EB] px-5 py-3.5">
                <div>
                  {formState.editingId && (
                    <button
                      type="button"
                      data-testid="shift-delete-btn"
                      onClick={() => {
                        const target = employeeShiftSchedules.find(
                          (s) => s.id === formState.editingId
                        );
                        if (target) {
                          setFormOpen(false);
                          setPendingDeleteShift(target);
                        }
                      }}
                      className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#EF4444]/30 bg-[#FEF2F2] px-3 text-xs font-semibold text-[#DC2626] hover:bg-[#FEE2E2]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>Hapus Jadwal</span>
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setFormOpen(false)}
                    className="h-9 rounded-xl border border-[#E5E7EB] bg-white px-4 text-xs font-semibold text-[#4B5563] hover:bg-[#F4F6F5]"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    data-testid="shift-form-submit"
                    disabled={!liveValidation.ok}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#109A58] px-4 text-xs font-semibold text-white hover:bg-[#0D8A4E] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>{formState.editingId ? 'Simpan Perubahan' : 'Simpan Jadwal'}</span>
                  </button>
                </div>
              </div>
            </form>
          </div>
        </ModalPortal>
      )}

      {/* Two-Way Validated Shift Swap Modal */}
      {swapModalOpen && (
        <ModalPortal>
          <div
            className="fixed inset-0 z-[70] flex items-center justify-center bg-[#1A2E26]/45 p-4 backdrop-blur-[1px]"
            role="dialog"
            aria-modal="true"
            aria-label="Tukar Shift Antar Karyawan"
            data-testid="shift-swap-modal"
          >
            <form
              onSubmit={handleConfirmSwap}
              className="flex w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-[#E5E7EB] bg-white shadow-xl"
            >
              <div className="flex items-center justify-between gap-3 border-b border-[#E5E7EB] px-5 py-4">
                <div>
                  <h2 className="text-base font-semibold text-[#1A2E26]">
                    Tukar Shift Antar Karyawan
                  </h2>
                  <p className="mt-0.5 text-xs text-[#6B7280]">
                    Validasi otomatis dua arah memastikan pertukaran tidak menimbulkan bentrok.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSwapModalOpen(false)}
                  aria-label="Tutup modal tukar shift"
                  className="rounded-lg p-1.5 text-[#6B7280] hover:bg-[#F4F6F5] hover:text-[#1A2E26]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="space-y-4 px-5 py-4">
                <div>
                  <label
                    htmlFor="swap-shift-a"
                    className="block text-xs font-semibold text-[#1A2E26]"
                  >
                    Jadwal Shift Pertama *
                  </label>
                  <SearchableSelect
                    id="swap-shift-a"
                    data-testid="swap-shift-a"
                    value={swapShiftAId}
                    onChange={(e) => setSwapShiftAId(e.target.value)}
                    className="mt-1.5 h-10 w-full rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                  >
                    <option value="">-- Pilih Shift Pertama --</option>
                    {swappableShifts.map((s) => (
                      <option key={s.id} value={s.id}>
                        {formatShiftOptionLabel(s)}
                      </option>
                    ))}
                  </SearchableSelect>
                </div>

                <div>
                  <label
                    htmlFor="swap-shift-b"
                    className="block text-xs font-semibold text-[#1A2E26]"
                  >
                    Tukar Dengan Jadwal Shift Kedua *
                  </label>
                  <SearchableSelect
                    id="swap-shift-b"
                    data-testid="swap-shift-b"
                    value={swapShiftBId}
                    onChange={(e) => setSwapShiftBId(e.target.value)}
                    className="mt-1.5 h-10 w-full rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#1A2E26] focus:border-[#109A58] focus:outline-none"
                  >
                    <option value="">-- Pilih Shift Kedua --</option>
                    {swappableShifts.map((s) => (
                      <option key={s.id} value={s.id}>
                        {formatShiftOptionLabel(s)}
                      </option>
                    ))}
                  </SearchableSelect>
                </div>

                {liveSwapValidation && (
                  <div className="space-y-2">
                    {liveSwapValidation.errors.length > 0 ? (
                      <div
                        role="alert"
                        data-testid="swap-validation-errors"
                        className="rounded-xl border border-[#EF4444]/35 bg-[#FEF2F2] p-3 text-xs text-[#B91C1C]"
                      >
                        <div className="flex items-center gap-1.5 font-semibold">
                          <ShieldAlert className="h-4 w-4 shrink-0" />
                          <span>Pertukaran Ditolak (Potensi Bentrok)</span>
                        </div>
                        <ul className="mt-1 list-disc space-y-1 pl-5 text-[11px]">
                          {liveSwapValidation.errors.map((err, idx) => (
                            <li key={idx}>{err.message}</li>
                          ))}
                        </ul>
                      </div>
                    ) : (
                      <div
                        data-testid="swap-validation-ok"
                        className="flex items-center gap-1.5 rounded-xl border border-[#109A58]/30 bg-[#E6F5EE]/70 px-3 py-2.5 text-xs font-semibold text-[#0E7A45]"
                      >
                        <ShieldCheck className="h-4 w-4 shrink-0" />
                        <span>Aman untuk ditukar · Kedua karyawan bebas bentrok jadwal</span>
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-[#E5E7EB] px-5 py-3.5">
                <button
                  type="button"
                  onClick={() => setSwapModalOpen(false)}
                  className="h-9 rounded-xl border border-[#E5E7EB] bg-white px-4 text-xs font-semibold text-[#4B5563] hover:bg-[#F4F6F5]"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  data-testid="swap-shift-submit"
                  disabled={!liveSwapValidation?.ok}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#109A58] px-4 text-xs font-semibold text-white hover:bg-[#0D8A4E] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <ArrowLeftRight className="h-3.5 w-3.5" />
                  <span>Proses Tukar Shift</span>
                </button>
              </div>
            </form>
          </div>
        </ModalPortal>
      )}

      {/* Delete Confirmation Dialog */}
      <ConfirmDialog
        open={Boolean(pendingDeleteShift)}
        variant="danger"
        title="Hapus Jadwal Shift?"
        description={
          pendingDeleteShift
            ? `Jadwal "${pendingDeleteShift.shift_label}" untuk ${pendingDeleteShift.employee_name} pada ${formatShortDateId(pendingDeleteShift.date)} akan dihapus permanen.`
            : ''
        }
        confirmLabel="Ya, Hapus Jadwal"
        onCancel={() => setPendingDeleteShift(null)}
        onConfirm={() => {
          if (pendingDeleteShift) {
            deleteEmployeeShift(pendingDeleteShift.id);
            showFeedback(
              'success',
              `Jadwal "${pendingDeleteShift.shift_label}" (${pendingDeleteShift.employee_name}) telah dihapus.`
            );
            setPendingDeleteShift(null);
          }
        }}
      />
    </div>
  );
}
