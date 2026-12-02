import { useMemo } from 'react';
import { CalendarClock, Plus, Check, Receipt } from 'lucide-react';
import { formatCurrency, formatDate, todayISO } from '@/lib/format';
import { CURRENCY_MAP } from '@/lib/currencies';
import type { CurrencyCode } from '@/types';
import { useSettings } from '@/context/SettingsContext';
import { CATEGORY_MAP } from '@/constants';
import type { Bill, Budget, Transaction } from '@/types';

interface UpcomingBillsProps {
  bills: Bill[];
  budgets: Budget[];
  transactions: Transaction[];
  onAdd: () => void;
  onMarkPaid: (bill: Bill) => void;
  payingId: string | null;
}

function daysUntil(dateISO: string, today: string): number {
  const a = new Date(dateISO + 'T00:00:00');
  const b = new Date(today + 'T00:00:00');
  return Math.round((a.getTime() - b.getTime()) / 86400000);
}

export function UpcomingBills({ bills, budgets, transactions, onAdd, onMarkPaid, payingId }: UpcomingBillsProps) {
  const { t, currency, language } = useSettings();
  const today = todayISO();

  const upcoming = useMemo(() => {
    return bills
      .filter((b) => b.status === 'unpaid' && daysUntil(b.due_date, today) <= 14)
      .sort((a, b) => a.due_date.localeCompare(b.due_date));
  }, [bills, today]);

  const totalDue = upcoming.reduce((s, b) => s + Number(b.amount), 0);

  // Budget left after upcoming payments: use the same spend/limit logic as BudgetManager
  const currentMonth = today.slice(0, 7);
  const budgetLeft = useMemo(() => {
    const spentByCat: Record<string, number> = {};
    for (const tx of transactions) {
      if (tx.type !== 'expense') continue;
      if (tx.status && tx.status !== 'approved') continue;
      if (tx.date.slice(0, 7) !== currentMonth) continue;
      spentByCat[tx.category] = (spentByCat[tx.category] ?? 0) + tx.amount;
    }
    // upcoming bills count toward spend, grouped by their category (fallback "other")
    for (const b of upcoming) {
      const cat = b.category && CATEGORY_MAP[b.category as keyof typeof CATEGORY_MAP] ? b.category : 'other';
      spentByCat[cat] = (spentByCat[cat] ?? 0) + Number(b.amount);
    }
    let left = 0;
    for (const budget of budgets) {
      const spent = spentByCat[budget.category] ?? 0;
      left += Math.max(budget.limit - spent, 0);
    }
    return left;
  }, [budgets, transactions, upcoming, currentMonth]);

  return (
    <div className="card p-5 animate-fade-in">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <CalendarClock className="h-4 w-4 text-brand-500" />
          <div>
            <h2 className="text-sm font-semibold">{t('upcomingBills')}</h2>
            <p className="text-xs text-gray-500 dark:text-gray-400">{t('upcomingBillsDesc')}</p>
          </div>
        </div>
        <button onClick={onAdd} className="btn-primary h-9 px-3 text-sm">
          <Plus className="h-4 w-4" />
          {t('addBill')}
        </button>
      </div>

      {upcoming.length === 0 ? (
        <div className="flex flex-col items-center gap-2 py-8 text-center">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gray-100 dark:bg-gray-800">
            <Receipt className="h-5 w-5 text-gray-400" />
          </div>
          <p className="text-sm font-medium">{t('noUpcomingBills')}</p>
          <p className="text-xs text-gray-500 dark:text-gray-400">{t('noUpcomingBillsHint')}</p>
        </div>
      ) : (
        <>
          <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-xl bg-brand-50 p-3 dark:bg-brand-500/10">
              <p className="text-xs font-medium text-brand-600 dark:text-brand-400">{t('totalDueIn14Days')}</p>
              <p className="mt-1 text-xl font-bold">{formatCurrency(totalDue, currency)}</p>
            </div>
            <div className="rounded-xl bg-emerald-50 p-3 dark:bg-emerald-500/10">
              <p className="text-xs font-medium text-emerald-600 dark:text-emerald-400">{t('budgetAfterPayments')}</p>
              <p className="mt-1 text-xl font-bold">{formatCurrency(budgetLeft, currency)}</p>
            </div>
          </div>

          <div className="divide-y divide-gray-100 dark:divide-gray-800">
            {upcoming.map((bill) => {
              const days = daysUntil(bill.due_date, today);
              const cat = bill.category ? CATEGORY_MAP[bill.category as keyof typeof CATEGORY_MAP] : undefined;
              const isPaying = payingId === bill.id;
              return (
                <div key={bill.id} className="flex items-center gap-3 py-3">
                  <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${cat ? cat.bgClass : 'bg-gray-100 dark:bg-gray-800'}`}>
                    <Receipt className={`h-4 w-4 ${cat ? cat.textClass : 'text-gray-400'}`} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{bill.provider}</p>
                    <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                      {formatDate(bill.due_date, language)}
                      {' · '}
                      {days === 0
                        ? t('dueToday')
                        : days > 0
                          ? `${t('dueIn')} ${days} ${t('daysShort')}`
                          : t('overdue')}
                    </p>
                  </div>
                  <span className="shrink-0 text-sm font-semibold">
                    {formatCurrency(Number(bill.amount), (bill.currency in CURRENCY_MAP ? bill.currency : 'USD') as CurrencyCode)}
                  </span>
                  <button
                    onClick={() => onMarkPaid(bill)}
                    disabled={isPaying}
                    className="btn-secondary h-8 shrink-0 gap-1.5 px-2.5 text-xs"
                    title={t('markPaid')}
                  >
                    {isPaying ? (
                      <span className="h-4 w-4 animate-spin rounded-full border-2 border-brand-500 border-t-transparent" />
                    ) : (
                      <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                    )}
                    <span className="hidden sm:inline">{t('markPaid')}</span>
                  </button>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
