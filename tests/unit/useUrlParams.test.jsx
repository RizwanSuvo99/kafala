import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, renderHook } from '@testing-library/react';
import { StrictMode } from 'react';

// A tiny URL store. With `defer`, router.replace applies the new URL later, like Next's transition does.
const url = vi.hoisted(() => ({ search: '', subs: new Set(), parsed: null, defer: false, timers: [], replace: null }));
vi.mock('next/navigation', async () => {
  const React = await import('react');
  const get = () => {
    if (!url.parsed || url.parsed.s !== url.search) url.parsed = { s: url.search, p: new URLSearchParams(url.search) };
    return url.parsed.p;
  };
  const replace = (to, opts) => {
    url.replace(to, opts);
    const apply = () => { url.search = to.includes('?') ? to.split('?')[1] : ''; url.subs.forEach((f) => f()); };
    if (url.defer) url.timers.push(apply); else apply();
  };
  return {
    usePathname: () => '/list',
    useRouter: () => ({ push: () => {}, replace }),
    useSearchParams: () => React.useSyncExternalStore((f) => { url.subs.add(f); return () => url.subs.delete(f); }, get, get),
  };
});

const { useUrlParams } = await import('@/lib/useUrlParams');

/** Applies the deferred URL updates, oldest first (or only the first `n`). */
const flush = (n = Infinity) => act(() => { url.timers.splice(0, n).forEach((f) => f()); });
const query = () => Object.fromEntries(new URLSearchParams(url.search));

beforeEach(() => {
  url.search = '';
  url.parsed = null;
  url.defer = false;
  url.timers = [];
  url.replace = vi.fn();
});
afterEach(cleanup);

describe('useUrlParams', () => {
  it('two quick changes before the URL updates both survive', () => {
    url.search = 'page=3';
    url.defer = true;
    const { result } = renderHook(() => useUrlParams());
    act(() => { result.current.setParams({ from: '2026-12-01' }); });
    act(() => { result.current.setParams({ to: '2026-12-14' }); });
    flush();
    expect(query()).toEqual({ from: '2026-12-01', to: '2026-12-14' });
  });

  it('two changes in the same tick (no render in between) both survive', () => {
    url.defer = true;
    const { result } = renderHook(() => useUrlParams());
    act(() => {
      result.current.setParams({ q: 'ali' });
      result.current.setParams({ kafalaStatus: 'Active' });
    });
    flush();
    expect(query()).toEqual({ q: 'ali', kafalaStatus: 'Active' });
  });

  it('a third change made after only the first URL update has landed keeps all three', () => {
    url.defer = true;
    const { result } = renderHook(() => useUrlParams());
    act(() => { result.current.setParams({ a: '1' }); });
    act(() => { result.current.setParams({ b: '2' }); });
    flush(1); // the URL now shows only a=1; b=2 is still in flight
    act(() => { result.current.setParams({ c: '3' }); });
    flush();
    expect(query()).toEqual({ a: '1', b: '2', c: '3' });
  });

  it('any change other than the page resets the page in the same update; a page change keeps the filters', () => {
    url.search = 'q=ali&page=4';
    const { result } = renderHook(() => useUrlParams());
    act(() => { result.current.setParams({ page: 2 }); });
    expect(query()).toEqual({ q: 'ali', page: '2' });
    act(() => { result.current.setParams({ kafalaStatus: 'Expired' }); });
    expect(query()).toEqual({ q: 'ali', kafalaStatus: 'Expired' });
    expect(url.replace).toHaveBeenCalledTimes(2); // one replace per change: no separate page reset
  });

  it('drops empty, false, page 1 and default values; true is written as 1', () => {
    url.search = 'q=x&sort=code&page=2';
    const { result } = renderHook(() => useUrlParams({ sort: 'name' }));
    act(() => { result.current.setParams({ archived: true }); });
    expect(query()).toEqual({ q: 'x', sort: 'code', archived: '1' });
    act(() => { result.current.setParams({ q: '', sort: 'name', archived: false, missing: null }); });
    expect(url.search).toBe('');
    act(() => { result.current.setParams({ page: 1 }); });
    expect(url.search).toBe('');
  });

  it('uses router.replace with scroll: false, and the bare path when no params are left', () => {
    url.search = 'q=x';
    const { result } = renderHook(() => useUrlParams());
    act(() => { result.current.setParams({ q: 'y' }); });
    expect(url.replace).toHaveBeenLastCalledWith('/list?q=y', { scroll: false });
    act(() => { result.current.setParams({ q: '' }); });
    expect(url.replace).toHaveBeenLastCalledWith('/list', { scroll: false });
  });

  it('returns the current search params, and builds on a URL changed from outside (back / forward)', () => {
    const { result } = renderHook(() => useUrlParams());
    act(() => { url.search = 'method=Cash'; url.subs.forEach((f) => f()); });
    expect(result.current.sp.get('method')).toBe('Cash');
    act(() => { result.current.setParams({ from: '2026-01-01' }); });
    expect(query()).toEqual({ method: 'Cash', from: '2026-01-01' });
  });

  it('an unchanged query is not left pending: a later outside URL change is built on', () => {
    url.search = 'q=x';
    const { result } = renderHook(() => useUrlParams());
    act(() => { result.current.setParams({ q: 'x' }); }); // same query: no URL change will follow
    act(() => { url.search = 'method=Cash'; url.subs.forEach((f) => f()); });
    act(() => { result.current.setParams({ from: '2026-01-01' }); });
    expect(query()).toEqual({ method: 'Cash', from: '2026-01-01' });
  });

  it('reverting to the current URL while a change is in flight still ends on the reverted query', () => {
    url.search = 'q=x';
    url.defer = true;
    const { result } = renderHook(() => useUrlParams());
    act(() => { result.current.setParams({ q: 'y' }); });
    act(() => { result.current.setParams({ q: 'x' }); });
    act(() => { result.current.setParams({ method: 'Cash' }); });
    flush();
    expect(query()).toEqual({ q: 'x', method: 'Cash' });
  });

  it('works under StrictMode (no state kept in render)', () => {
    url.defer = true;
    let api;
    function Probe() { api = useUrlParams(); return null; }
    render(<StrictMode><Probe /></StrictMode>);
    act(() => { api.setParams({ a: '1' }); });
    act(() => { api.setParams({ b: '2' }); });
    flush();
    expect(query()).toEqual({ a: '1', b: '2' });
  });
});
