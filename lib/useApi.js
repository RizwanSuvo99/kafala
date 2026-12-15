'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';

/** Stable serialisation of params: keys sorted, empty values dropped, so `{b:1,a:2}` and `{a:2,b:1}` match. */
function stableKey(params) {
  if (!params) return '';
  const entries = Object.keys(params)
    .sort()
    .map((k) => [k, params[k]])
    .filter(([, v]) => v !== undefined && v !== null && v !== '');
  return JSON.stringify(entries);
}

/**
 * Fetches `path` with `params` via the API client.
 * Returns {data, meta, error, loading, reload}. A null path skips the fetch.
 * The request is aborted on unmount and whenever path or params change.
 */
export function useApi(path, params) {
  const key = path == null ? null : `${path}|${stableKey(params)}`;
  const [state, setState] = useState(() => ({ data: undefined, meta: undefined, error: null, loading: path != null }));
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((n) => n + 1), []);

  useEffect(() => {
    if (key == null) {
      setState((s) => (s.loading || s.error ? { ...s, error: null, loading: false } : s));
      return undefined;
    }
    const ctrl = new AbortController();
    setState((s) => (s.loading && !s.error ? s : { ...s, error: null, loading: true }));
    api.get(path, params, { signal: ctrl.signal }).then(
      (res) => {
        if (!ctrl.signal.aborted) setState({ data: res.data, meta: res.meta, error: null, loading: false });
      },
      (error) => {
        if (!ctrl.signal.aborted) setState((s) => ({ ...s, error, loading: false }));
      },
    );
    return () => ctrl.abort();
    // `key` captures path and params; `params` itself is a new object on most renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, tick]);

  return { ...state, reload };
}

/** Runs `fn` whenever `value` changes after the first render (e.g. a parent's "reload now" counter). */
export function useOnChange(value, fn) {
  // Compares with the last seen value (not a "first run" flag), so StrictMode's double effect run is a no-op.
  const last = useRef(value);
  useEffect(() => {
    if (Object.is(last.current, value)) return;
    last.current = value;
    fn();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
}

/**
 * Page number tied to `key` (e.g. the serialised filters): when the key changes the page reads as 1 in that same
 * render, so the list never fetches the new filters with the old page.
 */
export function usePage(key) {
  const [state, setState] = useState({ key, page: 1 });
  const page = state.key === key ? state.page : 1;
  const setPage = useCallback((n) => setState({ key, page: n }), [key]);
  return [page, setPage];
}

export default useApi;
