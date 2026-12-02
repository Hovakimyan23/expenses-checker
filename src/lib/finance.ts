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

export interface ForecastCategory {
  category: string;
  projected: number;
  weeklyRate: number;
}

export interface ForecastResult {
  status: 'insufficient' | 'ok';
  weeksUsed: number;
  projectedTotal: number;
  projectedIncome: number;
  categories: ForecastCategory[];
}

const MIN_HISTORY_DAYS = 21;
const MIN_TRANSACTIONS = 5;

export function forecastSpending(
  transactions: Transaction[],
  daysAhead: number,
  todayISO: string,
): ForecastResult {
  if (daysAhead <= 0) {
    return { status: 'insufficient', weeksUsed: 0, projectedTotal: 0, projectedIncome: 0, categories: [] };
  }

  // Use up to 8 weeks of history
  const historyStart = new Date(todayISO + 'T00:00:00');
  historyStart.setDate(historyStart.getDate() - 56);
  const startISO = historyStart.toISOString().slice(0, 10);

  const history = transactions.filter((t) => t.date >= startISO && t.date <= todayISO);
  if (history.length < MIN_TRANSACTIONS) {
    return { status: 'insufficient', weeksUsed: 0, projectedTotal: 0, projectedIncome: 0, categories: [] };
  }

  const spanDays = Math.max(
    MIN_HISTORY_DAYS,
    daysUntil(startISO, todayISO),
  );
  const spanWeeks = spanDays / 7;

  const byCat = new Map<string, number>();
  let totalExpense = 0;
  let totalIncome = 0;
  for (const t of history) {
    if (t.type === 'expense') {
      if (t.status && t.status !== 'approved') continue;
      byCat.set(t.category, (byCat.get(t.category) ?? 0) + t.amount);
      totalExpense += t.amount;
    } else {
      totalIncome += t.amount;
    }
  }

  if (spanDays < MIN_HISTORY_DAYS || totalExpense <= 0) {
    return { status: 'insufficient', weeksUsed: 0, projectedTotal: 0, projectedIncome: 0, categories: [] };
  }

  const categories: ForecastCategory[] = Array.from(byCat.entries())
    .map(([category, total]) => {
      const weeklyRate = total / spanWeeks;
      return { category, weeklyRate, projected: weeklyRate * (daysAhead / 7) };
    })
    .sort((a, b) => b.projected - a.projected);

  return {
    status: 'ok',
    weeksUsed: Math.round(spanWeeks * 10) / 10,
    projectedTotal: totalExpense / spanWeeks * (daysAhead / 7),
    projectedIncome: totalIncome / spanWeeks * (daysAhead / 7),
    categories,
  };
}
