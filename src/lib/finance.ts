import type { Budget, CategoryId, Transaction } from '@/types';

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

// ---------- Local spending history analysis ----------

export type SpendingCadence = 'weekly' | 'biweekly' | 'monthly';
export type AnalysisConfidence = 'medium' | 'high';

export interface SpendingTrendAlert {
  category: CategoryId;
  recent7DaySpend: number;
  baselineWeeklyAverage: number;
  increaseAmount: number;
  increasePercent: number;
}

export interface BudgetOverrunProjection {
  category: CategoryId;
  spentThisMonth: number;
  budgetLimit: number;
  projectedMonthEnd: number;
  projectedOverBy: number;
  confidence: AnalysisConfidence;
}

export interface RecurringExpenseCandidate {
  title: string;
  category: CategoryId;
  averageAmount: number;
  cadence: SpendingCadence;
  occurrences: number;
  confidence: AnalysisConfidence;
}

export interface SpendingAnalysisOptions {
  /** Minimum relative increase required for a category trend alert. Defaults to 25%. */
  minimumIncreasePercent?: number;
  /** Optional currency-specific absolute threshold. */
  minimumAbsoluteIncrease?: number;
}

export interface SpendingAnalysisResult {
  trendAlerts: SpendingTrendAlert[];
  budgetProjections: BudgetOverrunProjection[];
  recurringCandidates: RecurringExpenseCandidate[];
  /** True until all four baseline weeks contain at least one logged expense. */
  insufficientTrendHistory: boolean;
  observedBaselineWeeks: number;
  expensesAnalyzed: number;
  invalidExpensesExcluded: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const BASELINE_WEEKS = 4;
const RECURRING_LOOKBACK_DAYS = 180;

function isValidISODate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const timestamp = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value;
}

function utcDayNumber(value: string): number {
  return Date.parse(`${value}T00:00:00.000Z`) / DAY_MS;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle];
}

function normalizeExpenseTitle(title: string): string {
  return title
    .normalize('NFKC')
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/**
 * Analyze expense history entirely in memory. No data is sent to a server.
 * Recent category spending is compared with four preceding, fully observed
 * weeks. A week is considered observed when at least one valid expense exists
 * in any category; a category with no spending in an observed week contributes
 * zero to that category's baseline.
 */
export function analyzeSpendingHistory(
  transactions: Transaction[],
  budgets: Budget[],
  todayISO: string,
  options: SpendingAnalysisOptions = {},
): SpendingAnalysisResult {
  const empty: SpendingAnalysisResult = {
    trendAlerts: [],
    budgetProjections: [],
    recurringCandidates: [],
    insufficientTrendHistory: true,
    observedBaselineWeeks: 0,
    expensesAnalyzed: 0,
    invalidExpensesExcluded: 0,
  };
  if (!isValidISODate(todayISO)) return empty;

  const todayDay = utcDayNumber(todayISO);
  const expenses: Transaction[] = [];
  let invalidExpensesExcluded = 0;

  for (const tx of transactions) {
    if (tx.type !== 'expense' || tx.status === 'rejected') continue;
    const valid =
      Number.isFinite(tx.amount) && tx.amount > 0 &&
      typeof tx.category === 'string' && tx.category.length > 0 &&
      typeof tx.title === 'string' && isValidISODate(tx.date);
    if (!valid) {
      invalidExpensesExcluded++;
      continue;
    }
    if (tx.date <= todayISO && todayDay - utcDayNumber(tx.date) <= RECURRING_LOOKBACK_DAYS) {
      expenses.push(tx);
    }
  }

  // Recent 7-day category spend versus the four complete weeks immediately
  // before it. Do not report a trend when any baseline week lacks records.
  const observedWeekIndexes = new Set<number>();
  const baselineTotals = new Map<CategoryId, number>();
  const recentTotals = new Map<CategoryId, number>();
  const categoryIds = new Set<CategoryId>();

  for (const tx of expenses) {
    const ageDays = todayDay - utcDayNumber(tx.date);
    if (ageDays >= 0 && ageDays <= 6) {
      recentTotals.set(tx.category, (recentTotals.get(tx.category) ?? 0) + tx.amount);
      categoryIds.add(tx.category);
    } else if (ageDays >= 7 && ageDays <= 34) {
      const weekIndex = Math.floor((ageDays - 7) / 7);
      observedWeekIndexes.add(weekIndex);
      baselineTotals.set(tx.category, (baselineTotals.get(tx.category) ?? 0) + tx.amount);
      categoryIds.add(tx.category);
    }
  }

  const observedBaselineWeeks = observedWeekIndexes.size;
  const trendAlerts: SpendingTrendAlert[] = [];
  if (observedBaselineWeeks === BASELINE_WEEKS) {
    const minPercent = options.minimumIncreasePercent ?? 25;
    const configuredMinAmount = Math.max(0, options.minimumAbsoluteIncrease ?? 0);

    for (const category of categoryIds) {
      const baselineWeeklyAverage = (baselineTotals.get(category) ?? 0) / BASELINE_WEEKS;
      const recent7DaySpend = recentTotals.get(category) ?? 0;
      if (baselineWeeklyAverage <= 0 || recent7DaySpend <= baselineWeeklyAverage) continue;

      const increaseAmount = recent7DaySpend - baselineWeeklyAverage;
      const increasePercent = (increaseAmount / baselineWeeklyAverage) * 100;
      // The relative threshold avoids tiny fluctuations; the adaptive amount
      // floor filters negligible changes across currencies of different scales.
      const minimumAmount = Math.max(configuredMinAmount, 1, baselineWeeklyAverage * 0.1);
      if (increasePercent >= minPercent && increaseAmount >= minimumAmount) {
        trendAlerts.push({
          category,
          recent7DaySpend,
          baselineWeeklyAverage,
          increaseAmount,
          increasePercent,
        });
      }
    }
  }
  trendAlerts.sort((a, b) => b.increasePercent - a.increasePercent);

  // Linear month-end budget projection. Suppress projections during the first
  // six days of the month, when a small number of days makes the pace noisy.
  const [year, month, dayOfMonth] = todayISO.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const budgetProjections: BudgetOverrunProjection[] = [];
  if (dayOfMonth >= 7) {
    const monthPrefix = todayISO.slice(0, 7);
    for (const budget of budgets) {
      if (!Number.isFinite(budget.limit) || budget.limit <= 0) continue;
      const spentThisMonth = expenses
        .filter((tx) => tx.category === budget.category && tx.date.startsWith(monthPrefix))
        .reduce((sum, tx) => sum + tx.amount, 0);
      if (spentThisMonth <= 0) continue;

      const projectedMonthEnd = (spentThisMonth / dayOfMonth) * daysInMonth;
      const projectedOverBy = projectedMonthEnd - budget.limit;
      const meaningfulOverrun = Math.max(1, budget.limit * 0.05);
      if (projectedOverBy >= meaningfulOverrun) {
        budgetProjections.push({
          category: budget.category,
          spentThisMonth,
          budgetLimit: budget.limit,
          projectedMonthEnd,
          projectedOverBy,
          confidence: dayOfMonth >= 21 ? 'high' : 'medium',
        });
      }
    }
  }
  budgetProjections.sort((a, b) => b.projectedOverBy - a.projectedOverBy);

  // Candidate recurring charges are detected by normalized exact titles,
  // stable amounts, and consistent weekly, biweekly, or monthly intervals.
  const recurringGroups = new Map<string, Transaction[]>();
  for (const tx of expenses) {
    const normalizedTitle = normalizeExpenseTitle(tx.title);
    if (!normalizedTitle) continue;
    const key = `${tx.category}:${normalizedTitle}`;
    const group = recurringGroups.get(key) ?? [];
    group.push(tx);
    recurringGroups.set(key, group);
  }

  const cadenceRanges: { cadence: SpendingCadence; min: number; max: number }[] = [
    { cadence: 'weekly', min: 6, max: 8 },
    { cadence: 'biweekly', min: 13, max: 15 },
    { cadence: 'monthly', min: 25, max: 35 },
  ];
  const recurringCandidates: RecurringExpenseCandidate[] = [];

  for (const group of recurringGroups.values()) {
    if (group.length < 3) continue;
    const ordered = [...group].sort((a, b) => a.date.localeCompare(b.date));
    const amounts = ordered.map((tx) => tx.amount);
    const medianAmount = median(amounts);
    if (medianAmount <= 0 || Math.max(...amounts) - Math.min(...amounts) > Math.max(1, medianAmount * 0.1)) continue;

    const gaps = ordered.slice(1).map((tx, index) => utcDayNumber(tx.date) - utcDayNumber(ordered[index].date));
    const cadence = cadenceRanges.find((range) => gaps.every((gap) => gap >= range.min && gap <= range.max));
    if (!cadence) continue;

    recurringCandidates.push({
      title: ordered[ordered.length - 1].title.trim().slice(0, 80),
      category: ordered[ordered.length - 1].category,
      averageAmount: amounts.reduce((sum, amount) => sum + amount, 0) / amounts.length,
      cadence: cadence.cadence,
      occurrences: ordered.length,
      confidence: ordered.length >= 4 ? 'high' : 'medium',
    });
  }
  recurringCandidates.sort((a, b) => b.occurrences - a.occurrences);

  return {
    trendAlerts,
    budgetProjections,
    recurringCandidates,
    insufficientTrendHistory: observedBaselineWeeks < BASELINE_WEEKS,
    observedBaselineWeeks,
    expensesAnalyzed: expenses.length,
    invalidExpensesExcluded,
  };
}