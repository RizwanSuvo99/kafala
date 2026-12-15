import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('next/navigation', () => ({
  usePathname: () => '/nationality/pakistan',
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ code: 'pakistan' }),
  notFound: () => { throw new Error('NOT_FOUND'); },
}));
vi.mock('next/link', async () => {
  const React = await import('react');
  return { default: ({ href, children, ...p }) => React.createElement('a', { href, ...p }, children) };
});

const { default: StoreProvider } = await import('@/components/StoreProvider');
const { default: ByNationality } = await import('@/app/nationality/[code]/page');
const { clearSession } = await import('@/lib/api');

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const USER = { id: 'u1', email: 'a@b.c', fullName: 'Amal', role: 'admin', mustChangePassword: false, language: 'en', permissions: ['workers:read'] };
const NATIONALITIES = [{ code: 'PK', label: 'Pakistan', adjective: 'Pakistani', slug: 'pakistan' }];

beforeEach(() => localStorage.clear());
afterEach(() => { cleanup(); clearSession(); vi.unstubAllGlobals(); });

describe('reference data errors', () => {
  it('nationalities load fails -> ErrorState; Try again succeeds -> the page renders', async () => {
    let nationalityCalls = 0;
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      const u = String(url);
      if (u.endsWith('/auth/refresh')) return json(200, { data: { accessToken: 'tok', user: USER } });
      if (u.endsWith('/settings')) return json(200, { data: { installmentAmount: 6000 } });
      if (u.endsWith('/company')) return json(200, { data: { name: 'ACME' } });
      if (u.endsWith('/nationalities')) {
        nationalityCalls += 1;
        return nationalityCalls === 1
          ? json(500, { error: { status: 500, code: 'INTERNAL', message: 'Something went wrong. Please try again.' } })
          : json(200, { data: NATIONALITIES });
      }
      if (u.includes('/workers')) return json(200, { data: [], meta: { page: 1, pageSize: 12, total: 0, sort: 'code' } });
      return json(404, { error: { status: 404, code: 'NOT_FOUND', message: 'Not found.' } });
    }));
    render(<StoreProvider><ByNationality /></StoreProvider>);
    expect((await screen.findByRole('alert')).textContent).toContain('Something went wrong. Please try again.');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: 'Pakistani Workers' })).toBeTruthy();
    expect(nationalityCalls).toBe(2);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
