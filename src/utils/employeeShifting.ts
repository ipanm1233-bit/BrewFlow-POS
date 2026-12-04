import type {
  EmployeeShiftSchedule,
  ShiftScheduleType,
  ShiftStation,
  UserProfile,
} from '../types';

export interface ShiftTemplate {
  id: string;
  label: string;
  shortLabel: string;
  start_time: string;
  end_time: string;
  type: ShiftScheduleType;
  defaultStation: ShiftStation;
}

export const SHIFT_TEMPLATES: ShiftTemplate[] = [
  {
    id: 'pagi',
    label: 'Shift Pagi',
    shortLabel: 'Pagi',
    start_time: '07:00',
    end_time: '15:00',
    type: 'work',
    defaultStation: 'Barista & Kasir',
  },
  {
    id: 'siang',
    label: 'Shift Siang',
    shortLabel: 'Siang',
    start_time: '11:00',
    end_time: '19:00',
    type: 'work',
    defaultStation: 'Barista & Kasir',
  },
  {
    id: 'sore',
    label: 'Shift Sore / Closing',
    shortLabel: 'Sore',
    start_time: '15:00',
    end_time: '23:00',
    type: 'work',
    defaultStation: 'Barista & Kasir',
  },
  {
    id: 'malam',
    label: 'Shift Malam (Lintas Hari)',
    shortLabel: 'Malam',
    start_time: '22:00',
    end_time: '06:00',
    type: 'work',
    defaultStation: 'Barista',
  },
  {
    id: 'split_pagi',
    label: 'Split Pagi',
    shortLabel: 'Split Pagi',
    start_time: '08:00',
    end_time: '12:00',
    type: 'work',
    defaultStation: 'Barista & Kasir',
  },
  {
    id: 'split_sore',
    label: 'Split Sore',
    shortLabel: 'Split Sore',
    start_time: '17:00',
    end_time: '21:00',
    type: 'work',
    defaultStation: 'Barista & Kasir',
  },
  {
    id: 'libur',
    label: 'Libur / Cuti',
    shortLabel: 'Libur',
    start_time: '00:00',
    end_time: '00:00',
    type: 'off',
    defaultStation: 'Barista & Kasir',
  },
  {
    id: 'izin',
    label: 'Izin / Sakit',
    shortLabel: 'Izin',
    start_time: '00:00',
    end_time: '00:00',
    type: 'sick',
    defaultStation: 'Barista & Kasir',
  },
];

export const SHIFT_STATIONS: ShiftStation[] = [
  'Barista & Kasir',
  'Barista',
  'Kasir',
  'Kitchen',
  'Floor',
  'Supervisor',
];

export type ShiftValidationCode =
  | 'EMPLOYEE_NOT_FOUND'
  | 'INACTIVE_EMPLOYEE'
  | 'INVALID_DATE'
  | 'INVALID_DURATION'
  | 'TIME_OVERLAP'
  | 'LEAVE_CONFLICT'
  | 'MAX_DAILY_HOURS'
  | 'MIN_REST_BETWEEN_DAYS'
  | 'SHORT_INTRADAY_GAP'
  | 'WEEKLY_OVERTIME_WARNING'
  | 'CONSECUTIVE_DAYS_WARNING';

export interface ShiftValidationIssue {
  code: ShiftValidationCode;
  severity: 'error' | 'warning';
  message: string;
  conflictingShiftId?: string;
}

export interface ShiftCandidateInput {
  employee_id: string;
  date: string;
  shift_label: string;
  start_time: string;
  end_time: string;
  station: ShiftStation;
  type: ShiftScheduleType;
  notes?: string;
}

export interface ShiftValidationResult {
  ok: boolean;
  errors: ShiftValidationIssue[];
  warnings: ShiftValidationIssue[];
  durationHours: number;
  projectedDailyHours: number;
  projectedWeeklyHours: number;
  consecutiveWorkDays: number;
}

export interface ShiftSwapValidationResult {
  ok: boolean;
  errors: ShiftValidationIssue[];
  warnings: ShiftValidationIssue[];
}

export interface CopyWeekPlanResult {
  validShiftsToAdd: Array<Omit<EmployeeShiftSchedule, 'id' | 'created_at' | 'updated_at'>>;
  skipped: Array<{
    sourceShift: EmployeeShiftSchedule;
    targetDate: string;
    reason: string;
  }>;
}

export interface WeekRosterSummary {
  totalWorkShifts: number;
  totalOffEntries: number;
  totalScheduledHours: number;
  activeScheduledEmployees: number;
  uncoveredDates: string[];
  dailyHeadcount: Record<string, number>;
  employeeWeeklyHours: Record<string, number>;
  employeeWeeklyWorkDays: Record<string, number>;
  overtimeEmployeeIds: string[];
}

const MAX_SINGLE_SHIFT_MINUTES = 14 * 60;
const MAX_DAILY_WORK_MINUTES = 12 * 60;
const MIN_INTERDAY_REST_MINUTES = 8 * 60;
const MIN_INTRADAY_BREAK_MINUTES = 120;
const WEEKLY_OVERTIME_THRESHOLD_HOURS = 48;
const MAX_CONSECUTIVE_WORK_DAYS_WARNING = 6;

const DAY_NAMES_SHORT_ID = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
const MONTH_NAMES_SHORT_ID = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
];

export function formatLocalDateKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function isValidDateKey(dateStr: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

export function parseDateKeyToLocal(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d, 0, 0, 0, 0);
}

export function shiftDateByDays(dateStr: string, deltaDays: number): string {
  const dt = parseDateKeyToLocal(dateStr);
  dt.setDate(dt.getDate() + deltaDays);
  return formatLocalDateKey(dt);
}

/**
 * Returns the 7 YYYY-MM-DD keys (Monday -> Sunday) for the week containing `anchorDateStr`.
 */
export function getWeekDates(anchorDateStr: string): string[] {
  const dt = parseDateKeyToLocal(anchorDateStr);
  const day = dt.getDay(); // 0 = Sun, 1 = Mon, ...
  const diffToMonday = day === 0 ? -6 : 1 - day;
  dt.setDate(dt.getDate() + diffToMonday);
  const mondayStr = formatLocalDateKey(dt);
  return Array.from({ length: 7 }, (_, idx) => shiftDateByDays(mondayStr, idx));
}

export function formatShortDateId(dateStr: string): string {
  if (!isValidDateKey(dateStr)) return dateStr;
  const dt = parseDateKeyToLocal(dateStr);
  return `${dt.getDate()} ${MONTH_NAMES_SHORT_ID[dt.getMonth()]}`;
}

export function formatDayHeaderId(dateStr: string): { dayName: string; dateLabel: string } {
  if (!isValidDateKey(dateStr)) return { dayName: '-', dateLabel: dateStr };
  const dt = parseDateKeyToLocal(dateStr);
  return {
    dayName: DAY_NAMES_SHORT_ID[dt.getDay()],
    dateLabel: `${dt.getDate()} ${MONTH_NAMES_SHORT_ID[dt.getMonth()]}`,
  };
}

export function formatWeekRangeLabelId(weekDates: string[]): string {
  if (weekDates.length === 0) return '';
  const first = parseDateKeyToLocal(weekDates[0]);
  const last = parseDateKeyToLocal(weekDates[weekDates.length - 1]);
  const sameMonth = first.getMonth() === last.getMonth() && first.getFullYear() === last.getFullYear();
  if (sameMonth) {
    return `${first.getDate()} – ${last.getDate()} ${MONTH_NAMES_SHORT_ID[last.getMonth()]} ${last.getFullYear()}`;
  }
  return `${first.getDate()} ${MONTH_NAMES_SHORT_ID[first.getMonth()]} – ${last.getDate()} ${MONTH_NAMES_SHORT_ID[last.getMonth()]} ${last.getFullYear()}`;
}

/**
 * Parses a 24-hour HH:MM string into minutes from midnight [0..1439], or null if invalid.
 */
export function parseTimeToMinutes(timeStr: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(timeStr.trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

/**
 * Computes shift duration in minutes. Supports overnight shifts (when end < start).
 * Returns 0 if start === end or invalid format.
 */
export function computeShiftDurationMinutes(startTime: string, endTime: string): number {
  const start = parseTimeToMinutes(startTime);
  const end = parseTimeToMinutes(endTime);
  if (start === null || end === null || start === end) return 0;
  return end > start ? end - start : 24 * 60 - start + end;
}

export function isOvernightShift(startTime: string, endTime: string): boolean {
  const start = parseTimeToMinutes(startTime);
  const end = parseTimeToMinutes(endTime);
  if (start === null || end === null) return false;
  return end < start;
}

/**
 * Returns absolute minute offsets from an epoch reference so overnight shifts and
 * cross-day rest gaps can be compared accurately without timezone drift.
 */
export function getShiftIntervalMinutes(
  dateStr: string,
  startTime: string,
  endTime: string
): { startAbs: number; endAbs: number } | null {
  if (!isValidDateKey(dateStr)) return null;
  const startMin = parseTimeToMinutes(startTime);
  const duration = computeShiftDurationMinutes(startTime, endTime);
  if (startMin === null || duration <= 0) return null;

  const [y, m, d] = dateStr.split('-').map(Number);
  const dayIndex = Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
  const startAbs = dayIndex * 1440 + startMin;
  return { startAbs, endAbs: startAbs + duration };
}

function formatMinutesAsHoursLabel(minutes: number): string {
  const hours = Math.round((minutes / 60) * 10) / 10;
  return `${hours} jam`;
}

function countConsecutiveWorkDays(workDateKeys: Set<string>, pivotDate: string): number {
  if (!workDateKeys.has(pivotDate)) return 0;
  let count = 1;
  let cursor = shiftDateByDays(pivotDate, -1);
  while (workDateKeys.has(cursor)) {
    count += 1;
    cursor = shiftDateByDays(cursor, -1);
  }
  cursor = shiftDateByDays(pivotDate, 1);
  while (workDateKeys.has(cursor)) {
    count += 1;
    cursor = shiftDateByDays(cursor, 1);
  }
  return count;
}

/**
 * Pure conflict & operational-guardrail validator for creating or updating an employee shift.
 *
 * Hard blocks (`errors`):
 * - Non-existent or inactive employee
 * - Invalid calendar date or invalid/zero/>14h shift duration
 * - Time overlap (same day OR cross-midnight with adjacent day's overnight shift)
 * - Conflict with Libur/Cuti or Izin/Sakit on the same date
 * - Daily work duration exceeding 12 hours (prevents accidental 16h double shifts while allowing valid split shifts)
 * - Rest gap across adjacent days under 8 hours (prevents unsafe clopening schedules)
 *
 * Soft alerts (`warnings`):
 * - Short intra-day break (< 2 hours) between two shifts on the same date
 * - Weekly total hours > 48 hours (overtime risk)
 * - More than 6 consecutive working days without a day off
 */
export function validateShiftScheduleCandidate(
  candidate: ShiftCandidateInput,
  existingSchedules: EmployeeShiftSchedule[],
  employees: UserProfile[],
  options?: { excludeShiftId?: string }
): ShiftValidationResult {
  const errors: ShiftValidationIssue[] = [];
  const warnings: ShiftValidationIssue[] = [];

  const employee = employees.find((e) => e.id === candidate.employee_id);
  if (!employee) {
    errors.push({
      code: 'EMPLOYEE_NOT_FOUND',
      severity: 'error',
      message: 'Karyawan tidak ditemukan. Pilih karyawan yang valid terlebih dahulu.',
    });
  } else if (!employee.is_active) {
    errors.push({
      code: 'INACTIVE_EMPLOYEE',
      severity: 'error',
      message: `${employee.full_name} berstatus Nonaktif dan tidak dapat dijadwalkan ke shift kerja.`,
    });
  }

  if (!isValidDateKey(candidate.date)) {
    errors.push({
      code: 'INVALID_DATE',
      severity: 'error',
      message: 'Tanggal shift tidak valid.',
    });
  }

  const relevantExisting = existingSchedules.filter(
    (s) => s.employee_id === candidate.employee_id && s.id !== options?.excludeShiftId
  );

  // Off / Sick day validation
  if (candidate.type !== 'work') {
    const sameDayEntries = relevantExisting.filter((s) => s.date === candidate.date);
    for (const existing of sameDayEntries) {
      if (existing.type === 'work') {
        errors.push({
          code: 'LEAVE_CONFLICT',
          severity: 'error',
          conflictingShiftId: existing.id,
          message: `Tidak bisa menandai ${candidate.type === 'off' ? 'Libur / Cuti' : 'Izin / Sakit'} pada ${formatShortDateId(candidate.date)} karena sudah ada jadwal "${existing.shift_label}" (${existing.start_time}–${existing.end_time}). Hapus atau pindahkan shift terlebih dahulu.`,
        });
      } else {
        errors.push({
          code: 'LEAVE_CONFLICT',
          severity: 'error',
          conflictingShiftId: existing.id,
          message: `Karyawan sudah memiliki status "${existing.shift_label}" pada ${formatShortDateId(candidate.date)}.`,
        });
      }
    }

    const weekDates = isValidDateKey(candidate.date) ? new Set(getWeekDates(candidate.date)) : new Set<string>();
    const weeklyMinutes = relevantExisting
      .filter((s) => s.type === 'work' && weekDates.has(s.date))
      .reduce((sum, s) => sum + computeShiftDurationMinutes(s.start_time, s.end_time), 0);

    return {
      ok: errors.length === 0,
      errors,
      warnings,
      durationHours: 0,
      projectedDailyHours: 0,
      projectedWeeklyHours: Math.round((weeklyMinutes / 60) * 10) / 10,
      consecutiveWorkDays: 0,
    };
  }

  // Work shift validation
  const durationMinutes = computeShiftDurationMinutes(candidate.start_time, candidate.end_time);
  const candidateInterval = getShiftIntervalMinutes(
    candidate.date,
    candidate.start_time,
    candidate.end_time
  );

  if (durationMinutes <= 0 || !candidateInterval) {
    errors.push({
      code: 'INVALID_DURATION',
      severity: 'error',
      message: 'Jam mulai dan jam selesai tidak valid atau bernilai sama (durasi 0 menit).',
    });
  } else if (durationMinutes > MAX_SINGLE_SHIFT_MINUTES) {
    errors.push({
      code: 'INVALID_DURATION',
      severity: 'error',
      message: `Durasi satu shift (${formatMinutesAsHoursLabel(durationMinutes)}) melebihi batas maksimal 14 jam. Periksa kembali jam mulai dan selesai.`,
    });
  }

  // 1. Check leave/off conflict on the same day
  const sameDayLeave = relevantExisting.find(
    (s) => s.date === candidate.date && s.type !== 'work'
  );
  if (sameDayLeave) {
    errors.push({
      code: 'LEAVE_CONFLICT',
      severity: 'error',
      conflictingShiftId: sameDayLeave.id,
      message: `Jadwal ditolak: karyawan tercatat "${sameDayLeave.shift_label}" pada ${formatShortDateId(candidate.date)}.`,
    });
  }

  // 2. Check exact/partial time overlap AND rest gaps across same day & adjacent days
  if (candidateInterval) {
    const adjacentDates = new Set([
      shiftDateByDays(candidate.date, -1),
      candidate.date,
      shiftDateByDays(candidate.date, 1),
    ]);
    const nearbyWorkShifts = relevantExisting.filter(
      (s) => s.type === 'work' && adjacentDates.has(s.date)
    );

    for (const existing of nearbyWorkShifts) {
      const existingInterval = getShiftIntervalMinutes(
        existing.date,
        existing.start_time,
        existing.end_time
      );
      if (!existingInterval) continue;

      const overlapStart = Math.max(candidateInterval.startAbs, existingInterval.startAbs);
      const overlapEnd = Math.min(candidateInterval.endAbs, existingInterval.endAbs);
      if (overlapStart < overlapEnd) {
        const overlapMinutes = overlapEnd - overlapStart;
        const crossDayNote =
          existing.date !== candidate.date
            ? ` (lintas hari dari ${formatShortDateId(existing.date)})`
            : '';
        errors.push({
          code: 'TIME_OVERLAP',
          severity: 'error',
          conflictingShiftId: existing.id,
          message: `Bentrok jadwal dengan "${existing.shift_label}" (${existing.start_time}–${existing.end_time})${crossDayNote} — tumpang tindih ${formatMinutesAsHoursLabel(overlapMinutes)}.`,
        });
        continue;
      }

      // Compute gap between the two non-overlapping shifts
      const gapMinutes =
        candidateInterval.startAbs >= existingInterval.endAbs
          ? candidateInterval.startAbs - existingInterval.endAbs
          : existingInterval.startAbs - candidateInterval.endAbs;

      if (existing.date !== candidate.date && gapMinutes < MIN_INTERDAY_REST_MINUTES) {
        errors.push({
          code: 'MIN_REST_BETWEEN_DAYS',
          severity: 'error',
          conflictingShiftId: existing.id,
          message: `Jeda istirahat dengan "${existing.shift_label}" (${formatShortDateId(existing.date)} ${existing.start_time}–${existing.end_time}) hanya ${formatMinutesAsHoursLabel(gapMinutes)} (minimal 8 jam antar hari).`,
        });
      } else if (existing.date === candidate.date && gapMinutes < MIN_INTRADAY_BREAK_MINUTES) {
        warnings.push({
          code: 'SHORT_INTRADAY_GAP',
          severity: 'warning',
          conflictingShiftId: existing.id,
          message: `Jeda antar shift di hari yang sama dengan "${existing.shift_label}" hanya ${formatMinutesAsHoursLabel(gapMinutes)} (disarankan minimal 2 jam untuk split shift).`,
        });
      }
    }
  }

  // 3. Check total daily work hours (prevents 16-hour double shift while permitting split shift <= 12h)
  const existingSameDayMinutes = relevantExisting
    .filter((s) => s.type === 'work' && s.date === candidate.date)
    .reduce((sum, s) => sum + computeShiftDurationMinutes(s.start_time, s.end_time), 0);
  const projectedDailyMinutes = existingSameDayMinutes + durationMinutes;

  if (
    existingSameDayMinutes > 0 &&
    projectedDailyMinutes > MAX_DAILY_WORK_MINUTES &&
    !errors.some((e) => e.code === 'TIME_OVERLAP')
  ) {
    errors.push({
      code: 'MAX_DAILY_HOURS',
      severity: 'error',
      message: `Total jam kerja pada ${formatShortDateId(candidate.date)} menjadi ${formatMinutesAsHoursLabel(projectedDailyMinutes)} (melebihi batas aman 12 jam/hari untuk mencegah double shift berlebihan).`,
    });
  }

  // 4. Weekly overtime warning (> 48h/week)
  const weekDateSet = isValidDateKey(candidate.date)
    ? new Set(getWeekDates(candidate.date))
    : new Set<string>();
  const existingWeeklyMinutes = relevantExisting
    .filter((s) => s.type === 'work' && weekDateSet.has(s.date))
    .reduce((sum, s) => sum + computeShiftDurationMinutes(s.start_time, s.end_time), 0);
  const projectedWeeklyHours =
    Math.round(((existingWeeklyMinutes + durationMinutes) / 60) * 10) / 10;

  if (projectedWeeklyHours > WEEKLY_OVERTIME_THRESHOLD_HOURS) {
    warnings.push({
      code: 'WEEKLY_OVERTIME_WARNING',
      severity: 'warning',
      message: `Total jam kerja minggu ini menjadi ${projectedWeeklyHours} jam (melebihi batas normal ${WEEKLY_OVERTIME_THRESHOLD_HOURS} jam/minggu — berpotensi lembur).`,
    });
  }

  // 5. Consecutive working days warning (> 6 consecutive days without day off)
  const workDates = new Set(
    relevantExisting.filter((s) => s.type === 'work').map((s) => s.date)
  );
  if (isValidDateKey(candidate.date)) {
    workDates.add(candidate.date);
  }
  const consecutiveWorkDays = isValidDateKey(candidate.date)
    ? countConsecutiveWorkDays(workDates, candidate.date)
    : 0;

  if (consecutiveWorkDays > MAX_CONSECUTIVE_WORK_DAYS_WARNING) {
    warnings.push({
      code: 'CONSECUTIVE_DAYS_WARNING',
      severity: 'warning',
      message: `Karyawan terjadwal ${consecutiveWorkDays} hari kerja berturut-turut tanpa hari libur.`,
    });
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    durationHours: Math.round((durationMinutes / 60) * 10) / 10,
    projectedDailyHours: Math.round((projectedDailyMinutes / 60) * 10) / 10,
    projectedWeeklyHours,
    consecutiveWorkDays,
  };
}

/**
 * Validates swapping two scheduled shifts between two employees with full two-way conflict checking.
 */
export function validateShiftSwap(
  shiftAId: string,
  shiftBId: string,
  existingSchedules: EmployeeShiftSchedule[],
  employees: UserProfile[]
): ShiftSwapValidationResult {
  const shiftA = existingSchedules.find((s) => s.id === shiftAId);
  const shiftB = existingSchedules.find((s) => s.id === shiftBId);
  if (!shiftA || !shiftB) {
    return {
      ok: false,
      errors: [
        {
          code: 'EMPLOYEE_NOT_FOUND',
          severity: 'error',
          message: 'Salah satu jadwal shift yang dipilih untuk ditukar tidak ditemukan.',
        },
      ],
      warnings: [],
    };
  }
  if (shiftA.employee_id === shiftB.employee_id) {
    return {
      ok: false,
      errors: [
        {
          code: 'TIME_OVERLAP',
          severity: 'error',
          message: 'Pilih dua shift dari karyawan yang berbeda untuk ditukar.',
        },
      ],
      warnings: [],
    };
  }

  // Temporarily remove both shifts before validating each employee taking the other's slot
  const remaining = existingSchedules.filter((s) => s.id !== shiftA.id && s.id !== shiftB.id);

  const checkA = validateShiftScheduleCandidate(
    {
      employee_id: shiftA.employee_id,
      date: shiftB.date,
      shift_label: shiftB.shift_label,
      start_time: shiftB.start_time,
      end_time: shiftB.end_time,
      station: shiftB.station,
      type: shiftB.type,
      notes: shiftB.notes,
    },
    remaining,
    employees
  );

  const checkB = validateShiftScheduleCandidate(
    {
      employee_id: shiftB.employee_id,
      date: shiftA.date,
      shift_label: shiftA.shift_label,
      start_time: shiftA.start_time,
      end_time: shiftA.end_time,
      station: shiftA.station,
      type: shiftA.type,
      notes: shiftA.notes,
    },
    remaining,
    employees
  );

  const errors: ShiftValidationIssue[] = [
    ...checkA.errors.map((e) => ({ ...e, message: `${shiftA.employee_name}: ${e.message}` })),
    ...checkB.errors.map((e) => ({ ...e, message: `${shiftB.employee_name}: ${e.message}` })),
  ];
  const warnings: ShiftValidationIssue[] = [
    ...checkA.warnings.map((w) => ({ ...w, message: `${shiftA.employee_name}: ${w.message}` })),
    ...checkB.warnings.map((w) => ({ ...w, message: `${shiftB.employee_name}: ${w.message}` })),
  ];

  return {
    ok: errors.length === 0,
    errors,
    warnings,
  };
}

/**
 * Plans copying all shifts from `sourceWeekStart` (Monday) to `targetWeekStart` (Monday),
 * automatically validating each shift sequentially so conflicts or inactive employees are skipped safely.
 */
export function buildCopyWeekPlan(
  sourceWeekStart: string,
  targetWeekStart: string,
  existingSchedules: EmployeeShiftSchedule[],
  employees: UserProfile[],
  createdBy: string
): CopyWeekPlanResult {
  const sourceDates = getWeekDates(sourceWeekStart);
  const targetDates = getWeekDates(targetWeekStart);
  const dateMap = new Map<string, string>(
    sourceDates.map((src, idx) => [src, targetDates[idx]])
  );

  const sourceShifts = existingSchedules
    .filter((s) => dateMap.has(s.date))
    .sort((a, b) => a.date.localeCompare(b.date) || a.start_time.localeCompare(b.start_time));

  const simulatedPool: EmployeeShiftSchedule[] = [...existingSchedules];
  const validShiftsToAdd: CopyWeekPlanResult['validShiftsToAdd'] = [];
  const skipped: CopyWeekPlanResult['skipped'] = [];

  sourceShifts.forEach((src, idx) => {
    const targetDate = dateMap.get(src.date)!;
    const emp = employees.find((e) => e.id === src.employee_id);
    const candidate: ShiftCandidateInput = {
      employee_id: src.employee_id,
      date: targetDate,
      shift_label: src.shift_label,
      start_time: src.start_time,
      end_time: src.end_time,
      station: src.station,
      type: src.type,
      notes: src.notes,
    };

    const validation = validateShiftScheduleCandidate(candidate, simulatedPool, employees);
    if (!validation.ok) {
      skipped.push({
        sourceShift: src,
        targetDate,
        reason: validation.errors[0]?.message ?? 'Bentrok jadwal.',
      });
      return;
    }

    const planned: Omit<EmployeeShiftSchedule, 'id' | 'created_at' | 'updated_at'> = {
      employee_id: src.employee_id,
      employee_name: emp?.full_name ?? src.employee_name,
      date: targetDate,
      shift_label: src.shift_label,
      start_time: src.start_time,
      end_time: src.end_time,
      station: src.station,
      type: src.type,
      notes: src.notes,
      created_by: createdBy,
    };

    validShiftsToAdd.push(planned);
    simulatedPool.push({
      ...planned,
      id: `sim-copy-${idx}`,
      created_at: '',
      updated_at: '',
    });
  });

  return { validShiftsToAdd, skipped };
}

/**
 * Summarizes weekly roster health: total shifts, total hours, daily headcount, uncovered days,
 * per-employee hours/days, and overtime alerts.
 */
export function summarizeWeekRoster(
  weekDates: string[],
  schedules: EmployeeShiftSchedule[],
  employees: UserProfile[]
): WeekRosterSummary {
  const weekSet = new Set(weekDates);
  const activeEmpIds = new Set(employees.filter((e) => e.is_active).map((e) => e.id));
  const weekShifts = schedules.filter((s) => weekSet.has(s.date));

  const dailyHeadcount: Record<string, number> = {};
  const dailyUniqueEmployees = new Map<string, Set<string>>();
  for (const d of weekDates) {
    dailyHeadcount[d] = 0;
    dailyUniqueEmployees.set(d, new Set());
  }

  const employeeMinutes: Record<string, number> = {};
  const employeeDaySets = new Map<string, Set<string>>();
  let totalWorkShifts = 0;
  let totalOffEntries = 0;
  let totalMinutes = 0;

  for (const shift of weekShifts) {
    if (shift.type === 'work') {
      totalWorkShifts += 1;
      const mins = computeShiftDurationMinutes(shift.start_time, shift.end_time);
      totalMinutes += mins;
      employeeMinutes[shift.employee_id] = (employeeMinutes[shift.employee_id] ?? 0) + mins;
      if (!employeeDaySets.has(shift.employee_id)) {
        employeeDaySets.set(shift.employee_id, new Set());
      }
      employeeDaySets.get(shift.employee_id)!.add(shift.date);
      dailyUniqueEmployees.get(shift.date)?.add(shift.employee_id);
    } else {
      totalOffEntries += 1;
    }
  }

  const uncoveredDates: string[] = [];
  for (const d of weekDates) {
    const count = dailyUniqueEmployees.get(d)?.size ?? 0;
    dailyHeadcount[d] = count;
    if (count === 0) {
      uncoveredDates.push(d);
    }
  }

  const employeeWeeklyHours: Record<string, number> = {};
  const employeeWeeklyWorkDays: Record<string, number> = {};
  const overtimeEmployeeIds: string[] = [];

  for (const empId of Object.keys(employeeMinutes)) {
    const hrs = Math.round((employeeMinutes[empId] / 60) * 10) / 10;
    employeeWeeklyHours[empId] = hrs;
    employeeWeeklyWorkDays[empId] = employeeDaySets.get(empId)?.size ?? 0;
    if (hrs > WEEKLY_OVERTIME_THRESHOLD_HOURS) {
      overtimeEmployeeIds.push(empId);
    }
  }

  const activeScheduledEmployees = Array.from(employeeDaySets.keys()).filter((id) =>
    activeEmpIds.has(id)
  ).length;

  return {
    totalWorkShifts,
    totalOffEntries,
    totalScheduledHours: Math.round((totalMinutes / 60) * 10) / 10,
    activeScheduledEmployees,
    uncoveredDates,
    dailyHeadcount,
    employeeWeeklyHours,
    employeeWeeklyWorkDays,
    overtimeEmployeeIds,
  };
}
