import { useMemo, useState } from 'react';
import {
  Sparkles, AlertTriangle, Loader2, RefreshCw, ShieldCheck, ShieldOff,
} from 'lucide-react';
import { useSettings } from '@/context/SettingsContext';
import { useLocalStorage } from '@/hooks/useLocalStorage';
import { computePlan, forecastSpending, type IncomePlan, type PlanResult } from '@/lib/finance';
import { todayISO } from '@/lib/format';
import { supabase } from '@/lib/supabase';
import type { Transaction } from '@/types';

interface AdviceSectionProps {
  transactions: Transaction[];
}

interface AdviceResult {
  summary: string;
  riskLevel: 'low' | 'medium' | 'high' | 'insufficient_data';
  observations: string[];
  suggestions: string[];
  limitations: string;
}

const RISK_BADGE: Record<AdviceResult['riskLevel'], string> = {
  low: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400',
  medium: 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400',
  high: 'bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-400',
  insufficient_data: 'bg-gray-100 text-gray-600 dark:bg-gray-700/40 dark:text-gray-300',
};

function validateAdvice(data: unknown): AdviceResult | null {
  if (typeof data !== 'object' || data === null) return null;
  const s = data as Record<string, unknown>;
  const summary = typeof s.summary === 'string' && s.summary.trim() ? s.summary.trim() : null;
  const riskOk =
    s.riskLevel === 'low' || s.riskLevel === 'medium' || s.riskLevel === 'high' || s.riskLevel === 'insufficient_data';
  const listOk = (v: unknown) =>
    Array.isArray(v) && v.length <= 3 && v.every((x) => typeof x === 'string' && x.trim().length > 0);
  const limitations = typeof s.limitations === 'string' && s.limitations.trim() ? s.limitations.trim() : null;
  if (!summary || !riskOk || !listOk(s.observations) || !listOk(s.suggestions) || !limitations) return null;
  return {
    summary,
    riskLevel: s.riskLevel as AdviceResult['riskLevel'],
    observations: (s.observations as string[]).map((x) => x.trim()),
    suggestions: (s.suggestions as string[]).map((x) => x.trim()),
    limitations,
  };
}

export function AdviceSection({ transactions }: AdviceSectionProps) {
  const { t, currency, language, aiConsent, setAiConsent } = useSettings();
  const [showConsent, setShowConsent] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<'unavailable' | 'failed' | 'rate_limited' | null>(null);
  const [advice, setAdvice] = useState<AdviceResult | null>(null);

  const today = todayISO();

  const [plan] = useLocalStorage<IncomePlan>('finch.incomePlan', {
    availableAmount: '',
    nextIncomeDate: '',
    nextIncomeAmount: '',
    reserveAmount: '',
    payments: [],
  });

  const planResult: PlanResult = useMemo(() => {
    const available = plan.availableAmount.trim() === '' ? null : Number(plan.availableAmount);
    const reserve = plan.reserveAmount.trim() === '' ? 0 : Number(plan.reserveAmount);
    return computePlan(
      {
        availableAmount: available !== null && isFinite(available) && available >= 0 ? available : null,
        nextIncomeDate: plan.nextIncomeDate || null,
        reserveAmount: isFinite(reserve) && reserve >= 0 ? reserve : 0,
        payments: plan.payments,
      },
      today,
    );
  }, [plan, today]);

  const daysAhead = planResult.daysLeft > 0 ? planResult.daysLeft : 0;
  const forecast = useMemo(
    () => forecastSpending(transactions, daysAhead, today),
    [transactions, daysAhead, today],
  );

  const hasPlanData =
    planResult.status === 'surplus' || planResult.status === 'zero' || planResult.status === 'deficit';
  const hasEnoughData = hasPlanData && forecast.status === 'ok';

  async function fetchAdvice() {
    if (!aiConsent || !hasEnoughData || loading) return;
    setLoading(true);
    setError(null);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      if (!token) {
        setError('unavailable');
        setLoading(false);
        return;
      }

      const url = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/finch-advice`;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 30000);

      const response = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        signal: controller.signal,
        body: JSON.stringify({
          currency,
          daysUntilIncome: planResult.daysLeft,
          availableAmount: planResult.status === 'surplus' || planResult.status === 'zero' || planResult.status === 'deficit'
            ? Number(plan.availableAmount)
            : null,
          duePaymentsTotal: planResult.dueTotal,
          reserveAmount: Number(plan.reserveAmount) || 0,
          dailyLimit: planResult.dailyLimit,
          projectedTotal: forecast.projectedTotal,
          projectedByCategory: forecast.categories.map((c) => ({
            category: c.category,
            projected: c.projected,
          })),
          budgets: [],
          confidence: forecast.confidence,
          transactionsUsed: forecast.transactionsUsed,
          weeksUsed: forecast.weeksUsed,
          language,
        }),
      });
      clearTimeout(timeout);

      if (response.status === 503) {
        setError('unavailable');
        setLoading(false);
        return;
      }
      if (response.status === 429) {
        setError('rate_limited');
        setLoading(false);
        return;
      }
      if (!response.ok) {
        setError('failed');
        setLoading(false);
        return;
      }

      const raw = await response.json();
      const valid = validateAdvice(raw);
      if (!valid) {
        setError('failed');
        setLoading(false);
        return;
      }
      setAdvice(valid);
    } catch {
      setError('failed');
    }
    setLoading(false);
  }

  function revokeConsent() {
    setAiConsent(false);
    setAdvice(null);
    setError(null);
    setShowConsent(false);
  }

  const canRequest = aiConsent && hasEnoughData && !loading;

  return (
    <div className="card p-5 animate-fade-in">
      <div className="mb-4 flex items-center gap-2">
        <Sparkles className="h-4 w-4 text-brand-500" />
        <h2 className="text-sm font-semibold">{t('aiTitle')}</h2>
      </div>

      {!aiConsent ? (
        <>
          <p className="text-sm text-gray-500 dark:text-gray-400">{t('aiConsentTeaser')}</p>
          <button onClick={() => setShowConsent(true)} className="btn-secondary mt-3">
            <Sparkles className="h-4 w-4 text-brand-500" />
            {t('aiEnable')}
          </button>
          {showConsent && (
            <div className="mt-3 rounded-xl border border-gray-200 p-4 dark:border-gray-700">
              <p className="flex items-start gap-1.5 text-sm font-medium">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-brand-500" />
                {t('aiConsentTitle')}
              </p>
              <p className="mt-2 text-xs leading-relaxed text-gray-500 dark:text-gray-400">{t('aiConsentText')}</p>
              <p className="mt-2 text-xs leading-relaxed text-gray-500 dark:text-gray-400">{t('aiConsentOptional')}</p>
              <div className="mt-3 flex justify-end gap-2">
                <button onClick={() => setShowConsent(false)} className="btn-secondary">{t('cancel')}</button>
                <button
                  onClick={() => { setAiConsent(true); setShowConsent(false); }}
                  className="btn-primary"
                >
                  {t('aiConsentAccept')}
                </button>
              </div>
            </div>
          )}
        </>
      ) : (
        <>
          <div className="mb-3 flex items-center justify-between">
            <p className="flex items-center gap-1.5 text-xs text-gray-500 dark:text-gray-400">
              <ShieldCheck className="h-3.5 w-3.5 text-brand-500" />
              {t('aiConsentOn')}
            </p>
            <button onClick={revokeConsent} className="btn-ghost h-7 gap-1 rounded-lg px-2 text-xs">
              <ShieldOff className="h-3.5 w-3.5" />
              {t('aiDisable')}
            </button>
          </div>

          {!hasEnoughData ? (
            <p className="text-sm text-gray-500 dark:text-gray-400">{t('aiNeedData')}</p>
          ) : (
            <>
              {advice && (
                <div className="mb-3 space-y-2">
                  <span className={`badge inline-block px-2 py-0.5 text-[10px] font-semibold uppercase ${RISK_BADGE[advice.riskLevel]}`}>
                    {t(`aiRisk_${advice.riskLevel}` as 'aiRisk_low')}
                  </span>
                  <p className="text-sm text-gray-700 dark:text-gray-200">{advice.summary}</p>
                  {advice.observations.length > 0 && (
                    <ul className="list-disc space-y-1 pl-4 text-sm text-gray-600 dark:text-gray-300">
                      {advice.observations.map((o, i) => <li key={i}>{o}</li>)}
                    </ul>
                  )}
                  {advice.suggestions.length > 0 && (
                    <div>
                      <p className="mb-1 text-xs font-semibold text-gray-500 dark:text-gray-400">{t('aiSuggestions')}</p>
                      <ul className="list-disc space-y-1 pl-4 text-sm text-gray-600 dark:text-gray-300">
                        {advice.suggestions.map((sg, i) => <li key={i}>{sg}</li>)}
                      </ul>
                    </div>
                  )}
                  <p className="text-xs text-gray-400 dark:text-gray-500">{advice.limitations}</p>
                  <p className="text-xs text-gray-400 dark:text-gray-500">{t('aiDisclaimer')}</p>
                </div>
              )}

              {error === 'unavailable' && (
                <p className="mb-3 flex items-start gap-1.5 text-sm text-amber-600 dark:text-amber-400">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  {t('aiUnavailable')}
                </p>
              )}
              {error === 'rate_limited' && (
                <p className="mb-3 flex items-start gap-1.5 text-sm text-amber-600 dark:text-amber-400">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  {t('aiRateLimited')}
                </p>
              )}
              {error === 'failed' && (
                <p className="mb-3 flex items-start gap-1.5 text-sm text-amber-600 dark:text-amber-400">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  {t('aiFailed')}
                </p>
              )}

              <button onClick={fetchAdvice} disabled={!canRequest} className="btn-primary">
                {loading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : advice ? (
                  <RefreshCw className="h-4 w-4" />
                ) : (
                  <Sparkles className="h-4 w-4" />
                )}
                {loading ? t('aiLoading') : advice ? t('aiRefresh') : t('aiGet')}
              </button>
            </>
          )}
        </>
      )}
    </div>
  );
}
