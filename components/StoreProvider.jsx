'use client';
import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { seed } from '@/data/seed';
import ar from '@/lib/ar';

const KEY = 'kafala-workforce-v1';
const Ctx = createContext(null);
export const useStore = () => useContext(Ctx);

export const isBackup = (d) => d && d.version === 1 && ['workers', 'payments', 'expenses'].every((k) => Array.isArray(d[k]))
  && d.workers.every((w) => w.id && w.name && ['BD', 'PK', 'IN'].includes(w.nationality));

const nextId = (list, prefix) => `${prefix}${String(Math.max(0, ...list.map((x) => Number(String(x.id).replace(/\D/g, '')) || 0)) + 1).padStart(2, '0')}`;

export default function StoreProvider({ children }) {
  const [db, setDb] = useState(null);
  const [lang, setLang] = useState('en');
  const [toast, setToast] = useState('');
  const timer = useRef();

  useEffect(() => {
    let stored = null;
    try {
      stored = JSON.parse(localStorage.getItem(KEY));
      setLang(localStorage.getItem(`${KEY}-lang`) === 'ar' ? 'ar' : 'en');
    } catch {}
    setDb(isBackup(stored) ? stored : seed());
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  }, [lang]);

  const api = useMemo(() => {
    const t = (s, vars = {}) => Object.entries(vars).reduce((out, [k, v]) => out.replace(`{${k}}`, v), (lang === 'ar' && ar[s]) || s);
    const notify = (msg) => { clearTimeout(timer.current); setToast(msg); timer.current = setTimeout(() => setToast(''), 3000); };
    // Writes happen on user actions only, so a failed read can never overwrite stored records with samples.
    const commit = (change, msg = 'Saved') => setDb((prev) => {
      const next = change(prev);
      try { localStorage.setItem(KEY, JSON.stringify(next)); notify(t(msg)); }
      catch { notify(t('Could not save in this browser. Storage may be full or blocked.')); }
      return next;
    });
    return {
      t, lang,
      setLang: (l) => { setLang(l); try { localStorage.setItem(`${KEY}-lang`, l); } catch {} },
      money: (v) => { const n = Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 }); return lang === 'ar' ? `${n} ر.س` : `SAR ${n}`; },
      saveWorker: (w) => commit((d) => {
        const clean = { ...w, age: Number(w.age), amount: Number(w.amount), mobile: w.mobile.replace(/\s/g, ''), passport: w.passport.toUpperCase() };
        return w.id ? { ...d, workers: d.workers.map((x) => (x.id === w.id ? clean : x)) }
          : { ...d, workers: [...d.workers, { ...clean, id: nextId(d.workers, 'W') }] };
      }),
      deleteWorker: (id) => commit((d) => ({ ...d, workers: d.workers.filter((w) => w.id !== id),
        payments: d.payments.filter((p) => p.workerId !== id), expenses: d.expenses.filter((x) => x.workerId !== id) }), 'Deleted'),
      addPayment: (p) => commit((d) => ({ ...d, payments: [...d.payments, { ...p, amount: Number(p.amount), id: `P-${Date.now().toString(36)}` }] })),
      deletePayment: (id) => commit((d) => ({ ...d, payments: d.payments.filter((p) => p.id !== id) }), 'Deleted'),
      addExpense: (x) => commit((d) => ({ ...d, expenses: [...d.expenses, { ...x, amount: Number(x.amount), id: `X-${Date.now().toString(36)}` }] })),
      deleteExpense: (id) => commit((d) => ({ ...d, expenses: d.expenses.filter((x) => x.id !== id) }), 'Deleted'),
      replaceAll: (data) => commit(() => data),
      reset: () => commit(() => seed()),
      notify,
    };
  }, [lang]);

  return (
    <Ctx.Provider value={{ ...api, db }}>
      {children}
      <div role="status" className="fixed bottom-4 end-4 z-50">
        {toast && <div className="rounded-md bg-brand-900 px-4 py-2 text-sm text-white shadow-lg">{toast}</div>}
      </div>
    </Ctx.Provider>
  );
}
