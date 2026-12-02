import { useMemo, useState } from 'react';
import { TrendingUp, Info, Sparkles, Loader2, ShieldCheck, AlertTriangle } from 'lucide-react';
import { formatCurrency } from '@/lib/format';
import { useSettings } from '@/context/SettingsContext';
import { useLocalStorage } from '@/hooks/useLocalStorage';
import { CATEGORY_MAP } from '@/constants';
import { forecastSpending } from '@/lib/finance';
import type { Budget, Transaction, CurrencyCode } from '@/types';
import { supabase } from '@/lib/supabase';

interface ForecastPanelProps {
  transactions: Transaction[];
  budgets: Budget[];
}

interface AdviceState {
  status: 'idle' | 'loading' | 'ok' | 'error' | 'consent';
  text?: string;
}

interface AdvicePayload {
  summary: string;
  steps: string[];
}

const CONSENT_KEY = 'finch.aiConsent';

export function ForecastPanel({ transactions, budgets }: ForecastPanelProps) {
  const { t, currency } = useSettings();
  const [aiConsent, setAiConsent] = useLocalStorage<boolean>(CONSENT_KEY, false);
  const [advice, setAdvice] = useState<AdviceState>({ status: 'idle' });

  const today = new Date().toISOString().slice(0, 10);

  const forecast = useMemo(
    () => forecastSpending(transactions, 14, today),
    [transactions, today],
  );

  const budgetByCat = useMemo(() => {
    const m = new Map<string, number>();
    for (const b of budgets) m.set(b.category, b.limit);
    return m;
  }, [budgets]);

  async function requestAdvice() {
    setAdvice({ status: 'loading' });
    try {
      const { data: sessionData } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }) as never);
      const token = (sessionData as { session?: { access_token: string } } | null)?.session?.access_token;

      // Minimal aggregate data only: category totals, days left, budget limits
      const payload = {
        currency,
        daysAhead: 14,
        projected: forecast.categories.map((c) => ({
          category: c.category,
          projected: Math.round(c.projected * 100) / 100,
          budget: budgetByCat.get(c.category) ?? null,
        })),
        projectedTotal: Math.round(forecast.projectedTotal * 100) / 100,
        projectedIncome: Math.round(forecast.projectedIncome * 100) / 100,
      };

      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = `Bearer ${token}`;

      const url = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/finch-advice`;
      const response = await fetch(url, { method: 'POST', headers, body: JSON.stringify(payload) });

      if (!response.ok) {
        setAdvice({ status: 'error', text: t('forecastAdviceUnavailable') });
        return;
      }

      const data = (await response.json()) as { summary?: unknown; steps?: unknown };
      // Validate response shape before showing
      if (
        typeof data?.summary !== 'string' ||
        !Array.isArray(data?.steps) ||
        !data.steps.every((s) => typeof s === 'string')
      ) {
        setAdvice({ status: 'error', text: t('forecastAdviceUnavailable') });
        return;
      }
      setAdvice({
        status: 'ok',
        text: data.summary + '\n' + data.steps.map((s, i) => `${i + 1}. ${s}`).join('\n'),
      });
    } catch {
      setAdvice({ status: 'error', text: t('forecastAdviceUnavailable') });
    }
  }

  return (
    <div className="card p-5 animate-fade-in">
      <div className="mb-4 flex items-center gap-2">
        <TrendingUp className="h-4 w-4 text-brand-500" />
        <h2 className="text-sm font-semibold">{t('forecastTitle')}</h2>
      </div>

      {forecast.status === 'insufficient' ? (
        <p className="flex items-start gap-1.5 text-sm text-gray-500 dark:text-gray-400">
          <Info className="mt-0.5 h-4 w-4 shrink-0" />
          {t('forecastNoData')}
        </p>
      ) : (
        <>
          <p className="mb-3 text-xs text-gray-500 dark:text-gray-400">
            {t('forecastMethod', { weeks: String(forecast.weeksUsed), days: '14' })}
          </p>

          <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-xl bg-gray-50 p-3 dark:bg-gray-800/50">
              <p className="text-xs font-medium text-gray-500 dark:text-gray-400">{t('forecastExpense14d')}</p>
              <p className="mt-1 text-lg font-bold">{formatCurrency(forecast.projectedTotal, currency)}</p>
            </div>
            <div className="rounded-xl bg-gray-50 p-3 dark:bg-gray-800/50">
              <p className="text-xs font-medium text-gray-500 dark:text-gray-400">{t('forecastIncome14d')}</p>
              <p className="mt-1 text-lg font-bold">{formatCurrency(forecast.projectedIncome, currency)}</p>
            </div>
          </div>

          <h3 className="mb-2 text-xs font-semibold text-gray-500 dark:text-gray-400">{t('forecastByCategory')}</h3>
          <div className="space-y-2">
            {forecast.categories.map((c) => {
              const cfg = CATEGORY_MAP[c.category as keyof typeof CATEGORY_MAP];
              const budget = budgetByCat.get(c.category);
              const overBudget = budget !== undefined && c.projected > budget;
              return (
                <div key={c.category} className="flex items-center gap-3">
                  <div className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${cfg ? cfg.bgClass : 'bg-gray-100 dark:bg-gray-800'}`}>
                    {overBudget ? (
                      <AlertTriangle className="h-3.5 w-3.5 text-amber-500" />
                    ) : (
                      <span className={`text-xs font-bold ${cfg ? cfg.textClass : 'text-gray-500'}`}>
                        {c.category[0]?.toUpperCase()}
                      </span>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between text-sm">
                      <span className="truncate font-medium">{cfg ? t(cfg.labelKey) : c.category}</span>
                      <span className="font-semibold">{formatCurrency(c.projected, currency)}</span>
                    </div>
                    {budget !== undefined && (
                      <p className={`text-xs ${overBudget ? 'text-amber-600 dark:text-amber-400' : 'text-gray-500 dark:text-gray-400'}`}>
                        {overBudget
                          ? t('forecastOverBudget', { budget: formatCurrency(budget, currency) })
                          : t('forecastBudgetIs', { budget: formatCurrency(budget, currency) })}
                      </p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <p className="mt-3 text-xs text-gray-400 dark:text-gray-500">{t('forecastDisclaimer')}</p>

          {/* AI advice — opt-in only */}
          <div className="mt-4 border-t border-gray-100 pt-4 dark:border-gray-800">
            {!aiConsent ? (
              <div className="rounded-xl bg-gray-50 p-3 dark:bg-gray-800/50">
                <p className="flex items-center gap-1.5 text-sm font-medium">
                  <ShieldCheck className="h-4 w-4 text-brand-500" />
                  {t('forecastAiTitle')}
                </p>
                <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{t('forecastAiConsentText')}</p>
                <div className="mt-2 flex gap-2">
                  <button onClick={() => setAiConsent(true)} className="btn-secondary h-8 px-3 text-xs">
                    {t('forecastAiEnable')}
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="mb-2 flex items-center justify-between">
                  <p className="flex items-center gap-1.5 text-sm font-medium">
                    <Sparkles className="h-4 w-4 text-brand-500" />
                    {t('forecastAiTitle')}
                  </p>
                  <button
                    onClick={() => { setAiConsent(false); setAdvice({ status: 'idle' }); }}
                    className="text-xs text-gray-400 hover:underline"
                  >
                    {t('forecastAiDisable')}
                  </button>
                </div>
                {advice.status === 'idle' && (
                  <button onClick={requestAdvice} className="btn-secondary h-8 px-3 text-xs">
                    <Sparkles className="h-3.5 w-3.5" />
                    {t('forecastAiGet')}
                  </button>
                )}
                {advice.status === 'loading' && (
                  <p className="flex items-center gap-2 text-sm text-gray-500 dark:text-gray-400">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    {t('forecastAiLoading')}
                  </p>
                )}
                {advice.status === 'error' && (
                  <p className="flex items-start gap-1.5 text-sm text-amber-600 dark:text-amber-400">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    {advice.text}
                  </p>
                )}
                {advice.status === 'ok' && (
                  <div className="rounded-xl bg-brand-50 p-3 dark:bg-brand-500/10">
                    {advice.text?.split('\n').map((line, i) => (
                      <p key={i} className="text-sm text-gray-700 dark:text-gray-300">{line}</p>
                    ))}
                    <p className="mt-2 text-xs text-gray-400 dark:text-gray-500">{t('forecastAiDisclaimer')}</p>
                  </div>
                )}
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}
