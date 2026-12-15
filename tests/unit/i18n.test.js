// Arabic dictionary coverage: every UI string, every backend message the UI can show, and no leftovers.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import StoreProvider, { useStore } from '@/components/StoreProvider';
import { clearSession } from '@/lib/api';
import ar from '@/lib/ar';
import { ROLE_LABELS } from '@/lib/permissions';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const AR_FILE = path.join(ROOT, 'lib/ar.js');

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.name === 'node_modules' || e.name === 'generated') return []; // generated: the Prisma client
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : [p];
  });
}
const read = (f) => fs.readFileSync(f, 'utf8');
const rel = (f) => path.relative(ROOT, f);
const unescape = (s) => s.replace(/\\(['"`\\])/g, '$1');

const frontendFiles = ['app', 'components', 'lib']
  .flatMap((d) => walk(path.join(ROOT, d)))
  .filter((f) => /\.(js|jsx|mjs)$/.test(f) && f !== AR_FILE);
const backendFiles = walk(path.join(ROOT, 'backend/src')).filter((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts'));

/** Missing keys as "key  (file)" lines, so a failure lists exactly what to add. */
const report = (missing) => [...missing].map(([k, f]) => `${JSON.stringify(k)}  (${f})`);

describe('Arabic dictionary (lib/ar.js)', () => {
  it("covers every t('…') literal and every label=\"…\" in app/, components/ and lib/", () => {
    const patterns = [
      /\bt\(\s*'((?:[^'\\\n]|\\.)*)'/g,
      /\bt\(\s*"((?:[^"\\\n]|\\.)*)"/g,
      /\bt\(\s*`([^`$\\]*)`/g, // template literals without ${…}
      /\blabel="([^"]*)"/g,
      /\blabel=\{\s*'((?:[^'\\\n]|\\.)*)'\s*\}/g,
    ];
    const missing = new Map();
    let found = 0;
    for (const f of frontendFiles) {
      const src = read(f);
      for (const re of patterns) {
        for (const m of src.matchAll(re)) {
          const key = unescape(m[1]);
          if (!key.trim()) continue;
          found += 1;
          if (!ar[key]) missing.set(key, rel(f));
        }
      }
    }
    expect(found).toBeGreaterThan(200); // the scan really ran
    expect(report(missing)).toEqual([]);
  });

  /*
   * Backend messages: sentence-shaped string literals (capital first letter, a space, a final '.', '?' or '!') in
   * backend/src. These are what HTTP exceptions, `fields` maps and class-validator `message` options carry, including
   * the ones kept in constants. Excluded:
   * - template literals with ${…}: they interpolate an amount or an email (e.g. 'Amount cannot be lower than the
   *   SAR <paid> already paid.') and are shown as written (Review Focus 4);
   * - NOT_UI_MESSAGES below: audit summaries, the reset email and seeded sample notes, which are records, not UI copy.
   */
  const NOT_UI_MESSAGES = new Set([
    // audit_log.summary (an English record; the audit page shows it as stored)
    'Updated preferences.',
    'Sign-in failed for an unknown email.',
    'Sign-in failed; account locked for 15 minutes.',
    'Sign-in failed (wrong password).',
    'Sign-in refused: account disabled.',
    'Signed in.',
    'Signed out everywhere.',
    'Password change failed; account locked for 15 minutes and signed out everywhere.',
    'Password change failed (wrong current password).',
    'Changed own password.',
    'Password reset requested.',
    'Password reset with an emailed link.',
    'A rotated refresh token was reused; all sessions of that sign-in were revoked.',
    // server log lines (startup warning), not UI copy
    'SMTP_URL is not set: password reset emails are disabled. Admins can create reset links under Users.',
    // sample data content (a worker's expense note), not UI copy
    'Sample figure. Replace with the actual invoice.',
  ]);

  const backendSentences = () => {
    const out = new Map();
    for (const f of backendFiles) {
      for (const m of read(f).matchAll(/(['"`])((?:(?!\1)[^\\\n]|\\.)*)\1/g)) {
        const [, quote, raw] = m;
        if (quote === '`' && raw.includes('${')) continue; // interpolated: shown as written
        const s = unescape(raw);
        if (/^[A-Z].* .*[.?!]$/.test(s) && !out.has(s)) out.set(s, rel(f));
      }
    }
    return out;
  };

  it('covers every backend error and validation message the UI can show', () => {
    const sentences = backendSentences();
    expect(sentences.size).toBeGreaterThan(50); // the scan really ran
    for (const known of ['Choose a range of 36 months or less.', 'Enter a single value.', 'Please correct the highlighted fields.']) {
      expect(sentences.has(known)).toBe(true);
    }
    const missing = new Map([...sentences].filter(([s]) => !NOT_UI_MESSAGES.has(s) && !ar[s]));
    expect(report(missing)).toEqual([]);
  });

  it('keeps the non-UI exclusion list honest (every excluded sentence still exists in backend/src)', () => {
    const sentences = backendSentences();
    expect([...NOT_UI_MESSAGES].filter((s) => !sentences.has(s))).toEqual([]);
  });

  it('translates the role labels admin, hr, finance and viewer', () => {
    for (const key of ['admin', 'hr', 'finance', 'viewer']) {
      const label = ROLE_LABELS[key];
      expect(label, key).toBeTruthy();
      expect(ar[label], label).toBeTruthy();
      expect(ar[label]).not.toBe(label);
    }
  });

  it('translates the messages lib/api.js makes up itself (network error, 429, 5xx)', async () => {
    const src = read(path.join(ROOT, 'lib/api.js'));
    const consts = [...src.matchAll(/const [A-Z_]+_MESSAGE = '([^']+)'/g)].map((m) => m[1]);
    expect(consts.length).toBeGreaterThanOrEqual(2);
    expect(consts.filter((s) => !ar[s])).toEqual([]);
  });

  /*
   * Orphans: an entry whose English key appears nowhere in app/, components/, lib/ or backend/src is dead weight.
   * Built at run time from API data, so never literally in the source: the nationality menu labels
   * (`${adjective} Workers`, adjectives from the nationalities table).
   */
  const DYNAMIC_KEYS = new Set(['Bangladeshi Workers', 'Pakistani Workers', 'Indian Workers']);

  it('has no orphan entries (separate assertion: every key is still used somewhere)', () => {
    const corpus = [...frontendFiles, ...backendFiles].map(read).join('\n');
    const used = (k) => [k, k.replace(/'/g, "\\'"), k.replace(/"/g, '\\"')].some((v) => corpus.includes(v));
    const orphans = Object.keys(ar).filter((k) => !DYNAMIC_KEYS.has(k) && !used(k));
    expect(orphans).toEqual([]);
  });

  it('keeps {placeholders} intact and has no empty translations', () => {
    const bad = Object.entries(ar).filter(([en, tr]) => {
      if (typeof tr !== 'string' || !tr.trim()) return true;
      const ph = (s) => (s.match(/\{\w+\}/g) ?? []).sort().join();
      return ph(en) !== ph(tr);
    });
    expect(bad.map(([k]) => k)).toEqual([]);
  });
});

describe('t() in Arabic', () => {
  afterEach(() => { cleanup(); clearSession(); vi.unstubAllGlobals(); localStorage.clear(); });

  it('translates known messages and shows an untranslated server message (amount inside) as written, never empty', async () => {
    localStorage.setItem('kafala-workforce-v1-lang', 'ar');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { status: 401, message: 'x' } }), { status: 401 })));
    const paid = 'Amount cannot be lower than the SAR 5000 already paid.';
    function Probe() {
      const { t, lang } = useStore();
      return createElement('p', { 'data-testid': 'out', 'data-lang': lang }, [t('Not found.'), t(paid), t('')].join('|'));
    }
    render(createElement(StoreProvider, null, createElement(Probe)));
    const out = await screen.findByTestId('out');
    await vi.waitFor(() => expect(out.dataset.lang).toBe('ar'));
    expect(out.textContent).toBe(`${ar['Not found.']}|${paid}|`);
    expect(ar['Not found.']).toBeTruthy();
  });
});
