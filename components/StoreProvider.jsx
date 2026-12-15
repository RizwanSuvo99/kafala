'use client';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import ar from '@/lib/ar';
import { api, clearSession, getAccessToken, onSessionEnded, refreshSession, setAccessToken } from '@/lib/api';
import { can as canUser } from '@/lib/permissions';

const LANG_KEY = 'kafala-workforce-v1-lang';
/** Last company name seen after sign-in, so the sign-in screen can show it (GET /company needs a session). */
export const COMPANY_NAME_KEY = 'kafala-company-name';

const Ctx = createContext(null);
export const useStore = () => useContext(Ctx);

const save = (key, value) => { try { localStorage.setItem(key, value); } catch {} };

export default function StoreProvider({ children }) {
  const [lang, setLangState] = useState('en');
  const [toast, setToast] = useState('');
  const timer = useRef();

  // session: {user} | null. sessionReady turns true once the first restore attempt has an answer.
  const [session, setSession] = useState(null);
  const [sessionReady, setSessionReady] = useState(false);
  const [sessionError, setSessionError] = useState(null); // ApiError status 0: server unreachable, not signed out
  const [signedOut, setSignedOut] = useState(false); // true after an explicit logout (no `next` on the way to /login)
  const [ref, setRef] = useState({ settings: null, nationalities: null, company: null });
  const [referenceError, setReferenceError] = useState(null); // ApiError from the last reference-data load
  const [refTick, setRefTick] = useState(0);
  const reloadReference = useCallback(() => { loadedFor.current = null; setRefTick((n) => n + 1); }, []);
  const [hasSampleData, setHasSampleData] = useState(false);
  /** Re-reads GET /settings after a change that can add or remove sample workers (archive, restore, worker save). */
  // Only the flag changes: replacing `settings` would re-render every page that depends on it.
  const refreshSampleData = useCallback(() => api.get('/settings').then(({ data }) => {
    if (data) setHasSampleData(!!data.hasSampleData);
  }, () => {}), []);
  const loadedFor = useRef(null);
  const loadGen = useRef(0); // only the latest reference load may apply its answer

  const adopt = useCallback((user) => {
    setSession(user ? { user } : null);
    if (user?.language === 'ar' || user?.language === 'en') {
      setLangState(user.language);
      save(LANG_KEY, user.language);
    }
  }, []);

  // Bumped by every explicit session change (login, logout, password change). A restore started in an older
  // generation drops its answer, so a slow startup /auth/refresh (401 -> null) cannot wipe a login made meanwhile.
  const generation = useRef(0);

  const restore = useCallback(async () => {
    const gen = generation.current;
    setSessionError(null);
    try {
      const result = await refreshSession();
      if (gen !== generation.current) return;
      adopt(result?.user ?? null);
      setSessionReady(true);
    } catch (err) {
      if (gen !== generation.current) return;
      setSessionError(err); // offline: keep sessionReady false and offer a retry
    }
  }, [adopt]);

  useEffect(() => {
    try { setLangState(localStorage.getItem(LANG_KEY) === 'ar' ? 'ar' : 'en'); } catch {}
    restore();
    // Refresh failed, or another tab logged out. Idempotent: it may fire in a tab that is already signed out.
    return onSessionEnded(() => {
      setSession(null);
      setSessionReady(true);
    });
  }, [restore]);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  }, [lang]);

  // Reference data loads once per signed-in user, after any required password change (the API refuses it before).
  const user = session?.user ?? null;
  const ready = Boolean(user && !user.mustChangePassword);
  useEffect(() => {
    if (!ready) {
      if (!user) { loadedFor.current = null; loadGen.current += 1; setRef({ settings: null, nationalities: null, company: null }); setReferenceError(null); setHasSampleData(false); }
      return;
    }
    if (loadedFor.current === user.id) return;
    loadedFor.current = user.id;
    const gen = ++loadGen.current;
    setReferenceError(null);
    // A failed part keeps whatever was loaded before (null on first load) and sets referenceError for a Retry.
    let failed = null;
    const get = (path) => api.get(path).then((r) => r.data, (err) => { failed ??= err; return undefined; });
    Promise.all([get('/settings'), get('/nationalities'), get('/company')]).then(([settings, nationalities, company]) => {
      if (gen !== loadGen.current || loadedFor.current !== user.id) return;
      setRef((prev) => ({
        settings: settings === undefined ? prev.settings : settings,
        nationalities: nationalities === undefined ? prev.nationalities : nationalities,
        company: company === undefined ? prev.company : company,
      }));
      setReferenceError(failed);
      // GET /settings carries hasSampleData, so the banner is right on any page, including a deep link or reload.
      if (settings) setHasSampleData(!!settings.hasSampleData);
      if (company?.name) save(COMPANY_NAME_KEY, company.name);
    });
  }, [ready, user, refTick]);

  const value = useMemo(() => {
    const t = (s, vars = {}) => Object.entries(vars).reduce((out, [k, v]) => out.replace(`{${k}}`, v), (lang === 'ar' && ar[s]) || s);
    const notify = (msg) => { clearTimeout(timer.current); setToast(msg); timer.current = setTimeout(() => setToast(''), 3000); };
    const endHere = () => { generation.current += 1; clearSession(); setSignedOut(true); setSession(null); setSessionReady(true); };
    return {
      t, lang,
      setLang: (l) => {
        if (l !== 'en' && l !== 'ar') return;
        setLangState(l);
        save(LANG_KEY, l);
        if (!user) return;
        setSession((s) => (s ? { user: { ...s.user, language: l } } : s));
        api.patch('/auth/me/preferences', { language: l }).catch(() => notify(t('Could not save your language.')));
      },
      money: (v) => { const n = Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 }); return lang === 'ar' ? `${n} ر.س` : `SAR ${n}`; },
      notify,
      session, sessionReady, sessionError, signedOut,
      retrySession: restore,
      can: (perm) => canUser(user, perm),
      login: async (email, password) => {
        const { data } = await api.post('/auth/login', { email, password });
        generation.current += 1;
        setAccessToken(data.accessToken); // also invalidates any refresh still in flight (api epoch)
        setSignedOut(false);
        adopt(data.user);
        setSessionReady(true);
        setSessionError(null);
        return data.user;
      },
      logout: async () => {
        try { await api.post('/auth/logout'); } catch { /* the cookie is cleared locally either way */ }
        endHere();
      },
      logoutAll: async () => {
        await api.post('/auth/logout-all');
        endHere();
      },
      /** POST /auth/change-password, then pick up the new session (the old access token is no longer valid). */
      changePassword: async (currentPassword, newPassword) => {
        const stale = getAccessToken();
        await api.post('/auth/change-password', { currentPassword, newPassword });
        const result = await refreshSession(stale);
        if (!result) { endHere(); return null; }
        generation.current += 1;
        adopt(result.user);
        return result.user;
      },
      settings: ref.settings, nationalities: ref.nationalities, company: ref.company,
      referenceError, reloadReference,
      /** Adopts the company returned by PATCH /company without reloading the rest of the reference data. */
      setCompany: (company) => {
        setRef((prev) => ({ ...prev, company }));
        if (company?.name) save(COMPANY_NAME_KEY, company.name);
      },
      hasSampleData, setHasSampleData, refreshSampleData,
    };
  }, [lang, user, session, sessionReady, sessionError, signedOut, restore, adopt, ref, referenceError, reloadReference, hasSampleData, refreshSampleData]);

  return (
    <Ctx.Provider value={value}>
      {children}
      <div role="status" className="fixed bottom-4 end-4 z-50">
        {toast && <div className="rounded-md bg-brand-900 px-4 py-2 text-sm text-white shadow-lg">{toast}</div>}
      </div>
    </Ctx.Provider>
  );
}
