import type { Transaction } from '@/types';

export interface PlannedPayment {
  id: string;
  name: string;
  amount: number;
  date: string; // ISO yyyy-mm-dd
}

export interface IncomePlan {
  availableAmount: string;
  nextIncomeDate: string;
  nextIncomeAmount: string;
  reserveAmount: string;
  payments: PlannedPayment[];
}

export interface PaymentValidation {
  valid: boolean;
  error?: 'invalidName' | 'invalidAmount' | 'invalidDate';
}

export interface PlanInput {
  availableAmount: number | null;
  nextIncomeDate: string | null;
  reserveAmount: number;
  payments: PlannedPayment[];
}

export type PlanStatus =
  | 'missingAvailable'
  | 'missingDate'
  | 'pastDate'
  | 'incomeToday'
  | 'surplus'
  | 'zero'
  | 'deficit'
  | 'invalid';

export interface PlanResult {
  status: PlanStatus;
  daysLeft: number;
  duePayments: PlannedPayment[];
  dueTotal: number;
  freeAmount: number | null;
  dailyLimit: number | null;
  shortfall: number | null;
}

export function validatePayment(p: { name: string; amount: string; date: string }): PaymentValidation {
  if (!p.name.trim()) return { valid: false, error: 'invalidName' };
  const amt = Number(p.amount);
  if (!p.amount.trim() || !isFinite(amt) || amt < 0) return { valid: false, error: 'invalidAmount' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(p.date) || isNaN(new Date(p.date + 'T00:00:00').getTime())) {
    return { valid: false, error: 'invalidDate' };
  }
  return { valid: true };
}

function parseAmount(raw: string): number | null {
  if (!raw.trim()) return null;
  const n = Number(raw);
  if (!isFinite(n) || n < 0) return null;
  return n;
}

export function daysUntil(fromISO: string, toISO: string): number {
  const a = new Date(fromISO + 'T00:00:00');
  const b = new Date(toISO + 'T00:00:00');
  return Math.round((b.getTime() - a.getTime()) / 86400000);
}

export function computePlan(input: PlanInput, todayISO: string): PlanResult {
  const empty: PlanResult = {
    status: 'invalid',
    daysLeft: 0,
    duePayments: [],
    dueTotal: 0,
    freeAmount: null,
    dailyLimit: null,
    shortfall: null,
  };

  const available = input.availableAmount;
  if (available === null) return { ...empty, status: 'missingAvailable' };

  if (!input.nextIncomeDate || !/^\d{4}-\d{2}-\d{2}$/.test(input.nextIncomeDate)) {
    return { ...empty, status: 'missingDate' };
  }
  const daysLeft = daysUntil(todayISO, input.nextIncomeDate);
  if (isNaN(daysLeft)) return { ...empty, status: 'missingDate' };
  if (daysLeft < 0) return { ...empty, status: 'pastDate', daysLeft };
  if (daysLeft === 0) return { ...empty, status: 'incomeToday', daysLeft: 0 };

  // Payments due today or later, up to and including income day
  const duePayments = input.payments
    .filter((p) => p.date >= todayISO && p.date <= input.nextIncomeDate!)
    .sort((a, b) => a.date.localeCompare(b.date));
  const dueTotal = duePayments.reduce((s, p) => s + p.amount, 0);

  const freeAmount = available - dueTotal - input.reserveAmount;

  if (freeAmount < 0) {
    return { status: 'deficit', daysLeft, duePayments, dueTotal, freeAmount, dailyLimit: null, shortfall: -freeAmount };
  }
  if (freeAmount === 0) {
    return { status: 'zero', daysLeft, duePayments, dueTotal, freeAmount: 0, dailyLimit: 0, shortfall: null };
  }
  // dailyLimit: full precision, rounding only at display time
  return {
    status: 'surplus',
    daysLeft,
    duePayments,
    dueTotal,
    freeAmount,
    dailyLimit: freeAmount / daysLeft,
    shortfall: null,
  };
}

// ---------- Spending forecast ----------

export type ForecastConfidence = 'low' | 'medium' | 'high';

export interface ForecastCategory {
  category: string;
  weeklyAverage: number;
  projected: number;
}

export interface ForecastResult {
  status: 'insufficient' | 'ok';
  weeksUsed: number;
  transactionsUsed: number;
  excludedInvalid: number;
  projectedTotal: number;
  categories: ForecastCategory[];
  confidence: ForecastConfidence;
}

const MAX_HISTORY_DAYS = 56; // 8 weeks
const WEEKS_IN_HISTORY = 8;
const MIN_EXPENSE_COUNT = 10;

/**
 * Average weekly spending per category over the last 8 weeks (or the whole
 * history if shorter), then projected over the days remaining until the next
 * income. Weeks with no transactions at all are excluded from the average so
 * gaps in record-keeping don't drag the estimate down; a week containing at
 * least one expense counts at its actual spent amount.
 */
export function forecastSpending(
  transactions: Transaction[],
  daysAhead: number,
  todayISO: string,
): ForecastResult {
  const empty: ForecastResult = {
    status: 'insufficient',
    weeksUsed: 0,
    transactionsUsed: 0,
    excludedInvalid: 0,
    projectedTotal: 0,
    categories: [],
    confidence: 'low',
  };
  if (daysAhead <= 0) return empty;

  const historyStart = new Date(todayISO + 'T00:00:00');
  historyStart.setDate(historyStart.getDate() - MAX_HISTORY_DAYS);
  const startISO = historyStart.toISOString().slice(0, 10);

  // Keep only valid expenses: expense type, positive finite amount, valid date,
  // known category, within the history window. Transfers/refunds never appear
  // as expenses in this data model (they are income type), so nothing extra to
  // filter there.
  const expenses: Transaction[] = [];
  let excludedInvalid = 0;
  for (const t of transactions) {
    if (t.type !== 'expense') continue;
    const valid =
      isFinite(t.amount) && t.amount > 0 &&
      /^\d{4}-\d{2}-\d{2}$/.test(t.date) && !isNaN(new Date(t.date + 'T00:00:00').getTime());
    if (!valid || t.date < startISO || t.date > todayISO) {
      if (!valid) excludedInvalid++;
      continue;
    }
    expenses.push(t);
  }

  if (expenses.length === 0) return empty;

  // Group into up to 8 week buckets ending today; per category, track total
  // spent and the number of weeks that actually had spending in it, so week
  // gaps without any records don't drag the average down.
  const totals = new Map<string, number>();
  const activeWeeksByCategory = new Map<string, Set<number>>();
  let transactionsUsed = 0;
  for (const t of expenses) {
    const age = daysUntil(t.date, todayISO);
    const weekIndex = Math.min(WEEKS_IN_HISTORY - 1, Math.floor(age / 7));
    totals.set(t.category, (totals.get(t.category) ?? 0) + t.amount);
    const activeWeeks = activeWeeksByCategory.get(t.category) ?? new Set<number>();
    activeWeeks.add(weekIndex);
    activeWeeksByCategory.set(t.category, activeWeeks);
    transactionsUsed++;
  }

  const weekIndexesWithAnyData = new Set<number>();
  const categories: ForecastCategory[] = [];
  let projectedTotal = 0;
  for (const [category, total] of totals) {
    const activeWeeks = activeWeeksByCategory.get(category)!.size;
    for (const idx of activeWeeksByCategory.get(category)!) weekIndexesWithAnyData.add(idx);
    const weeklyAverage = total / activeWeeks;
    const projected = weeklyAverage * (daysAhead / 7);
    categories.push({ category, weeklyAverage, projected });
    projectedTotal += projected;
  }
  categories.sort((a, b) => b.projected - a.projected);

  const weeksWithData = weekIndexesWithAnyData.size;
  const confidence: ForecastConfidence =
    weeksWithData >= 4 && transactionsUsed >= MIN_EXPENSE_COUNT ? 'high'
    : weeksWithData >= 2 ? 'medium'
    : 'low';

  return {
    status: 'ok',
    weeksUsed: weeksWithData,
    transactionsUsed,
    excludedInvalid,
    projectedTotal,
    categories,
    confidence,
  };
}
