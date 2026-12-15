import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { useApi } from '@/lib/useApi.js';

const json = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

afterEach(() => vi.unstubAllGlobals());

describe('useApi', () => {
  it('loads data and meta', async () => {
    const fetchMock = vi.fn().mockResolvedValue(json(200, { data: [1, 2], meta: { total: 2 } }));
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderHook(() => useApi('/workers', { page: 1 }));

    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.data).toEqual([1, 2]);
    expect(result.current.meta).toEqual({ total: 2 });
    expect(result.current.error).toBeNull();
    expect(String(fetchMock.mock.calls[0][0])).toBe('/api/v1/workers?page=1');
  });

  it('a null path skips the fetch', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderHook(() => useApi(null));

    expect(result.current.loading).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('exposes the ApiError and reload refetches', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(json(500, { error: { status: 500, code: 'INTERNAL', message: 'Something went wrong.' } }))
      .mockResolvedValueOnce(json(200, { data: 'ok' }));
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderHook(() => useApi('/dashboard'));
    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.error.status).toBe(500);

    act(() => result.current.reload());
    await waitFor(() => expect(result.current.data).toBe('ok'));
    expect(result.current.error).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('params with the same content in a new object do not refetch; changed params abort the old fetch', async () => {
    const signals = [];
    const fetchMock = vi.fn().mockImplementation((url, init) => {
      signals.push(init.signal);
      return new Promise((resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        setTimeout(() => resolve(json(200, { data: String(url) })), 20);
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const { result, rerender } = renderHook(({ p }) => useApi('/workers', p), {
      initialProps: { p: { b: 1, a: 2 } },
    });
    rerender({ p: { a: 2, b: 1 } }); // same params, different key order
    expect(fetchMock).toHaveBeenCalledTimes(1);

    rerender({ p: { a: 3, b: 1 } });
    expect(signals[0].aborted).toBe(true);
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.data).toBe('/api/v1/workers?a=3&b=1');
    expect(result.current.error).toBeNull();
  });

  it('aborts the fetch on unmount', () => {
    let signal;
    vi.stubGlobal('fetch', vi.fn().mockImplementation((url, init) => {
      signal = init.signal;
      return new Promise(() => {});
    }));

    const { unmount } = renderHook(() => useApi('/workers'));
    unmount();

    expect(signal.aborted).toBe(true);
  });
});
