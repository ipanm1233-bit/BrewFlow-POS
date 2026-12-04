import test from 'node:test';
import assert from 'node:assert/strict';
import type { EmployeeShiftSchedule, UserProfile } from '../types';
import {
  buildCopyWeekPlan,
  computeShiftDurationMinutes,
  getWeekDates,
  summarizeWeekRoster,
  validateShiftScheduleCandidate,
  validateShiftSwap,
} from './employeeShifting';

const MOCK_EMPLOYEES: UserProfile[] = [
  {
    id: 'emp-1',
    full_name: 'Raka Barista',
    email: 'raka@brewflow.id',
    role: 'cashier',
    phone_number: '0811111111',
    avatar_initials: 'RB',
    is_active: true,
    position: 'Barista',
    created_at: '2026-01-01T00:00:00Z',
  },
  {
    id: 'emp-2',
    full_name: 'Nadia Kasir',
    email: 'nadia@brewflow.id',
    role: 'cashier',
    phone_number: '0822222222',
    avatar_initials: 'NK',
    is_active: true,
    position: 'Kasir',
    created_at: '2026-01-01T00:00:00Z',
  },
  {
    id: 'emp-inactive',
    full_name: 'Dimas Resign',
    email: 'dimas@brewflow.id',
    role: 'cashier',
    phone_number: '0833333333',
    avatar_initials: 'DR',
    is_active: false,
    position: 'Barista',
    created_at: '2026-01-01T00:00:00Z',
  },
];

function makeShift(
  overrides: Partial<EmployeeShiftSchedule> & Pick<EmployeeShiftSchedule, 'id' | 'employee_id' | 'date'>
): EmployeeShiftSchedule {
  const emp = MOCK_EMPLOYEES.find((e) => e.id === overrides.employee_id);
  return {
    employee_name: emp?.full_name ?? 'Staf',
    shift_label: 'Shift Pagi',
    start_time: '07:00',
    end_time: '15:00',
    station: 'Barista & Kasir',
    type: 'work',
    created_by: 'Owner',
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
    ...overrides,
  };
}

test('computeShiftDurationMinutes handles daytime and cross-midnight overnight shifts', () => {
  assert.equal(computeShiftDurationMinutes('07:00', '15:00'), 480);
  assert.equal(computeShiftDurationMinutes('22:00', '06:00'), 480);
  assert.equal(computeShiftDurationMinutes('15:00', '15:00'), 0);
  assert.equal(computeShiftDurationMinutes('99:00', '15:00'), 0);
});

test('validateShiftScheduleCandidate blocks same-day overlap, cross-midnight overlap, and clopening rest violations', () => {
  const existing: EmployeeShiftSchedule[] = [
    makeShift({
      id: 's-1',
      employee_id: 'emp-1',
      date: '2026-12-04',
      shift_label: 'Shift Pagi',
      start_time: '07:00',
      end_time: '15:00',
    }),
    makeShift({
      id: 's-overnight',
      employee_id: 'emp-2',
      date: '2026-12-03',
      shift_label: 'Shift Malam',
      start_time: '22:00',
      end_time: '06:00',
    }),
  ];

  // 1. Same-day partial overlap (14:00-15:00 overlaps Shift Pagi 07:00-15:00)
  const overlapRes = validateShiftScheduleCandidate(
    {
      employee_id: 'emp-1',
      date: '2026-12-04',
      shift_label: 'Shift Siang',
      start_time: '14:00',
      end_time: '22:00',
      station: 'Barista',
      type: 'work',
    },
    existing,
    MOCK_EMPLOYEES
  );
  assert.equal(overlapRes.ok, false);
  assert.equal(overlapRes.errors.some((e) => e.code === 'TIME_OVERLAP'), true);

  // 2. Cross-midnight overlap (emp-2 worked 22:00 Dec 3 -> 06:00 Dec 4, cannot start 05:30 Dec 4)
  const overnightOverlap = validateShiftScheduleCandidate(
    {
      employee_id: 'emp-2',
      date: '2026-12-04',
      shift_label: 'Shift Pagi Awal',
      start_time: '05:30',
      end_time: '13:30',
      station: 'Kasir',
      type: 'work',
    },
    existing,
    MOCK_EMPLOYEES
  );
  assert.equal(overnightOverlap.ok, false);
  assert.equal(overnightOverlap.errors.some((e) => e.code === 'TIME_OVERLAP'), true);

  // 3. Cross-day insufficient rest gap (emp-2 finishes 06:00 Dec 4 -> starting 10:00 Dec 4 is only 4h rest < 8h)
  const clopeningRes = validateShiftScheduleCandidate(
    {
      employee_id: 'emp-2',
      date: '2026-12-04',
      shift_label: 'Shift Siang',
      start_time: '10:00',
      end_time: '18:00',
      station: 'Kasir',
      type: 'work',
    },
    existing,
    MOCK_EMPLOYEES
  );
  assert.equal(clopeningRes.ok, false);
  assert.equal(clopeningRes.errors.some((e) => e.code === 'MIN_REST_BETWEEN_DAYS'), true);

  // 4. Editing existing shift excludes itself -> allowed!
  const selfEditRes = validateShiftScheduleCandidate(
    {
      employee_id: 'emp-1',
      date: '2026-12-04',
      shift_label: 'Shift Pagi (Update)',
      start_time: '07:00',
      end_time: '15:00',
      station: 'Supervisor',
      type: 'work',
    },
    existing,
    MOCK_EMPLOYEES,
    { excludeShiftId: 's-1' }
  );
  assert.equal(selfEditRes.ok, true);
});

test('validateShiftScheduleCandidate blocks 16h double shifts, inactive employees, and leave conflicts, while permitting valid split shifts', () => {
  const existing: EmployeeShiftSchedule[] = [
    makeShift({
      id: 's-morning',
      employee_id: 'emp-1',
      date: '2026-12-04',
      shift_label: 'Shift Pagi',
      start_time: '07:00',
      end_time: '15:00',
    }),
    makeShift({
      id: 's-split-1',
      employee_id: 'emp-2',
      date: '2026-12-04',
      shift_label: 'Split Pagi',
      start_time: '08:00',
      end_time: '12:00',
    }),
    makeShift({
      id: 's-off',
      employee_id: 'emp-2',
      date: '2026-12-05',
      shift_label: 'Libur / Cuti',
      start_time: '00:00',
      end_time: '00:00',
      type: 'off',
    }),
  ];

  // Back-to-back 16h double shift on same day -> blocked (MAX_DAILY_HOURS)
  const doubleShift = validateShiftScheduleCandidate(
    {
      employee_id: 'emp-1',
      date: '2026-12-04',
      shift_label: 'Shift Sore',
      start_time: '15:00',
      end_time: '23:00',
      station: 'Barista',
      type: 'work',
    },
    existing,
    MOCK_EMPLOYEES
  );
  assert.equal(doubleShift.ok, false);
  assert.equal(doubleShift.errors.some((e) => e.code === 'MAX_DAILY_HOURS'), true);

  // Valid split shift (08:00-12:00 + 17:00-21:00 = 8h/day, 5h break) -> allowed!
  const validSplit = validateShiftScheduleCandidate(
    {
      employee_id: 'emp-2',
      date: '2026-12-04',
      shift_label: 'Split Sore',
      start_time: '17:00',
      end_time: '21:00',
      station: 'Kasir',
      type: 'work',
    },
    existing,
    MOCK_EMPLOYEES
  );
  assert.equal(validSplit.ok, true);
  assert.equal(validSplit.projectedDailyHours, 8);

  // Scheduling work on Libur/Cuti date -> blocked (LEAVE_CONFLICT)
  const leaveConflict = validateShiftScheduleCandidate(
    {
      employee_id: 'emp-2',
      date: '2026-12-05',
      shift_label: 'Shift Pagi',
      start_time: '07:00',
      end_time: '15:00',
      station: 'Kasir',
      type: 'work',
    },
    existing,
    MOCK_EMPLOYEES
  );
  assert.equal(leaveConflict.ok, false);
  assert.equal(leaveConflict.errors.some((e) => e.code === 'LEAVE_CONFLICT'), true);

  // Marking Libur/Cuti on a date that already has a work shift -> blocked (LEAVE_CONFLICT)
  const offOverWork = validateShiftScheduleCandidate(
    {
      employee_id: 'emp-1',
      date: '2026-12-04',
      shift_label: 'Libur / Cuti',
      start_time: '00:00',
      end_time: '00:00',
      station: 'Barista',
      type: 'off',
    },
    existing,
    MOCK_EMPLOYEES
  );
  assert.equal(offOverWork.ok, false);
  assert.equal(offOverWork.errors.some((e) => e.code === 'LEAVE_CONFLICT'), true);

  // Inactive employee -> blocked
  const inactiveRes = validateShiftScheduleCandidate(
    {
      employee_id: 'emp-inactive',
      date: '2026-12-04',
      shift_label: 'Shift Pagi',
      start_time: '07:00',
      end_time: '15:00',
      station: 'Barista',
      type: 'work',
    },
    existing,
    MOCK_EMPLOYEES
  );
  assert.equal(inactiveRes.ok, false);
  assert.equal(inactiveRes.errors.some((e) => e.code === 'INACTIVE_EMPLOYEE'), true);
});

test('validateShiftScheduleCandidate emits overtime and 7-consecutive-day warnings without falsely blocking', () => {
  const weekDates = getWeekDates('2026-12-04'); // Mon Nov 30 .. Sun Dec 6
  const existing: EmployeeShiftSchedule[] = weekDates.slice(0, 6).map((d, idx) =>
    makeShift({
      id: `s-wk-${idx}`,
      employee_id: 'emp-1',
      date: d,
      start_time: '08:00',
      end_time: '17:00', // 9h x 6 = 54h
    })
  );

  const day7 = validateShiftScheduleCandidate(
    {
      employee_id: 'emp-1',
      date: weekDates[6],
      shift_label: 'Shift Minggu',
      start_time: '08:00',
      end_time: '16:00',
      station: 'Barista',
      type: 'work',
    },
    existing,
    MOCK_EMPLOYEES
  );

  assert.equal(day7.ok, true);
  assert.equal(day7.warnings.some((w) => w.code === 'WEEKLY_OVERTIME_WARNING'), true);
  assert.equal(day7.warnings.some((w) => w.code === 'CONSECUTIVE_DAYS_WARNING'), true);
  assert.equal(day7.consecutiveWorkDays, 7);
});

test('validateShiftSwap enforces two-way conflict detection and buildCopyWeekPlan skips conflicts safely', () => {
  const shifts: EmployeeShiftSchedule[] = [
    makeShift({
      id: 'swap-a',
      employee_id: 'emp-1',
      date: '2026-12-04',
      shift_label: 'Shift Pagi',
      start_time: '07:00',
      end_time: '15:00',
    }),
    makeShift({
      id: 'swap-b',
      employee_id: 'emp-2',
      date: '2026-12-05',
      shift_label: 'Shift Sore',
      start_time: '15:00',
      end_time: '23:00',
    }),
    // emp-1 already has Libur on Dec 5 -> swapping swap-a & swap-b would force emp-1 to work on Libur!
    makeShift({
      id: 'emp1-off-dec5',
      employee_id: 'emp-1',
      date: '2026-12-05',
      shift_label: 'Libur / Cuti',
      start_time: '00:00',
      end_time: '00:00',
      type: 'off',
    }),
  ];

  const badSwap = validateShiftSwap('swap-a', 'swap-b', shifts, MOCK_EMPLOYEES);
  assert.equal(badSwap.ok, false);
  assert.equal(badSwap.errors.some((e) => e.code === 'LEAVE_CONFLICT'), true);

  // Without the leave block, swapping works cleanly
  const cleanSwap = validateShiftSwap(
    'swap-a',
    'swap-b',
    shifts.filter((s) => s.id !== 'emp1-off-dec5'),
    MOCK_EMPLOYEES
  );
  assert.equal(cleanSwap.ok, true);

  // Copy week plan skips conflict on target week + skips inactive employee
  const prevWeekMonday = '2026-11-30';
  const nextWeekMonday = '2026-12-07';
  const copySource: EmployeeShiftSchedule[] = [
    makeShift({ id: 'src-1', employee_id: 'emp-1', date: '2026-11-30', start_time: '07:00', end_time: '15:00' }),
    makeShift({ id: 'src-2', employee_id: 'emp-2', date: '2026-12-01', start_time: '15:00', end_time: '23:00' }),
    makeShift({ id: 'src-inactive', employee_id: 'emp-inactive', date: '2026-12-02', start_time: '07:00', end_time: '15:00' }),
    // Target conflict already exists on 2026-12-07 for emp-1
    makeShift({ id: 'target-existing', employee_id: 'emp-1', date: '2026-12-07', start_time: '09:00', end_time: '17:00' }),
  ];

  const plan = buildCopyWeekPlan(prevWeekMonday, nextWeekMonday, copySource, MOCK_EMPLOYEES, 'Owner');
  assert.equal(plan.validShiftsToAdd.length, 1);
  assert.equal(plan.validShiftsToAdd[0].employee_id, 'emp-2');
  assert.equal(plan.validShiftsToAdd[0].date, '2026-12-08');
  assert.equal(plan.skipped.length, 2);

  // Weekly roster summary checks headcount & uncovered days
  const summary = summarizeWeekRoster(getWeekDates('2026-12-04'), shifts, MOCK_EMPLOYEES);
  assert.equal(summary.totalWorkShifts, 2);
  assert.equal(summary.totalOffEntries, 1);
  assert.equal(summary.totalScheduledHours, 16);
  assert.equal(summary.uncoveredDates.length, 5);
});
