'use client';
import { useCallback, useLayoutEffect, useRef } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';

/**
 * List filters kept in the URL query string.
 *
 * Returns `{ sp, setParams }`: `sp` is the current URLSearchParams (each page whitelists the values it reads), and
 * `setParams(patch)` merges `patch` into the query with `router.replace(…, { scroll: false })`:
 * - '', null, undefined, false, page 1 and any value equal to `defaults[key]` remove the key; true is written as '1';
 * - any change that does not set `page` goes back to page 1 in the same update.
 *
 * router.replace is a transition, so the URL (and `sp`) catch up only after the call returns. A second change made
 * before then must build on the first one's result, not on the stale URL, or the first change is lost. The query
 * strings written but not yet seen in the URL are kept in a ref that is only touched in event handlers and in a
 * layout effect, never during render.
 *
 * Callers must render inside a <Suspense> boundary (useSearchParams in the App Router).
 */
export function useUrlParams(defaults) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const current = sp.toString();

  const url = useRef(current); // the query string last committed to the URL
  const pending = useRef([]); // query strings written by setParams that the URL has not shown yet, oldest first
  const defaultsRef = useRef(defaults);

  useLayoutEffect(() => {
    defaultsRef.current = defaults;
  });

  useLayoutEffect(() => {
    url.current = current;
    // One of ours landed: it and everything older are done. Anything else (back/forward, a link) wins outright.
    const i = pending.current.indexOf(current);
    pending.current = i === -1 ? [] : pending.current.slice(i + 1);
  }, [current]);

  const setParams = useCallback((patch) => {
    const base = pending.current.length ? pending.current[pending.current.length - 1] : url.current;
    const next = new URLSearchParams(base);
    if (!('page' in patch)) next.delete('page');
    const dflt = defaultsRef.current ?? {};
    for (const [k, v] of Object.entries(patch)) {
      if (v === '' || v == null || v === false || (k === 'page' && Number(v) === 1) || (Object.hasOwn(dflt, k) && v === dflt[k])) next.delete(k);
      else next.set(k, v === true ? '1' : String(v));
    }
    const s = next.toString();
    // Nothing to wait for when the query is unchanged (no URL change will come to clear it).
    if (s !== base) pending.current = [...pending.current, s];
    router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false });
  }, [router, pathname]);

  return { sp, setParams };
}

export default useUrlParams;
