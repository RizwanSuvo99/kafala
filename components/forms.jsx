'use client';
import { useEffect, useRef, useState } from 'react';
import { useStore } from './StoreProvider';
import { Avatar, Button, Field, Modal, inputClass } from './ui';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import { PERMS } from '@/lib/permissions';
import { NATIONS, KAFALA, EMPLOYMENT, GENDERS, METHODS, EXPENSE_TYPES } from '@/data/options';
import { plan, MONTHLY } from '@/lib/finance';
import { validateWorker, validatePayment, validateExpense } from '@/lib/validate';
import { todayRiyadh } from '@/lib/dates';
import { useApi } from '@/lib/useApi';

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

const FIELDS = ['name', 'nationality', 'age', 'gender', 'passport', 'iqama', 'iqamaExpiry', 'mobile', 'location', 'homeAddress',
  'employer', 'previousEmployer', 'homeEmployer', 'jobTitle', 'employmentStatus', 'kafalaStatus', 'transferDate',
  'contractStart', 'contractExpiry', 'amount', 'record'];
const NULLABLE = new Set(['previousEmployer', 'homeEmployer', 'transferDate']);

const blank = (employer = '') => ({ name: '', nationality: 'BD', age: '', gender: 'Male', passport: '', iqama: '', iqamaExpiry: '', mobile: '+966', location: '', homeAddress: '',
  employer, previousEmployer: '', homeEmployer: '', jobTitle: '', employmentStatus: 'Pending', kafalaStatus: 'Pending', transferDate: '',
  contractStart: '', contractExpiry: '', amount: '0', photo: '', photoUrl: null, record: 'entered' });

/** A WorkerDto as form values: every field a string (nulls become ''); `photo` holds a newly picked image only. */
const toValues = (w) => ({ ...Object.fromEntries(FIELDS.map((k) => [k, w[k] == null ? '' : String(w[k])])), photo: '', photoUrl: w.photoUrl ?? null });

/** Form values as the API body: numbers for age/amount, null for blank optional fields. */
const wire = (k, v) => (k === 'age' || k === 'amount' ? Number(v) : NULLABLE.has(k) && !String(v).trim() ? null : v);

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

/** shrink() output (a base64 data URL) as a Blob for PUT /workers/:id/photo. Decoded locally: no fetch of data: URLs. */
function dataUrlToBlob(dataUrl) {
  const [head, b64] = dataUrl.split(',');
  const type = /^data:([^;]+);base64$/.exec(head)?.[1] || 'image/jpeg';
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

/**
 * Add (POST /workers, then the photo, then open the new profile) or edit (PATCH with only the changed fields).
 * `amount` is sent only with workers:update-amount and `record` only with workers:verify; otherwise they are read-only.
 */
export function WorkerForm({ worker, onClose, onSaved }) {
  const { t, can, notify, company, refreshSampleData } = useStore();
  const router = useRouter();
  const canAmount = can(PERMS.WORKERS_UPDATE_AMOUNT);
  const canVerify = can(PERMS.WORKERS_VERIFY);
  const [initial] = useState(() => (worker ? toValues(worker) : blank(company?.name ?? '')));
  const f = useForm(initial);
  const paid = worker?.plan?.paid ?? 0;
  const allowed = (k) => (k !== 'amount' || canAmount) && (k !== 'record' || canVerify);
  const input = (name, label, type = 'text', wide, extra) => (
    <Field label={label} error={f.error(name)} wide={wide}><input type={type} {...f.bind(name)} {...extra} /></Field>);
  const select = (name, label, options, text = (o) => t(o), extra) => (
    <Field label={label} error={f.error(name)}><select {...f.bind(name)} {...extra}>{options.map((o) => <option key={o} value={o}>{text(o)}</option>)}</select></Field>);
  const heading = (s) => <h3 className="border-b border-stone-200 pb-1 pt-2 text-sm font-semibold uppercase tracking-wide text-gold-800 sm:col-span-2">{t(s)}</h3>;
  const nations = Object.keys(NATIONS);
  const photoFailed = () => notify(t('The worker was saved, but the photo could not be uploaded.'));

  const save = async (v) => {
    let saved;
    if (worker) {
      const body = Object.fromEntries(FIELDS.filter((k) => allowed(k) && v[k] !== initial[k]).map((k) => [k, wire(k, v[k])]));
      saved = Object.keys(body).length ? (await api.patch(`/workers/${worker.id}`, body)).data : worker;
      try {
        if (v.photo) await api.put(`/workers/${worker.id}/photo`, dataUrlToBlob(v.photo), 'image/jpeg');
        else if (worker.photoUrl && !v.photoUrl) await api.del(`/workers/${worker.id}/photo`);
      } catch { photoFailed(); }
    } else {
      const body = Object.fromEntries(FIELDS.filter(allowed).map((k) => [k, wire(k, v[k])]));
      saved = (await api.post('/workers', body)).data;
      if (v.photo) {
        try { await api.put(`/workers/${saved.id}/photo`, dataUrlToBlob(v.photo), 'image/jpeg'); } catch { photoFailed(); }
      }
    }
    onSaved?.(saved);
    refreshSampleData?.(); // a save can move the record off (or onto) sample data
    onClose();
    if (!worker) router.push(`/worker/${saved.code}`);
  };

  return (
    <Modal wide title={t(worker ? 'Edit worker' : 'Add new worker')} onClose={onClose}>
      <form noValidate onSubmit={f.submit((v) => validateWorker(v, { paid }), save)} className="grid gap-3 sm:grid-cols-2">
        {heading('Personal information')}
        <div className="flex items-center gap-3 sm:col-span-2">
          {/* A newly picked photo is previewed from our own canvas output; a saved one only through the API path. */}
          {f.values.photo ? <img src={f.values.photo} alt={f.values.name} className="size-14 shrink-0 rounded-lg object-cover" /> : <Avatar worker={{ name: f.values.name, photoUrl: f.values.photoUrl }} />}
          <label className="cursor-pointer text-sm font-medium text-brand-700 underline">{t('Upload photo')}
            <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => e.target.files[0] && shrink(e.target.files[0], (photo) => f.setValues((v) => ({ ...v, photo })))} /></label>
          {(f.values.photo || f.values.photoUrl) && <button type="button" className="text-sm text-red-700 underline" onClick={() => f.setValues((v) => ({ ...v, photo: '', photoUrl: null }))}>{t('Remove photo')}</button>}
        </div>
        {input('name', 'Worker name')}
        {select('nationality', 'Nationality', nations, (o) => t(NATIONS[o].label))}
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
        {input('amount', 'Future Kafala amount', 'number', false, { readOnly: !canAmount })}
        {select('record', 'Record status', ['sample', 'entered', 'verified'], (o) => t({ sample: 'Sample data', entered: 'Unverified', verified: 'Verified by admin' }[o]), { disabled: !canVerify })}
        <Footer onClose={onClose} pending={f.pending} />
      </form>
    </Modal>
  );
}

/** A random UUID v4; falls back to getRandomValues where randomUUID is missing (it needs a secure context). */
function newKey() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Only the keys whose value changed, mapped through `wireFn`. */
const changedOnly = (keys, v, initial, wireFn) => Object.fromEntries(keys.filter((k) => v[k] !== initial[k]).map((k) => [k, wireFn(k, v[k])]));
const moneyWire = (k, v) => (k === 'amount' ? Number(v) : v);
const str = (v) => (v == null ? '' : String(v));

/** PATCH /workers/:id/amount. The preview uses the configured monthly installment and what is already paid. */
export function AmountForm({ worker, onClose, onSaved }) {
  const { t, money, notify, settings } = useStore();
  const installment = settings?.installmentAmount ?? MONTHLY;
  const paid = worker.plan?.paid ?? 0;
  const f = useForm({ amount: String(worker.amount ?? worker.plan?.amount ?? 0) });
  const preview = plan(Number(f.values.amount) || 0, [{ amount: paid }], installment);
  const check = (v) => { const e = validateWorker(v, { paid }).amount; return e ? { amount: e } : {}; };
  const save = async (v) => {
    const { data } = await api.patch(`/workers/${worker.id}/amount`, { amount: Number(v.amount) });
    notify(t('Saved'));
    onSaved?.(data);
    onClose();
  };
  return (
    <Modal title={`${t('Update amount')}: ${worker.name}`} onClose={onClose}>
      <form noValidate onSubmit={f.submit(check, save)}>
        <Field label="Future Kafala amount" error={f.error('amount')}><input type="number" min="0" step="0.01" {...f.bind('amount')} /></Field>
        <dl className="mt-4 grid grid-cols-3 gap-2 rounded-lg bg-brand-50 p-3 text-center text-sm">
          {[['Monthly amount', money(installment)], ['Months', preview.months], ['Remaining', money(preview.remaining)]].map(([k, v]) => (
            <div key={k}><dt className="text-xs text-stone-600">{t(k)}</dt><dd className="font-semibold tabular-nums">{v}</dd></div>))}
        </dl>
        {preview.months > 0 && preview.final < installment && <p className="mt-2 text-sm text-gold-800">{t('Final installment {v}', { v: money(preview.final) })}</p>}
        <Footer onClose={onClose} pending={f.pending} />
      </form>
    </Modal>
  );
}

const PAYMENT_FIELDS = ['amount', 'date', 'method', 'reference', 'note'];

const ALREADY_USED = 'This request was already used with different details.';

/**
 * Record (POST /payments) or edit (PATCH /payments/:id, changed fields only) a payment.
 * Create sends an Idempotency-Key made once per dialog open, so a double click or a retry after a network error
 * stores exactly one payment; reopening the dialog makes a new key. Dates are plain 'YYYY-MM-DD' strings and may not
 * be after today in Asia/Riyadh (the server's rule). Create waits for the settings (the installment) before it
 * offers the next due amount.
 */
export function PaymentForm(props) {
  const { t, settings } = useStore();
  const edit = props.mode === 'edit';
  // Made here, outside the inner form, so it lives exactly as long as the dialog.
  const [key] = useState(() => (edit ? null : newKey()));
  if (!edit && !settings) {
    const name = props.worker?.name ?? '';
    return <Modal title={`${t('Record payment')}: ${name}`} onClose={props.onClose}>
      <p className="py-6 text-center text-stone-500" role="status">{t('Loading records')}…</p>
      <div className="flex justify-end gap-2"><Button onClick={props.onClose}>{t('Cancel')}</Button><Button variant="primary" disabled>{t('Save')}</Button></div>
    </Modal>;
  }
  return <PaymentFields {...props} edit={edit} idempotencyKey={key} installment={settings?.installmentAmount ?? MONTHLY} />;
}

function PaymentFields({ edit, idempotencyKey, installment, worker, payment, onClose, onSaved }) {
  const { t, money, notify } = useStore();
  const today = todayRiyadh();
  const p = worker?.plan;
  const [initial] = useState(() => {
    if (edit) return Object.fromEntries(PAYMENT_FIELDS.map((k) => [k, str(payment[k])]));
    const s = p ? plan(p.amount, [{ amount: p.paid }], installment).schedule.find((x) => x.status !== 'Paid') : null;
    return { amount: String(s ? Math.round((s.amount - s.covered) * 100) / 100 : 0), date: today, method: METHODS[0], reference: '', note: '' };
  });
  const f = useForm(initial);
  // After a create that may have reached the server (no response), the details are frozen: a retry with the same
  // key must carry identical details, or the server refuses it although the first attempt may have been stored.
  const [unconfirmed, setUnconfirmed] = useState(false);
  // On edit the payment's own amount goes back into the balance; without a plan (e.g. a list row) the server decides.
  const remaining = p ? p.remaining + (edit ? Number(payment.amount) : 0) : Infinity;
  const done = (data, message) => { notify(t(message)); onSaved?.(data); onClose(); };
  const save = async (v) => {
    if (edit) {
      const body = changedOnly(PAYMENT_FIELDS, v, initial, moneyWire);
      return done(Object.keys(body).length ? (await api.patch(`/payments/${payment.id}`, body)).data : payment, 'Saved');
    }
    const body = { workerId: worker.id, ...Object.fromEntries(PAYMENT_FIELDS.map((k) => [k, moneyWire(k, v[k])])) };
    try {
      return done((await api.post('/payments', body, { idempotencyKey })).data, 'Saved');
    } catch (err) {
      if (err?.status === 0) setUnconfirmed(true);
      // The key was already used: the earlier attempt was stored, so this one is finished too.
      else if (err?.status === 409 && err.message === ALREADY_USED) return done(null, 'This payment was already recorded.');
      throw err;
    }
  };
  const lock = unconfirmed ? { readOnly: true } : {};
  const name = worker?.name ?? payment?.worker?.name ?? '';
  return (
    <Modal title={`${t(edit ? 'Edit payment' : 'Record payment')}: ${name}`} onClose={onClose}>
      <form noValidate onSubmit={f.submit((v) => validatePayment(v, remaining), save)} className="grid gap-3">
        {p && !edit && <p className="text-sm text-stone-600">{t('Remaining balance')}: <b className="tabular-nums">{money(p.remaining)}</b> · {t('Company-paid')}</p>}
        {unconfirmed && <p role="status" className="rounded-md border border-gold-500 bg-amber-50/60 p-2 text-sm">{t('We could not confirm the previous attempt. Save again to finish it.')}</p>}
        <Field label="Amount" error={f.error('amount')}><input type="number" min="0" step="0.01" {...f.bind('amount')} {...lock} /></Field>
        <Field label="Payment date" error={f.error('date')}><input type="date" max={today} {...f.bind('date')} {...lock} /></Field>
        <Field label="Method" error={f.error('method')}><select {...f.bind('method')} disabled={unconfirmed}>{METHODS.map((m) => <option key={m} value={m}>{t(m)}</option>)}</select></Field>
        <Field label="Reference" error={f.error('reference')}><input {...f.bind('reference')} {...lock} /></Field>
        <Field label="Note" error={f.error('note')}><input {...f.bind('note')} {...lock} /></Field>
        <Footer onClose={onClose} pending={f.pending} />
      </form>
    </Modal>
  );
}

/**
 * Searchable worker select: typing queries /workers?q= (10 per page, 300 ms debounce). Arrow keys move through the
 * results, Enter picks one, Escape closes the list. `onChange(id)` gets '' while nothing is picked.
 * `label` is the display text of a `value` set from outside (e.g. the URL); `clearable` adds a Clear button.
 */
export function WorkerPicker({ id, value, onChange, invalid, label: valueLabel, clearable }) {
  const { t } = useStore();
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const pickedText = useRef(null);
  useEffect(() => {
    if (text === pickedText.current) return undefined; // a picked label is not a search
    const timer = setTimeout(() => setQ(text.trim()), 300);
    return () => clearTimeout(timer);
  }, [text]);
  useEffect(() => {
    if (value && valueLabel && pickedText.current !== valueLabel) { pickedText.current = valueLabel; setText(valueLabel); }
    else if (!value && pickedText.current !== null && text === pickedText.current) { pickedText.current = null; setText(''); setQ(''); }
  }, [value, valueLabel]); // eslint-disable-line react-hooks/exhaustive-deps
  const { data, loading } = useApi(open ? '/workers' : null, { q, pageSize: 10, sort: 'code' });
  const list = open ? data ?? [] : [];
  const listId = `${id}-list`;
  const label = (w) => `${w.code} · ${w.name}`;
  const pick = (w) => { onChange(w.id); pickedText.current = label(w); setText(label(w)); setOpen(false); setActive(-1); };
  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) { setOpen(true); return; }
      const n = list.length;
      if (n) setActive((i) => (e.key === 'ArrowDown' ? (i + 1) % n : (i <= 0 ? n - 1 : i - 1)));
    } else if (e.key === 'Enter') {
      if (open) e.preventDefault();
      if (open && list[active]) pick(list[active]);
    } else if (e.key === 'Escape' && open) {
      e.preventDefault();
      e.stopPropagation(); // close the list, not the dialog
      setOpen(false);
    }
  };
  return <div className="relative">
    <input id={id} type="text" role="combobox" autoComplete="off" aria-autocomplete="list" aria-expanded={open} aria-controls={listId}
      aria-activedescendant={open && list[active] ? `${listId}-${list[active].id}` : undefined} aria-invalid={!!invalid}
      aria-label={t('Worker')} className={inputClass} value={text} placeholder={t('Search by name or ID')}
      onChange={(e) => { setText(e.target.value); setOpen(true); setActive(-1); if (value) onChange(''); }}
      onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} onKeyDown={onKeyDown} />
    {clearable && (value || text) && <button type="button" aria-label={t('Clear')} className="absolute end-2 top-1/2 -translate-y-1/2 px-1 text-stone-500 hover:text-stone-900"
      onMouseDown={(e) => e.preventDefault()} onClick={() => { pickedText.current = null; setText(''); setQ(''); setOpen(false); onChange(''); }}>×</button>}
    {open && <ul id={listId} role="listbox" aria-label={t('Worker')} className="absolute z-20 mt-1 max-h-60 w-full overflow-auto rounded-md border border-stone-200 bg-white py-1 text-sm shadow-lg">
      {list.map((w, i) => <li key={w.id} id={`${listId}-${w.id}`} role="option" aria-selected={i === active}
        className={`cursor-pointer px-3 py-1.5 font-normal ${i === active ? 'bg-brand-50' : ''}`}
        onMouseDown={(e) => e.preventDefault()} onClick={() => pick(w)}><span className="tabular-nums text-stone-500">{w.code}</span> · <bdi>{w.name}</bdi></li>)}
      {!list.length && <li className="px-3 py-1.5 font-normal text-stone-500">{loading ? `${t('Loading records')}…` : t('No worker matches this search.')}</li>}
    </ul>}
  </div>;
}

const EXPENSE_FIELDS = ['category', 'amount', 'date', 'status', 'note'];

/**
 * Add (POST /expenses) or edit (PATCH /expenses/:id, changed fields only) a company-side expense.
 * With a fixed `worker` (or on edit) the worker is shown, not chosen; otherwise it is picked with WorkerPicker.
 */
export function ExpenseForm({ mode = 'create', worker, expense, onClose, onSaved }) {
  const { t, notify } = useStore();
  const edit = mode === 'edit';
  const fixed = edit ? expense.worker ?? worker : worker;
  const [initial] = useState(() => (edit
    ? { workerId: expense.workerId, ...Object.fromEntries(EXPENSE_FIELDS.map((k) => [k, str(expense[k])])) }
    : { workerId: worker?.id ?? '', category: EXPENSE_TYPES[0], amount: '', date: todayRiyadh(), status: 'Paid', note: '' }));
  const f = useForm(initial);
  const save = async (v) => {
    let data;
    if (edit) {
      const body = changedOnly(EXPENSE_FIELDS, v, initial, moneyWire);
      data = Object.keys(body).length ? (await api.patch(`/expenses/${expense.id}`, body)).data : expense;
    } else {
      data = (await api.post('/expenses', { workerId: v.workerId, ...Object.fromEntries(EXPENSE_FIELDS.map((k) => [k, moneyWire(k, v[k])])) })).data;
    }
    notify(t('Saved'));
    onSaved?.(data);
    onClose();
  };
  return (
    <Modal title={t(edit ? 'Edit expense' : 'Add expense')} onClose={onClose}>
      <form noValidate onSubmit={f.submit(validateExpense, save)} className="grid gap-3">
        {fixed
          ? <Field label="Worker"><input id="f-workerId" readOnly className={inputClass} value={fixed.code ? `${fixed.code} · ${fixed.name}` : fixed.name ?? ''} /></Field>
          : <Field label="Worker" error={f.error('workerId')}><WorkerPicker id="f-workerId" value={f.values.workerId} invalid={!!f.error('workerId')}
            onChange={(workerId) => f.setValues((v) => ({ ...v, workerId }))} /></Field>}
        <Field label="Category" error={f.error('category')}><select {...f.bind('category')}>{EXPENSE_TYPES.map((m) => <option key={m} value={m}>{t(m)}</option>)}</select></Field>
        <Field label="Amount" error={f.error('amount')}><input type="number" min="0" step="0.01" {...f.bind('amount')} /></Field>
        <Field label="Date" error={f.error('date')}><input type="date" {...f.bind('date')} /></Field>
        <Field label="Status" error={f.error('status')}><select {...f.bind('status')}><option value="Paid">{t('Paid')}</option><option value="Planned">{t('Planned')}</option></select></Field>
        <Field label="Note" error={f.error('note')}><input {...f.bind('note')} /></Field>
        <Footer onClose={onClose} pending={f.pending} />
      </form>
    </Modal>
  );
}

const COMPANY_FIELDS = ['name', 'type', 'unifiedNumber'];
const COMPANY_RULES = {
  name: [(v) => v.length >= 2 && v.length <= 200, 'Enter the company name (2 to 200 characters).'],
  type: [(v) => v.length >= 2 && v.length <= 100, 'Enter the company type (2 to 100 characters).'],
  unifiedNumber: [(v) => /^7\d{9}$/.test(v), 'A Unified National Number has 10 digits and starts with 7.'],
};

/** PATCH /company with only the changed fields (same rules as the server's UpdateCompanyDto). */
export function CompanyForm({ company, onClose, onSaved }) {
  const { t, notify } = useStore();
  const initial = Object.fromEntries(COMPANY_FIELDS.map((k) => [k, str(company?.[k])]));
  const f = useForm(initial);
  const check = (v) => Object.fromEntries(COMPANY_FIELDS
    .filter((k) => v[k] !== initial[k] && !COMPANY_RULES[k][0](v[k].trim()))
    .map((k) => [k, COMPANY_RULES[k][1]]));
  const save = async (v) => {
    const body = changedOnly(COMPANY_FIELDS, v, initial, (k, x) => x.trim());
    if (Object.keys(body).length) {
      const { data } = await api.patch('/company', body);
      onSaved?.(data);
      notify(t('Saved'));
    }
    onClose();
  };
  return (
    <Modal title={t('Edit company details')} onClose={onClose}>
      <form noValidate onSubmit={f.submit(check, save)} className="grid gap-4">
        <Field label="Company name" error={f.error('name')}><input dir="ltr" maxLength={200} {...f.bind('name')} /></Field>
        <Field label="Company type" error={f.error('type')}><input maxLength={100} {...f.bind('type')} /></Field>
        <Field label="Unified National Number" error={f.error('unifiedNumber')}><input dir="ltr" inputMode="numeric" maxLength={10} {...f.bind('unifiedNumber')} /></Field>
        <Footer onClose={onClose} pending={f.pending} />
      </form>
    </Modal>
  );
}
