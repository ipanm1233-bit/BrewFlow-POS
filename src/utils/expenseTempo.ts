import type {
  ExpensePayeeType,
  ExpensePaymentMethod,
  ExpensePaymentStatus,
  ExpensePaymentTerm,
  PurchaseRecord,
} from '../types';

export type TempoDueState = 'paid' | 'overdue' | 'due_soon' | 'upcoming' | 'no_due_date';

export interface TempoDueEvaluation {
  state: TempoDueState;
  daysRemaining: number | null;
  label: string;
}

export interface TempoPayablesSummary {
  unpaidCount: number;
  unpaidTotal: number;
  overdueCount: number;
  overdueTotal: number;
  dueSoonCount: number;
  supplierUnpaidCount: number;
  supplierUnpaidTotal: number;
  individualUnpaidCount: number;
  individualUnpaidTotal: number;
  paidTempoCount: number;
  paidTempoTotal: number;
}

export type ExpenseStatusFilterOption =
  | 'all'
  | 'tempo_unpaid'
  | 'tempo_overdue'
  | 'tempo_paid'
  | 'cash_paid';

export function resolvePurchasePayeeType(po: Pick<PurchaseRecord, 'payee_type'>): ExpensePayeeType {
  return po.payee_type === 'individual' ? 'individual' : 'supplier';
}

export function resolvePurchasePaymentTerm(
  po: Pick<PurchaseRecord, 'payment_term' | 'payment_status' | 'due_date'>
): ExpensePaymentTerm {
  if (po.payment_term === 'tempo') return 'tempo';
  if (po.payment_status === 'unpaid' || Boolean(po.due_date)) return 'tempo';
  return 'cash_immediate';
}

export function resolvePurchasePaymentStatus(
  po: Pick<PurchaseRecord, 'payment_status'>
): ExpensePaymentStatus {
  return po.payment_status === 'unpaid' ? 'unpaid' : 'paid';
}

export function getPayeeTypeLabel(payeeType?: ExpensePayeeType): string {
  return payeeType === 'individual' ? 'Perorangan' : 'Supplier / Vendor';
}

export function getPaymentTermLabel(term?: ExpensePaymentTerm): string {
  return term === 'tempo' ? 'Tempo' : 'Langsung Lunas';
}

export function getPaymentStatusLabel(status?: ExpensePaymentStatus): string {
  return status === 'unpaid' ? 'Belum Lunas' : 'Lunas';
}

/**
 * Formats a YYYY-MM-DD date string shifted by `daysFromBase` days from `baseDate`.
 */
export function buildDueDateOffset(daysFromBase: number, baseDate: Date = new Date()): string {
  const d = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate());
  d.setDate(d.getDate() + Math.max(0, Math.round(daysFromBase)));
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

/**
 * Normalizes a due date string (`YYYY-MM-DD` or ISO) to local midnight Date.
 */
function parseLocalDateOnly(raw?: string | null): Date | null {
  if (!raw || !raw.trim()) return null;
  const trimmed = raw.trim();
  const ymdMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (ymdMatch) {
    const year = Number(ymdMatch[1]);
    const month = Number(ymdMatch[2]) - 1;
    const day = Number(ymdMatch[3]);
    const d = new Date(year, month, day);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  return new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
}

/**
 * Formats a due date string into concise Indonesian date (e.g. "15 Des 2026").
 */
export function formatDueDateShort(raw?: string | null): string {
  const d = parseLocalDateOnly(raw);
  if (!d) return '-';
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(d);
}

/**
 * Evaluates due-date urgency for a purchase record relative to `now`.
 */
export function evaluateTempoDueStatus(
  po: Pick<PurchaseRecord, 'payment_status' | 'payment_term' | 'due_date'>,
  now: Date = new Date()
): TempoDueEvaluation {
  const status = resolvePurchasePaymentStatus(po);
  if (status === 'paid') {
    return {
      state: 'paid',
      daysRemaining: null,
      label: 'Lunas',
    };
  }

  const dueDate = parseLocalDateOnly(po.due_date);
  if (!dueDate) {
    return {
      state: 'no_due_date',
      daysRemaining: null,
      label: 'Belum Lunas',
    };
  }

  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diffDays = Math.round((dueDate.getTime() - today.getTime()) / (24 * 60 * 60 * 1000));

  if (diffDays < 0) {
    const overdueDays = Math.abs(diffDays);
    return {
      state: 'overdue',
      daysRemaining: diffDays,
      label: `Lewat ${overdueDays} hari`,
    };
  }
  if (diffDays === 0) {
    return {
      state: 'due_soon',
      daysRemaining: 0,
      label: 'Jatuh tempo hari ini',
    };
  }
  if (diffDays <= 3) {
    return {
      state: 'due_soon',
      daysRemaining: diffDays,
      label: `${diffDays} hari lagi`,
    };
  }
  return {
    state: 'upcoming',
    daysRemaining: diffDays,
    label: `${diffDays} hari lagi`,
  };
}

/**
 * Computes aggregate payables metrics across all purchase/expense records.
 */
export function calculateTempoPayablesSummary(
  purchases: PurchaseRecord[],
  now: Date = new Date()
): TempoPayablesSummary {
  const summary: TempoPayablesSummary = {
    unpaidCount: 0,
    unpaidTotal: 0,
    overdueCount: 0,
    overdueTotal: 0,
    dueSoonCount: 0,
    supplierUnpaidCount: 0,
    supplierUnpaidTotal: 0,
    individualUnpaidCount: 0,
    individualUnpaidTotal: 0,
    paidTempoCount: 0,
    paidTempoTotal: 0,
  };

  for (const po of purchases) {
    const term = resolvePurchasePaymentTerm(po);
    const status = resolvePurchasePaymentStatus(po);
    const amount = Math.max(0, Number(po.total_cost) || 0);

    if (status === 'unpaid') {
      summary.unpaidCount += 1;
      summary.unpaidTotal += amount;

      const payeeType = resolvePurchasePayeeType(po);
      if (payeeType === 'individual') {
        summary.individualUnpaidCount += 1;
        summary.individualUnpaidTotal += amount;
      } else {
        summary.supplierUnpaidCount += 1;
        summary.supplierUnpaidTotal += amount;
      }

      const dueEval = evaluateTempoDueStatus(po, now);
      if (dueEval.state === 'overdue') {
        summary.overdueCount += 1;
        summary.overdueTotal += amount;
      } else if (dueEval.state === 'due_soon') {
        summary.dueSoonCount += 1;
      }
    } else if (term === 'tempo') {
      summary.paidTempoCount += 1;
      summary.paidTempoTotal += amount;
    }
  }

  return summary;
}

/**
 * Checks whether a purchase matches a given payment status filter option.
 */
export function matchesExpenseStatusFilter(
  po: PurchaseRecord,
  filter: ExpenseStatusFilterOption,
  now: Date = new Date()
): boolean {
  if (filter === 'all') return true;
  const term = resolvePurchasePaymentTerm(po);
  const status = resolvePurchasePaymentStatus(po);

  switch (filter) {
    case 'tempo_unpaid':
      return status === 'unpaid';
    case 'tempo_overdue':
      return status === 'unpaid' && evaluateTempoDueStatus(po, now).state === 'overdue';
    case 'tempo_paid':
      return term === 'tempo' && status === 'paid';
    case 'cash_paid':
      return term === 'cash_immediate' && status === 'paid';
    default:
      return true;
  }
}

/**
 * Pure transition: marks a purchase as Lunas (paid) or reverts it to Belum Lunas (unpaid).
 */
export function applyTempoStatusUpdate(
  purchase: PurchaseRecord,
  input: {
    nextStatus: ExpensePaymentStatus;
    settlementPaymentMethod?: ExpensePaymentMethod;
    settlementNotes?: string;
    paidAtIso?: string;
    actorName: string;
  }
): PurchaseRecord {
  const nextTerm: ExpensePaymentTerm =
    input.nextStatus === 'unpaid' ? 'tempo' : resolvePurchasePaymentTerm(purchase);

  if (input.nextStatus === 'paid') {
    const method = input.settlementPaymentMethod ?? purchase.payment_method ?? 'transfer';
    const paidAt = input.paidAtIso ?? new Date().toISOString();
    const cleanSettlementNote = input.settlementNotes?.trim() || undefined;
    return {
      ...purchase,
      payment_term: nextTerm,
      payment_status: 'paid',
      payment_method: method,
      settlement_payment_method: method,
      paid_at: paidAt,
      paid_by_name: input.actorName.trim() || 'Pengguna',
      settlement_notes: cleanSettlementNote,
    };
  }

  return {
    ...purchase,
    payment_term: 'tempo',
    payment_status: 'unpaid',
    paid_at: undefined,
    paid_by_name: undefined,
    settlement_payment_method: undefined,
    settlement_notes: undefined,
  };
}
