import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('@/components/StoreProvider', () => ({
  useStore: () => ({ t: (s) => s, lang: 'en', money: (v) => `SAR ${v}` }),
  default: ({ children }) => children,
}));
const { MonthlyChart, NationalityChart, StatusChart, ProgressChart } = await import('@/components/charts');

afterEach(cleanup);
const series = Array.from({ length: 12 }, (_, i) => ({ month: `2026-${String(i + 1).padStart(2, '0')}`, value: (i + 1) * 100, projected: i >= 8 }));

describe('charts from props', () => {
  it('MonthlyChart renders one button per month and highlights the last recorded month', () => {
    render(<MonthlyChart series={series} />);
    expect(screen.getAllByRole('button')).toHaveLength(12);
    const live = document.querySelector('[aria-live="polite"]');
    expect(live.textContent).toContain('SAR 800');
    expect(live.textContent).toContain('August 2026');
    expect(live.textContent).toContain('Recorded');
    fireEvent.mouseEnter(screen.getAllByRole('button')[10]);
    expect(live.textContent).toContain('Projected');
  });

  it('MonthlyChart copes with an empty series', () => {
    render(<MonthlyChart series={[]} />);
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('Nationality and status charts show the counts', () => {
    render(<><NationalityChart counts={{ BD: 3, PK: 2, IN: 1 }} /><StatusChart counts={{ Active: 4, Pending: 1, Expired: 0, Completed: 2 }} /></>);
    expect(screen.getByTitle('Bangladesh: 3')).toBeTruthy();
    expect(screen.getByTitle('Completed: 2')).toBeTruthy();
  });

  it('ProgressChart shows pct, paid and amount', () => {
    render(<ProgressChart rows={[{ key: 'all', amount: 1000, paid: 250, remaining: 750, pct: 25 }, { key: 'BD', amount: 0, paid: 0, remaining: 0, pct: 0 }]} />);
    expect(screen.getByText(/25% · SAR 250 \/ SAR 1000/)).toBeTruthy();
    expect(screen.getByText(/0% · SAR 0 \/ SAR 0/)).toBeTruthy();
  });
});
