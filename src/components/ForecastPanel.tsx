import { useMemo } from 'react';
import { TrendingDown, Info, AlertTriangle } from 'lucide-react';
import { formatCurrency } from '@/lib/format';
import { useSettings } from '@/context/SettingsContext';
import { useLocalStorage } from '@/hooks/useLocalStorage';
import { forecastSpending, computePlan, type IncomePlan, type ForecastResult } from '@/lib/finance';
import { todayISO } from '@/lib/format';
import { CATEGORY_MAP } from '@/constants';
import type { Transaction } from '@/types';

interface ForecastPanelProps {
  transactions: Transaction[];
}

const PLAN_KEY = 'finch.incomePlan';

export function ForecastPanel({ transactions }: ForecastPanelProps) {
  const { t, currency } = useSettings();
  const [plan] = useLocalStorage<IncomePlan>(PLAN_KEY, {
    availableAmount: '',
    nextIncomeDate: '',
    nextIncomeAmount: '',
    reserveAmount: '',
    payments: [],
  });

  const today = todayISO();

  const daysAhead = useMemo(() => {
    if (!plan.nextIncomeDate) return 0;
    const planResult = computePlan(
      {
        availableAmount: Number(plan.availableAmount) || null,
        nextIncomeDate: plan.nextIncomeDate || null,
        reserveAmount: Number(plan.reserveAmount) || 0,
        payments: plan.payments,
      },
      today,
    );
    return planResult.status === 'surplus' || planResult.status === 'zero' || planResult.status === 'deficit'
      ? planResult.daysLeft
      : 0;
  }, [plan, today]);

  const forecast: ForecastResult = useMemo(
    () => forecastSpending(transactions, daysAhead, today),
    [transactions, daysAhead, today],
  );

  const planFree = useMemo(() => {
    if (daysAhead <= 0) return null;
    const r = computePlan(
      {
        availableAmount: Number(plan.availableAmount) || null,
        nextIncomeDate: plan.nextIncomeDate || null,
        reserveAmount: Number(plan.reserveAmount) || 0,
        payments: plan.payments,
      },
      today,
    );
    return r.freeAmount;
  }, [plan, daysAhead, today]);

  if (daysAhead <= 0) return null;

  return (
    <div className="card p-5 animate-fade-in">
      <div className="mb-4 flex items-center gap-2">
        <TrendingDown className="h-4 w-4 text-brand-500" />
        <h2 className="text-sm font-semibold">{t('forecastTitle')}</h2>
      </div>

      {forecast.status === 'insufficient' ? (
        <p className="text-sm text-gray-500 dark:text-gray-400">{t('forecastNoData')}</p>
      ) : (
        <>
          <div className="rounded-xl bg-brand-50 p-4 dark:bg-brand-500/10">
            <p className="text-xs font-medium text-brand-600 dark:text-brand-400">
              {t('forecastUntilIncome', { days: String(daysAhead) })}
            </p>
            <p className="mt-1 text-2xl font-bold text-brand-700 dark:text-brand-300">
              {formatCurrency(forecast.projectedTotal, currency)}
            </p>
            {planFree !== null && (
              <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">
                {t('forecastPlannedFree', { amount: formatCurrency(planFree, currency) })}
              </p>
            )}
          </div>

          <div className="mt-3 space-y-1">
            {forecast.categories.map((c) => {
              const cfg = CATEGORY_MAP[c.category as keyof typeof CATEGORY_MAP];
              return (
                <div key={c.category} className="flex items-center justify-between text-sm">
                  <span className="flex items-center gap-1.5 text-gray-600 dark:text-gray-300">
                    {cfg?.icon && <cfg.icon className="h-3.5 w-3.5" style={{ color: cfg.color }} />}
                    {cfg ? t(cfg.labelKey) : c.category}
                  </span>
                  <span className="font-medium">{formatCurrency(c.projected, currency)}</span>
                </div>
              );
            })}
          </div>

          <p className="mt-3 text-xs text-gray-500 dark:text-gray-400">
            {t('forecastMethod', {
              weeks: String(forecast.weeksUsed),
              count: String(forecast.transactionsUsed),
              days: String(daysAhead),
            })}
          </p>

          {forecast.confidence !== 'high' && (
            <p className="mt-2 flex items-start gap-1.5 text-xs text-amber-600 dark:text-amber-400">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              {t('forecastLowConfidence')}
            </p>
          )}

          {forecast.excludedInvalid > 0 && (
            <p className="mt-2 flex items-start gap-1.5 text-xs text-amber-600 dark:text-amber-400">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              {t('forecastExcludedInvalid', { count: String(forecast.excludedInvalid) })}
            </p>
          )}

          <p className="mt-2 flex items-start gap-1.5 text-xs text-gray-400 dark:text-gray-500">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            {t('forecastDisclaimer')}
          </p>
        </>
      )}
    </div>
  );
}
