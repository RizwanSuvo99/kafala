'use client';
import { useEffect, useRef, useState } from 'react';
import { useStore } from './StoreProvider';
import { Avatar, Button, Field, Modal, inputClass } from './ui';
import { COMPANY } from '@/data/company';
import { NATIONS, KAFALA, EMPLOYMENT, GENDERS, METHODS, EXPENSE_TYPES } from '@/data/options';
import { paymentsOf, plan, planOf, MONTHLY } from '@/lib/finance';
import { validateWorker, validatePayment, validateExpense } from '@/lib/validate';
import { todayISO } from '@/lib/dates';

export function useForm(initial) {
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState({});
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const mounted = useRef(true);
  const focusTimer = useRef(null);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; clearTimeout(focusTimer.current); }; }, []);
  const { t, notify } = useStore();
  const bind = (name) => ({ id: `f-${name}`, name, value: values[name] ?? '', 'aria-invalid': !!errors[name], className: inputClass,
    onChange: (e) => setValues((v) => ({ ...v, [name]: e.target.value })) });
  // Messages that include an amount are shown as written; the rest are translated.
  const error = (name) => errors[name] && t(errors[name]);
  const focusFirst = (names) => document.getElementById(`f-${names[0]}`)?.focus();
  // Maps an ApiError onto the fields this form has; anything else (or a network failure) becomes a toast.
  const setServerErrors = (err) => {
    const all = Object.keys(err?.fields || {});
    const known = Object.entries(err?.fields || {}).filter(([k]) => k in values);
    const mapped = err?.status !== 0 && known.length > 0;
    if (mapped) {
      setErrors(Object.fromEntries(known));
      clearTimeout(focusTimer.current);
      focusTimer.current = setTimeout(() => focusFirst(known.map(([k]) => k)), 0);
    }
    if (!mapped || known.length < all.length) notify(t(err?.message || 'Something went wrong. Please try again.'));
  };
  const submit = (validate, done) => async (e) => {
    e.preventDefault();
    if (busy.current) return;
    const found = validate(values);
    setErrors(found);
    if (Object.keys(found).length) return focusFirst(Object.keys(found));
    busy.current = true;
    setPending(true);
    try { await done(values); }
    catch (err) { setServerErrors(err); }
    finally { busy.current = false; if (mounted.current) setPending(false); }
  };
  return { values, setValues, bind, error, submit, pending, setServerErrors };
}

export const Footer = ({ onClose, pending = false }) => {
  const { t } = useStore();
  return <div className="mt-5 flex justify-end gap-2 sm:col-span-2"><Button onClick={onClose}>{t('Cancel')}</Button><Button type="submit" variant="primary" disabled={pending}>{t(pending ? 'Saving…' : 'Save')}</Button></div>;
};

const blank = () => ({ name: '', nationality: 'BD', age: '', gender: 'Male', passport: '', iqama: '', iqamaExpiry: '', mobile: '+966', location: '', homeAddress: '',
  employer: COMPANY.name, previousEmployer: '', homeEmployer: '', jobTitle: '', employmentStatus: 'Pending', kafalaStatus: 'Pending', transferDate: '',
  contractStart: '', contractExpiry: '', amount: '0', photo: '', record: 'entered' });

function shrink(file, done) {
  const img = new Image();
  img.onload = () => {
    const size = 240, c = Object.assign(document.createElement('canvas'), { width: size, height: size });
    const s = Math.min(img.width, img.height);
    c.getContext('2d').drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, size, size);
    URL.revokeObjectURL(img.src);
    done(c.toDataURL('image/jpeg', 0.82));
  };
  img.src = URL.createObjectURL(file);
}

export function WorkerForm({ worker, onClose }) {
  const { t, db, saveWorker } = useStore();
  const f = useForm(worker ? { ...worker } : blank());
  const paid = worker ? plan(0, paymentsOf(db, worker.id)).paid : 0;
  const others = db.workers.filter((w) => w.id !== worker?.id);
  const input = (name, label, type = 'text', wide) => (
    <Field label={label} error={f.error(name)} wide={wide}><input type={type} {...f.bind(name)} /></Field>);
  const select = (name, label, options, text = (o) => t(o)) => (
    <Field label={label} error={f.error(name)}><select {...f.bind(name)}>{options.map((o) => <option key={o} value={o}>{text(o)}</option>)}</select></Field>);
  const heading = (s) => <h3 className="border-b border-stone-200 pb-1 pt-2 text-sm font-semibold uppercase tracking-wide text-gold-800 sm:col-span-2">{t(s)}</h3>;

  return (
    <Modal wide title={t(worker ? 'Edit worker' : 'Add new worker')} onClose={onClose}>
      <form noValidate onSubmit={f.submit((v) => validateWorker(v, { paid, others }), (v) => { saveWorker(v); onClose(); })} className="grid gap-3 sm:grid-cols-2">
        {heading('Personal information')}
        <div className="flex items-center gap-3 sm:col-span-2">
          <Avatar worker={f.values} />
          <label className="cursor-pointer text-sm font-medium text-brand-700 underline">{t('Upload photo')}
            <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => e.target.files[0] && shrink(e.target.files[0], (photo) => f.setValues((v) => ({ ...v, photo })))} /></label>
          {f.values.photo && <button type="button" className="text-sm text-red-700 underline" onClick={() => f.setValues((v) => ({ ...v, photo: '' }))}>{t('Remove photo')}</button>}
        </div>
        {input('name', 'Worker name')}
        {select('nationality', 'Nationality', Object.keys(NATIONS), (o) => t(NATIONS[o].label))}
        {input('age', 'Age', 'number')}{select('gender', 'Gender', GENDERS)}
        {input('passport', 'Passport number')}{input('iqama', 'Iqama number')}
        {input('iqamaExpiry', 'Iqama expiry date', 'date')}{input('mobile', 'Mobile number', 'tel')}
        {input('location', 'Current location in Saudi Arabia')}{input('homeAddress', 'Home country address')}
        {heading('Employment information')}
        {input('employer', 'Current employer in Saudi Arabia', 'text', true)}
        {input('previousEmployer', 'Previous employer in Saudi Arabia')}{input('homeEmployer', 'Home country employer')}
        {input('jobTitle', 'Job title')}{select('employmentStatus', 'Employment status', EMPLOYMENT)}
        {select('kafalaStatus', 'Current Kafala status', KAFALA)}{input('transferDate', 'Kafala transfer date', 'date')}
        {input('contractStart', 'Contract start date', 'date')}{input('contractExpiry', 'Contract expiry date', 'date')}
        {heading('Financial Management')}
        {input('amount', 'Future Kafala amount', 'number')}
        {select('record', 'Record status', ['sample', 'entered', 'verified'], (o) => t({ sample: 'Sample data', entered: 'Unverified', verified: 'Verified by admin' }[o]))}
        <Footer onClose={onClose} />
      </form>
    </Modal>
  );
}

export function AmountForm({ worker, onClose }) {
  const { t, db, saveWorker, money } = useStore();
  const f = useForm({ ...worker, amount: String(worker.amount) });
  const payments = paymentsOf(db, worker.id);
  const preview = plan(Number(f.values.amount) || 0, payments);
  const check = (v) => { const e = validateWorker(v, { paid: preview.paid }).amount; return e ? { amount: e } : {}; };
  return (
    <Modal title={`${t('Update amount')}: ${worker.name}`} onClose={onClose}>
      <form noValidate onSubmit={f.submit(check, (v) => { saveWorker(v); onClose(); })}>
        <Field label="Future Kafala amount" error={f.error('amount')}><input type="number" min="0" step="0.01" {...f.bind('amount')} /></Field>
        <dl className="mt-4 grid grid-cols-3 gap-2 rounded-lg bg-brand-50 p-3 text-center text-sm">
          {[['Monthly amount', money(MONTHLY)], ['Months', preview.months], ['Remaining', money(preview.remaining)]].map(([k, v]) => (
            <div key={k}><dt className="text-xs text-stone-600">{t(k)}</dt><dd className="font-semibold tabular-nums">{v}</dd></div>))}
        </dl>
        {preview.months > 0 && preview.final < MONTHLY && <p className="mt-2 text-sm text-gold-800">{t('Final installment {v}', { v: money(preview.final) })}</p>}
        <Footer onClose={onClose} />
      </form>
    </Modal>
  );
}

export function PaymentForm({ worker, onClose }) {
  const { t, db, addPayment, money } = useStore();
  const p = planOf(db, worker);
  const nextDue = p.schedule.find((s) => s.status !== 'Paid');
  const f = useForm({ workerId: worker.id, amount: String(nextDue ? Math.round((nextDue.amount - nextDue.covered) * 100) / 100 : 0), date: todayISO(), method: METHODS[0], reference: '', note: '' });
  return (
    <Modal title={`${t('Record payment')}: ${worker.name}`} onClose={onClose}>
      <form noValidate onSubmit={f.submit((v) => validatePayment(v, p.remaining), (v) => { addPayment(v); onClose(); })} className="grid gap-3">
        <p className="text-sm text-stone-600">{t('Remaining balance')}: <b className="tabular-nums">{money(p.remaining)}</b> · {t('Company-paid')}</p>
        <Field label="Amount" error={f.error('amount')}><input type="number" min="0" step="0.01" {...f.bind('amount')} /></Field>
        <Field label="Payment date" error={f.error('date')}><input type="date" max={todayISO()} {...f.bind('date')} /></Field>
        <Field label="Method"><select {...f.bind('method')}>{METHODS.map((m) => <option key={m} value={m}>{t(m)}</option>)}</select></Field>
        <Field label="Reference"><input {...f.bind('reference')} /></Field>
        <Field label="Note"><input {...f.bind('note')} /></Field>
        <Footer onClose={onClose} />
      </form>
    </Modal>
  );
}

export function ExpenseForm({ onClose }) {
  const { t, db, addExpense } = useStore();
  const f = useForm({ workerId: '', category: EXPENSE_TYPES[0], amount: '', date: todayISO(), status: 'Paid', note: '' });
  return (
    <Modal title={t('Add expense')} onClose={onClose}>
      <form noValidate onSubmit={f.submit(validateExpense, (v) => { addExpense(v); onClose(); })} className="grid gap-3">
        <Field label="Worker" error={f.error('workerId') && t('Choose a worker')}><select {...f.bind('workerId')}><option value="">{t('Choose a worker')}</option>{db.workers.map((w) => <option key={w.id} value={w.id}>{w.name} ({w.id})</option>)}</select></Field>
        <Field label="Category"><select {...f.bind('category')}>{EXPENSE_TYPES.map((m) => <option key={m} value={m}>{t(m)}</option>)}</select></Field>
        <Field label="Amount" error={f.error('amount')}><input type="number" min="0" step="0.01" {...f.bind('amount')} /></Field>
        <Field label="Date" error={f.error('date')}><input type="date" {...f.bind('date')} /></Field>
        <Field label="Status"><select {...f.bind('status')}><option value="Paid">{t('Paid')}</option><option value="Planned">{t('Planned')}</option></select></Field>
        <Field label="Note"><input {...f.bind('note')} /></Field>
        <Footer onClose={onClose} />
      </form>
    </Modal>
  );
}
