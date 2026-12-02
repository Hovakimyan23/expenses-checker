import { useMemo, useState } from 'react';
import {
  CalendarClock, Plus, Pencil, Trash2, Check, Info, AlertTriangle, TrendingUp,
} from 'lucide-react';
import { formatCurrency } from '@/lib/format';
import { useSettings } from '@/context/SettingsContext';
import { useLocalStorage } from '@/hooks/useLocalStorage';
import {
  computePlan, validatePayment,
  type IncomePlan, type PlannedPayment, type PlanResult,
} from '@/lib/finance';
import { todayISO, generateId } from '@/lib/format';

interface IncomePlanCardProps {
  dark?: boolean;
}

const PLAN_KEY = 'finch.incomePlan';

function defaultPlan(): IncomePlan {
  return {
    availableAmount: '',
    nextIncomeDate: '',
    nextIncomeAmount: '',
    reserveAmount: '',
    payments: [],
  };
}

export function IncomePlanCard() {
  const { t, currency } = useSettings();
  const [plan, setPlan] = useLocalStorage<IncomePlan>(PLAN_KEY, defaultPlan());
  const [editingPayment, setEditingPayment] = useState<PlannedPayment | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [pName, setPName] = useState('');
  const [pAmount, setPAmount] = useState('');
  const [pDate, setPDate] = useState('');
  const [pError, setPError] = useState('');

  const today = todayISO();

  const available = plan.availableAmount.trim() === '' ? null : Number(plan.availableAmount);
  const reserve = plan.reserveAmount.trim() === '' ? 0 : Number(plan.reserveAmount);

  const result: PlanResult = useMemo(() => {
    return computePlan(
      {
        availableAmount: available !== null && isFinite(available) && available >= 0 ? available : null,
        nextIncomeDate: plan.nextIncomeDate || null,
        reserveAmount: isFinite(reserve) && reserve >= 0 ? reserve : 0,
        payments: plan.payments,
      },
      today,
    );
  }, [available, reserve, plan.nextIncomeDate, plan.payments, today]);

  const validAmounts =
    (plan.availableAmount.trim() === '' || (isFinite(available!) && available! >= 0)) &&
    (plan.reserveAmount.trim() === '' || (isFinite(reserve) && reserve >= 0));

  function openAddPayment() {
    setEditingPayment(null);
    setPName('');
    setPAmount('');
    setPDate('');
    setPError('');
    setShowForm(true);
  }

  function openEditPayment(p: PlannedPayment) {
    setEditingPayment(p);
    setPName(p.name);
    setPAmount(String(p.amount));
    setPDate(p.date);
    setPError('');
    setShowForm(true);
  }

  function savePayment() {
    const v = validatePayment({ name: pName, amount: pAmount, date: pDate });
    if (!v.valid) {
      setPError(t(
        v.error === 'invalidName' ? 'enterTitle'
        : v.error === 'invalidAmount' ? 'amountGreaterThanZero'
        : 'dueDateRequired',
      ));
      return;
    }
    const payment: PlannedPayment = {
      id: editingPayment?.id ?? generateId(),
      name: pName.trim(),
      amount: Math.round(Number(pAmount) * 100) / 100,
      date: pDate,
    };
    setPlan((prev) => ({
      ...prev,
      payments: editingPayment
        ? prev.payments.map((x) => (x.id === payment.id ? payment : x))
        : [...prev.payments, payment],
    }));
    setShowForm(false);
  }

  function removePayment(id: string) {
    setPlan((prev) => ({ ...prev, payments: prev.payments.filter((p) => p.id !== id) }));
  }

  const explain = t('incomePlanExplains', {
    free: formatCurrency(result.freeAmount ?? 0, currency),
    days: String(result.daysLeft),
  });

  return (
    <div className="card p-5 animate-fade-in">
      <div className="mb-4 flex items-center gap-2">
        <CalendarClock className="h-4 w-4 text-brand-500" />
        <h2 className="text-sm font-semibold">{t('incomePlanTitle')}</h2>
      </div>

      {/* Inputs */}
      <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="ip-available" className="mb-1.5 block text-xs font-medium text-gray-500 dark:text-gray-400">
            {t('incomePlanAvailable')}
          </label>
          <input
            id="ip-available"
            className="input"
            type="number"
            step="0.01"
            min="0"
            value={plan.availableAmount}
            onChange={(e) => setPlan((prev) => ({ ...prev, availableAmount: e.target.value }))}
            placeholder="0.00"
          />
        </div>
        <div>
          <label htmlFor="ip-date" className="mb-1.5 block text-xs font-medium text-gray-500 dark:text-gray-400">
            {t('incomePlanDate')}
          </label>
          <input
            id="ip-date"
            className="input"
            type="date"
            value={plan.nextIncomeDate}
            min={today}
            onChange={(e) => setPlan((prev) => ({ ...prev, nextIncomeDate: e.target.value }))}
          />
        </div>
        <div>
          <label htmlFor="ip-income" className="mb-1.5 block text-xs font-medium text-gray-500 dark:text-gray-400">
            {t('incomePlanIncomeAmount')}
          </label>
          <input
            id="ip-income"
            className="input"
            type="number"
            step="0.01"
            min="0"
            value={plan.nextIncomeAmount}
            onChange={(e) => setPlan((prev) => ({ ...prev, nextIncomeAmount: e.target.value }))}
            placeholder="0.00"
          />
        </div>
        <div>
          <label htmlFor="ip-reserve" className="mb-1.5 block text-xs font-medium text-gray-500 dark:text-gray-400">
            {t('incomePlanReserve')}
          </label>
          <input
            id="ip-reserve"
            className="input"
            type="number"
            step="0.01"
            min="0"
            value={plan.reserveAmount}
            onChange={(e) => setPlan((prev) => ({ ...prev, reserveAmount: e.target.value }))}
            placeholder="0.00"
          />
        </div>
      </div>

      {!validAmounts && (
        <p className="mb-3 flex items-center gap-1.5 text-sm text-amber-600 dark:text-amber-400">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          {t('incomePlanInvalidNumbers')}
        </p>
      )}

      {/* Payments list */}
      <div className="mb-3">
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-xs font-semibold text-gray-500 dark:text-gray-400">{t('incomePlanPayments')}</h3>
          <button onClick={openAddPayment} className="btn-ghost h-8 gap-1 rounded-lg px-2 text-xs">
            <Plus className="h-3.5 w-3.5" />
            {t('incomePlanAddPayment')}
          </button>
        </div>

        {plan.payments.length === 0 ? (
          <p className="py-2 text-xs text-gray-400 dark:text-gray-500">{t('incomePlanNoPayments')}</p>
        ) : (
          <div className="divide-y divide-gray-100 dark:divide-gray-800">
            {plan.payments.map((p) => {
              const inWindow = p.date >= today && p.date <= plan.nextIncomeDate;
              return (
                <div key={p.id} className={`flex items-center gap-2 py-2 ${inWindow ? '' : 'opacity-50'}`}>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{p.name}</p>
                    <p className="text-xs text-gray-500 dark:text-gray-400">
                      {p.date}
                      {!inWindow && ` · ${t('incomePlanOutsideWindow')}`}
                    </p>
                  </div>
                  <span className="shrink-0 text-sm font-semibold">{formatCurrency(p.amount, currency)}</span>
                  <button
                    onClick={() => openEditPayment(p)}
                    className="btn-ghost h-8 w-8 rounded-lg p-0"
                    aria-label={t('editTransaction')}
                  >
                    <Pencil className="h-4 w-4" />
                  </button>
                  <button
                    onClick={() => removePayment(p.id)}
                    className="btn-ghost h-8 w-8 rounded-lg p-0 text-rose-500"
                    aria-label={t('delete')}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {showForm && (
          <div className="mt-2 rounded-xl border border-gray-200 p-3 dark:border-gray-700">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <div className="sm:col-span-1">
                <label htmlFor="ip-pname" className="mb-1 block text-xs font-medium text-gray-500 dark:text-gray-400">
                  {t('incomePlanPaymentName')}
                </label>
                <input id="ip-pname" className="input" value={pName} onChange={(e) => setPName(e.target.value)} placeholder="..." />
              </div>
              <div>
                <label htmlFor="ip-pamount" className="mb-1 block text-xs font-medium text-gray-500 dark:text-gray-400">
                  {t('amount')}
                </label>
                <input id="ip-pamount" className="input" type="number" step="0.01" min="0" value={pAmount} onChange={(e) => setPAmount(e.target.value)} placeholder="0.00" />
              </div>
              <div>
                <label htmlFor="ip-pdate" className="mb-1 block text-xs font-medium text-gray-500 dark:text-gray-400">
                  {t('date')}
                </label>
                <input id="ip-pdate" className="input" type="date" value={pDate} onChange={(e) => setPDate(e.target.value)} />
              </div>
            </div>
            {pError && <p className="mt-2 text-sm text-amber-600 dark:text-amber-400">{pError}</p>}
            <div className="mt-3 flex justify-end gap-2">
              <button onClick={() => setShowForm(false)} className="btn-secondary">{t('cancel')}</button>
              <button onClick={savePayment} className="btn-primary">
                <Check className="h-4 w-4" />
                {t('save')}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Result */}
      {result.status === 'missingAvailable' && (
        <Notice icon={Info} tone="info" text={t('incomePlanEnterAvailable')} />
      )}
      {result.status === 'missingDate' && (
        <Notice icon={Info} tone="info" text={t('incomePlanEnterDate')} />
      )}
      {result.status === 'pastDate' && (
        <Notice icon={Info} tone="info" text={t('incomePlanPastDate')} />
      )}
      {result.status === 'incomeToday' && (
        <Notice icon={Info} tone="info" text={t('incomePlanToday')} />
      )}

      {(result.status === 'surplus' || result.status === 'zero') && (
        <div className="rounded-xl bg-emerald-50 p-4 dark:bg-emerald-500/10">
          <p className="text-xs font-medium text-emerald-600 dark:text-emerald-400">{t('incomePlanDailyLimit')}</p>
          <p className="mt-1 text-2xl font-bold text-emerald-700 dark:text-emerald-300">
            {formatCurrency(result.dailyLimit ?? 0, currency)}
            <span className="ml-1 text-sm font-medium text-emerald-600 dark:text-emerald-400">
              / {t('incomePlanPerDay')}
            </span>
          </p>
          <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
            {t('incomePlanDaysLeft', { days: String(result.daysLeft) })}
          </p>
          <dl className="mt-3 space-y-1 text-sm">
            <Row label={t('incomePlanAvailable')} value={formatCurrency(available ?? 0, currency)} />
            <Row label={t('incomePlanDueTotal')} value={`− ${formatCurrency(result.dueTotal, currency)}`} />
            <Row label={t('incomePlanReserve')} value={`− ${formatCurrency(reserve, currency)}`} />
            <Row label={t('incomePlanFree')} value={formatCurrency(result.freeAmount ?? 0, currency)} strong />
          </dl>
          <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">{explain}</p>
        </div>
      )}

      {result.status === 'deficit' && (
        <div className="rounded-xl bg-amber-50 p-4 dark:bg-amber-500/10">
          <p className="flex items-center gap-1.5 text-xs font-medium text-amber-600 dark:text-amber-400">
            <AlertTriangle className="h-3.5 w-3.5" />
            {t('incomePlanShortfallTitle')}
          </p>
          <p className="mt-1 text-sm text-amber-800 dark:text-amber-300">
            {t('incomePlanShortfallText', { amount: formatCurrency(result.shortfall ?? 0, currency) })}
          </p>
          <dl className="mt-3 space-y-1 text-sm">
            <Row label={t('incomePlanAvailable')} value={formatCurrency(available ?? 0, currency)} />
            <Row label={t('incomePlanDueTotal')} value={`− ${formatCurrency(result.dueTotal, currency)}`} />
            <Row label={t('incomePlanReserve')} value={`− ${formatCurrency(reserve, currency)}`} />
            <Row label={t('incomePlanFree')} value={formatCurrency(result.freeAmount ?? 0, currency)} strong />
          </dl>
        </div>
      )}
    </div>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-center justify-between">
      <dt className={strong ? 'font-semibold' : 'text-gray-500 dark:text-gray-400'}>{label}</dt>
      <dd className={strong ? 'font-bold' : 'font-medium'}>{value}</dd>
    </div>
  );
}

function Notice({ icon: Icon, tone, text }: { icon: typeof Info; tone: 'info' | 'warn'; text: string }) {
  return (
    <p className={`flex items-start gap-1.5 text-sm ${
      tone === 'info' ? 'text-gray-500 dark:text-gray-400' : 'text-amber-600 dark:text-amber-400'
    }`}>
      <Icon className="mt-0.5 h-4 w-4 shrink-0" />
      {text}
    </p>
  );
}
