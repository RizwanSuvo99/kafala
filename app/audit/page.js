'use client';
import { Fragment, Suspense, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useStore } from '@/components/StoreProvider';
import { Button, Card, ErrorState, Field, LoadingState, NoPermission, PageHeader, Pagination, inputClass } from '@/components/ui';
import { formatDateTime } from '@/lib/dates';
import { PERMS } from '@/lib/permissions';
import { useApi } from '@/lib/useApi';

const PAGE_SIZE = 20;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** The entity types the backend writes (audit_log.entity_type), with their labels. */
const ENTITY_TYPES = { worker: 'Workers', payment: 'Payments', expense: 'Expenses', user: 'Users', company: 'Company Profile', report: 'Reports', admin: 'Administration' };

const isPlainObject = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const isFromTo = (v) => isPlainObject(v) && Object.hasOwn(v, 'from') && Object.hasOwn(v, 'to');
/** Any JSON value as plain text (never markup); missing or null shows a dash. */
const asText = (v) => (v === undefined || v === null ? '—' : typeof v === 'string' ? v : JSON.stringify(v));

/** `changes` as [key, from, to] rows: `{k: {from, to}}` diffs keep both sides; plain values go in "to". */
function changeRows(changes) {
  if (changes == null) return [];
  if (!isPlainObject(changes)) return [['—', '—', asText(changes)]];
  return Object.entries(changes).map(([k, v]) => (isFromTo(v) ? [k, asText(v.from), asText(v.to)] : [k, '—', asText(v)]));
}

export default function Audit() {
  const { can } = useStore();
  // Checked before anything is requested: a direct visit without the permission makes no API call.
  if (!can(PERMS.AUDIT_READ)) return <NoPermission title="Audit" />;
  // useSearchParams needs a Suspense boundary in the App Router (Next 16).
  return <Suspense fallback={<LoadingState />}><AuditView /></Suspense>;
}

function AuditView() {
  const { t, lang } = useStore();
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  // The query string the next setParams builds on. router.replace is a transition, so a second change made before the
  // URL updates must build on the first one's result, not on the stale search params (or it would drop the first).
  const latest = useRef(sp.toString());
  const seen = useRef(latest.current);
  if (sp.toString() !== seen.current) { seen.current = sp.toString(); latest.current = seen.current; }

  // Filters live in the URL; only whitelisted values are used. Dates stay 'YYYY-MM-DD' strings.
  const entityType = Object.hasOwn(ENTITY_TYPES, sp.get('entityType') ?? '') ? sp.get('entityType') : '';
  const from = DATE.test(sp.get('from') ?? '') ? sp.get('from') : '';
  const to = DATE.test(sp.get('to') ?? '') ? sp.get('to') : '';
  const page = Math.max(1, Number.parseInt(sp.get('page'), 10) || 1);
  const setParams = (patch) => {
    const next = new URLSearchParams(latest.current);
    if (!('page' in patch)) next.delete('page');
    for (const [k, v] of Object.entries(patch)) {
      if (v === '' || v == null || (k === 'page' && v === 1)) next.delete(k);
      else next.set(k, String(v));
    }
    const s = next.toString();
    latest.current = s;
    router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false });
  };

  const rangeError = from && to && from > to ? 'The end date must be on or after the start date.' : '';
  const { data, meta, error, loading, reload } = useApi(rangeError ? null : '/audit', { entityType, from, to, page, pageSize: PAGE_SIZE });
  const list = data ?? [];
  const [open, setOpen] = useState(() => new Set());
  const toggle = (id) => setOpen((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  return <>
    <PageHeader title={t('Audit')} />
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Field label="Record type"><select value={entityType} onChange={(e) => setParams({ entityType: e.target.value })} className={inputClass}>
        <option value="">{t('All record types')}</option>{Object.entries(ENTITY_TYPES).map(([k, label]) => <option key={k} value={k}>{t(label)}</option>)}</select></Field>
      <Field label="From"><input type="date" value={from} max={to || undefined} onChange={(e) => setParams({ from: e.target.value })} className={inputClass} /></Field>
      <Field label="To" error={rangeError && t(rangeError)}><input type="date" value={to} min={from || undefined} aria-invalid={!!rangeError} onChange={(e) => setParams({ to: e.target.value })} className={inputClass} /></Field>
    </div>
    {!rangeError && <Card>
      {error ? <ErrorState error={error} onRetry={reload} />
        : loading && !data ? <LoadingState />
        : list.length ? <div className={`overflow-x-auto ${loading ? 'opacity-60' : ''}`} aria-busy={loading}><table className="w-full text-sm">
          <thead className="text-stone-500"><tr>{['Time', 'User', 'Action', 'Summary', ''].map((h, i) => <th key={i} className="py-2 pe-4 text-start font-medium">{h && t(h)}</th>)}</tr></thead>
          <tbody>{list.map((a) => {
            const rows = changeRows(a.changes);
            const shown = open.has(a.id);
            return <Fragment key={a.id}>
              <tr className="border-t border-stone-100 align-top">
                <td className="whitespace-nowrap py-2.5 pe-4 tabular-nums text-stone-600"><time dateTime={a.at}>{formatDateTime(a.at, lang)}</time></td>
                <td className="whitespace-nowrap pe-4 py-2.5 font-medium"><bdi>{a.actor?.fullName ?? t('System')}</bdi></td>
                <td className="whitespace-nowrap pe-4 py-2.5 font-mono text-xs"><bdi dir="ltr">{a.action}</bdi></td>
                <td className="min-w-48 break-words pe-4 py-2.5"><bdi>{a.summary ?? '—'}</bdi></td>
                <td className="whitespace-nowrap py-1.5 text-end">{rows.length > 0 && <Button aria-expanded={shown} onClick={() => toggle(a.id)}>{t(shown ? 'Hide details' : 'Details')}</Button>}</td>
              </tr>
              {shown && <tr><td colSpan={5} className="pb-3">
                <table aria-label={t('Changes')} className="w-full rounded-md bg-stone-50 text-xs">
                  <thead className="text-stone-500"><tr>{['Field', 'From', 'To'].map((h) => <th key={h} className="px-3 py-1.5 text-start font-medium">{t(h)}</th>)}</tr></thead>
                  <tbody>{rows.map(([k, f, v]) => <tr key={k} className="border-t border-stone-200">
                    <td className="px-3 py-1.5 font-mono" dir="ltr">{k}</td>
                    <td className="break-all px-3 py-1.5" dir="auto">{f}</td>
                    <td className="break-all px-3 py-1.5" dir="auto">{v}</td></tr>)}</tbody>
                </table>
              </td></tr>}
            </Fragment>;
          })}</tbody>
        </table></div>
        : <p className="p-6 text-center text-sm text-stone-600">{t('No audit entries match these filters.')}</p>}
    </Card>}
    {!rangeError && <Pagination meta={meta} onPage={(n) => setParams({ page: n })} />}
  </>;
}
