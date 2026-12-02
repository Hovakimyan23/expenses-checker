import { useState } from 'react';
import { X, Receipt, Loader2, Sparkles, Check, AlertCircle, Info } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useSettings } from '@/context/SettingsContext';
import { useAuth } from '@/context/AuthContext';
import { CATEGORIES } from '@/constants';
import { todayISO } from '@/lib/format';
import type { ParsedBill } from '@/types';

interface AddBillModalProps {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}

export function AddBillModal({ open, onClose, onSaved }: AddBillModalProps) {
  const { t, currency } = useSettings();
  const auth = useAuth();

  const [billText, setBillText] = useState('');
  const [parsing, setParsing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [parseNotice, setParseNotice] = useState('');
  const [parseError, setParseError] = useState('');
  const [formError, setFormError] = useState('');

  const [provider, setProvider] = useState('');
  const [amount, setAmount] = useState('');
  const [billCurrency, setBillCurrency] = useState<string>(currency);
  const [dueDate, setDueDate] = useState('');
  const [category, setCategory] = useState('other');
  const [note, setNote] = useState('');

  if (!open) return null;

  function reset() {
    setBillText('');
    setParsing(false);
    setSaving(false);
    setParseNotice('');
    setParseError('');
    setFormError('');
    setProvider('');
    setAmount('');
    setBillCurrency(currency);
    setDueDate('');
    setCategory('other');
    setNote('');
  }

  function handleClose() {
    reset();
    onClose();
  }

  async function handleParse() {
    if (!billText.trim()) return;
    setParsing(true);
    setParseNotice('');
    setParseError('');
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      if (!token) {
        setParseNotice(t('parseNotConfigured'));
        setParsing(false);
        return;
      }

      const url = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/parse-bill`;
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ text: billText }),
      });

      if (response.status === 503) {
        setParseNotice(t('parseNotConfigured'));
        setParsing(false);
        return;
      }

      if (!response.ok) {
        setParseError(t('parseFailed'));
        setParsing(false);
        return;
      }

      const parsed = (await response.json()) as ParsedBill;
      if (parsed.provider) setProvider(parsed.provider);
      if (parsed.amount !== null) setAmount(String(parsed.amount));
      if (parsed.currency) setBillCurrency(parsed.currency);
      if (parsed.due_date) setDueDate(parsed.due_date);
      if (parsed.category && CATEGORIES.some((c) => c.id === parsed.category)) {
        setCategory(parsed.category);
      }
    } catch {
      setParseError(t('parseFailed'));
    }
    setParsing(false);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!auth.orgId) return;
    const parsedAmount = parseFloat(amount);
    if (!provider.trim()) {
      setFormError(t('enterTitle'));
      return;
    }
    if (!parsedAmount || parsedAmount <= 0) {
      setFormError(t('amountGreaterThanZero'));
      return;
    }
    if (!dueDate) {
      setFormError(t('dueDateRequired'));
      return;
    }

    setSaving(true);
    setFormError('');

    const { error } = await supabase.from('bills').insert({
      org_id: auth.orgId,
      provider: provider.trim(),
      amount: Math.round(parsedAmount * 100) / 100,
      currency: billCurrency.trim() || currency,
      due_date: dueDate,
      category: category || null,
      note: note.trim() || null,
      status: 'unpaid',
    });

    setSaving(false);
    if (error) {
      setFormError(error.message);
      return;
    }
    onSaved();
    handleClose();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-gray-900/50 p-0 backdrop-blur-sm sm:items-center sm:p-4">
      <div className="flex max-h-[90vh] w-full max-w-lg flex-col animate-slide-up rounded-t-3xl bg-white shadow-2xl dark:bg-gray-900 sm:rounded-2xl">
        <div className="flex items-center justify-between border-b border-gray-100 p-5 dark:border-gray-800">
          <div className="flex items-center gap-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-100 dark:bg-brand-500/15">
              <Receipt className="h-5 w-5 text-brand-600 dark:text-brand-400" />
            </div>
            <h2 className="text-lg font-bold">{t('billForm')}</h2>
          </div>
          <button onClick={handleClose} className="btn-ghost h-8 w-8 rounded-lg p-0" aria-label={t('cancel')}>
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSave} className="flex-1 space-y-4 overflow-y-auto p-5">
          <div>
            <label className="mb-1.5 block text-sm font-medium">{t('billText')}</label>
            <textarea
              className="input min-h-[100px] resize-y"
              value={billText}
              onChange={(e) => setBillText(e.target.value)}
              placeholder={t('billTextPlaceholder')}
            />
            <div className="mt-2 flex items-center gap-2">
              <button
                type="button"
                onClick={handleParse}
                disabled={parsing || !billText.trim()}
                className="btn-secondary"
              >
                {parsing ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Sparkles className="h-4 w-4 text-brand-500" />
                )}
                {parsing ? t('parsing') : t('parse')}
              </button>
            </div>
            {parseNotice && (
              <p className="mt-2 flex items-start gap-1.5 text-sm text-gray-500 dark:text-gray-400">
                <Info className="mt-0.5 h-4 w-4 shrink-0" />
                {parseNotice}
              </p>
            )}
            {parseError && (
              <p className="mt-2 flex items-center gap-1.5 text-sm text-amber-600 dark:text-amber-400">
                <AlertCircle className="h-4 w-4 shrink-0" />
                {parseError}
              </p>
            )}
          </div>

          <p className="flex items-start gap-1.5 rounded-lg bg-gray-50 p-2.5 text-xs text-gray-500 dark:bg-gray-800/50 dark:text-gray-400">
            <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand-500" />
            {t('checkParsedFields')}
          </p>

          <div>
            <label className="mb-1.5 block text-sm font-medium">{t('provider')}</label>
            <input
              className="input"
              value={provider}
              onChange={(e) => setProvider(e.target.value)}
              placeholder="..."
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1.5 block text-sm font-medium">{t('amount')}</label>
              <input
                className="input"
                type="number"
                step="0.01"
                min="0"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0.00"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium">{t('currency')}</label>
              <input
                className="input"
                value={billCurrency}
                onChange={(e) => setBillCurrency(e.target.value.toUpperCase())}
                maxLength={8}
                placeholder={currency}
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-sm font-medium">{t('dueDate')}</label>
            <input
              className="input"
              type="date"
              value={dueDate}
              min={todayISO()}
              onChange={(e) => setDueDate(e.target.value)}
            />
          </div>

          <div>
            <label className="mb-1.5 block text-sm font-medium">{t('category')}</label>
            <select className="input" value={category} onChange={(e) => setCategory(e.target.value)}>
              {CATEGORIES.map((c) => (
                <option key={c.id} value={c.id}>{t(c.labelKey)}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1.5 block text-sm font-medium">{t('billNote')}</label>
            <input
              className="input"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="..."
            />
          </div>

          {formError && (
            <p className="text-sm font-medium text-rose-600 dark:text-rose-400">{formError}</p>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <button type="button" onClick={handleClose} className="btn-secondary">
              {t('cancel')}
            </button>
            <button type="submit" className="btn-primary" disabled={saving}>
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              {t('saveBill')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
