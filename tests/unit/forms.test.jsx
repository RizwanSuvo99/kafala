import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const store = vi.hoisted(() => ({ lang: 'en', notify: null }));
vi.mock('@/components/StoreProvider', async () => {
  const { default: ar } = await import('@/lib/ar');
  const t = (s, vars = {}) => Object.entries(vars).reduce((o, [k, v]) => o.replace(`{${k}}`, v), (store.lang === 'ar' && ar[s]) || s);
  return { COMPANY_NAME_KEY: 'k', useStore: () => ({ t, lang: store.lang, notify: store.notify }), default: ({ children }) => children };
});

const { useForm, Footer } = await import('@/components/forms');
const { Field, Pagination, LoadingState, ErrorState } = await import('@/components/ui');
const { ApiError } = await import('@/lib/api');

const IQAMA = 'Another worker already has this Iqama number.';
const PASSPORT = 'Another worker already has this passport number.';
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };

let api;
function Demo({ asyncDone, validate = () => ({}) }) {
  const f = useForm({ name: '', iqama: '' });
  api = f;
  return (
    <form noValidate onSubmit={f.submit(validate, asyncDone)}>
      <Field label="Worker name" error={f.error('name')}><input {...f.bind('name')} /></Field>
      <Field label="Iqama number" error={f.error('iqama')}><input {...f.bind('iqama')} /></Field>
      <Footer onClose={() => {}} pending={f.pending} />
    </form>
  );
}

store.notify = vi.fn();
afterEach(() => { cleanup(); store.lang = 'en'; store.notify = vi.fn(); });

describe('useForm submit', () => {
  it('calls asyncDone once on a double click and disables Save while pending', async () => {
    const d = deferred();
    const done = vi.fn(() => d.promise);
    render(<Demo asyncDone={done} />);
    const form = screen.getByRole('button', { name: 'Save' }).closest('form');
    fireEvent.submit(form);
    fireEvent.submit(form);
    fireEvent.click(screen.getByRole('button', { name: 'Saving…' }));
    expect(done).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Saving…' }).disabled).toBe(true);
    d.resolve();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save' }).disabled).toBe(false));
  });

  it('keeps typed values when asyncDone rejects and maps field errors', async () => {
    const err = new ApiError({ status: 409, code: 'CONFLICT', message: IQAMA, fields: { iqama: IQAMA } });
    render(<Demo asyncDone={() => Promise.reject(err)} />);
    fireEvent.change(screen.getByLabelText(/Worker name/), { target: { value: 'Rahim' } });
    fireEvent.change(screen.getByLabelText(/Iqama number/), { target: { value: '2123456789' } });
    fireEvent.submit(screen.getByRole('button', { name: 'Save' }).closest('form'));
    expect(await screen.findByText(IQAMA)).toBeTruthy();
    expect(screen.getByLabelText(/Worker name/).value).toBe('Rahim');
    expect(screen.getByLabelText(/Iqama number/).value).toBe('2123456789');
    expect(document.activeElement).toBe(screen.getByLabelText(/Iqama number/));
    expect(screen.getByRole('button', { name: 'Save' }).disabled).toBe(false);
  });

  it('shows the Arabic message under the Iqama input when lang is ar', async () => {
    store.lang = 'ar';
    const err = new ApiError({ status: 409, code: 'CONFLICT', message: IQAMA, fields: { iqama: IQAMA } });
    render(<Demo asyncDone={() => Promise.reject(err)} />);
    fireEvent.submit(screen.getByRole('button', { name: 'حفظ' }).closest('form'));
    const ar = (await import('@/lib/ar')).default;
    expect(ar[IQAMA]).toBeTruthy();
    expect(await screen.findByText(ar[IQAMA])).toBeTruthy();
  });

  it('toasts the message for unknown fields and the network message for status 0', async () => {
    const unknown = new ApiError({ status: 422, code: 'VALIDATION', message: 'Please correct the highlighted fields.', fields: { bogus: 'x' } });
    const { rerender } = render(<Demo asyncDone={() => Promise.reject(unknown)} />);
    fireEvent.submit(screen.getByRole('button', { name: 'Save' }).closest('form'));
    await waitFor(() => expect(store.notify).toHaveBeenCalledWith('Please correct the highlighted fields.'));
    const net = new ApiError({ status: 0, code: 'NETWORK', message: 'Could not reach the server. Check your connection and try again.' });
    rerender(<Demo asyncDone={() => Promise.reject(net)} />);
    fireEvent.submit(screen.getByRole('button', { name: 'Save' }).closest('form'));
    await waitFor(() => expect(store.notify).toHaveBeenCalledWith(net.message));
  });

  it('maps known fields inline and also toasts when some fields are unknown', async () => {
    const err = new ApiError({ status: 422, code: 'VALIDATION', message: 'Please correct the highlighted fields.', fields: { iqama: IQAMA, bogus: 'x' } });
    render(<Demo asyncDone={() => Promise.reject(err)} />);
    fireEvent.submit(screen.getByRole('button', { name: 'Save' }).closest('form'));
    expect(await screen.findByText(IQAMA)).toBeTruthy();
    await waitFor(() => expect(store.notify).toHaveBeenCalledWith('Please correct the highlighted fields.'));
  });

  it('does not toast when every field is known', async () => {
    store.notify = vi.fn();
    const err = new ApiError({ status: 409, code: 'CONFLICT', message: IQAMA, fields: { iqama: IQAMA } });
    render(<Demo asyncDone={() => Promise.reject(err)} />);
    fireEvent.submit(screen.getByRole('button', { name: 'Save' }).closest('form'));
    await screen.findByText(IQAMA);
    expect(store.notify).not.toHaveBeenCalled();
  });

  it('does not set state after unmount', async () => {
    const d = deferred();
    const spy = vi.spyOn(console, 'error');
    const { unmount } = render(<Demo asyncDone={() => d.promise} />);
    fireEvent.submit(screen.getByRole('button', { name: 'Save' }).closest('form'));
    unmount();
    d.resolve();
    await Promise.resolve();
    expect(spy).not.toHaveBeenCalled();
  });

  it('does not call asyncDone when validation fails; sync callers still work', () => {
    const done = vi.fn();
    render(<Demo asyncDone={done} validate={() => ({ name: 'Enter the worker name.' })} />);
    fireEvent.submit(screen.getByRole('button', { name: 'Save' }).closest('form'));
    expect(done).not.toHaveBeenCalled();
    expect(screen.getByText('Enter the worker name.')).toBeTruthy();
  });
});

describe('Pagination and states', () => {
  it('shows Page 2 of 3, pages through, and hides for a single page', () => {
    const onPage = vi.fn();
    const { container, rerender } = render(<Pagination meta={{ page: 2, pageSize: 20, total: 45 }} onPage={onPage} />);
    expect(screen.getByText('Page 2 of 3')).toBeTruthy();
    expect(screen.getByRole('navigation').getAttribute('aria-label')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Previous/ }));
    fireEvent.click(screen.getByRole('button', { name: /Next/ }));
    expect(onPage.mock.calls).toEqual([[1], [3]]);
    rerender(<Pagination meta={{ page: 3, pageSize: 20, total: 45 }} onPage={onPage} />);
    expect(screen.getByRole('button', { name: /Next/ }).disabled).toBe(true);
    rerender(<Pagination meta={{ page: 1, pageSize: 20, total: 20 }} onPage={onPage} />);
    expect(container.innerHTML).toBe('');
  });

  it('translates pagination in Arabic', () => {
    store.lang = 'ar';
    render(<Pagination meta={{ page: 2, pageSize: 20, total: 45 }} onPage={() => {}} />);
    expect(screen.getByText('الصفحة 2 من 3')).toBeTruthy();
  });

  it('LoadingState and ErrorState', () => {
    const retry = vi.fn();
    render(<><LoadingState /><ErrorState error={new ApiError({ status: 500, code: 'X', message: 'Something went wrong. Please try again.' })} onRetry={retry} /></>);
    expect(screen.getByText('Loading records…')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('Something went wrong. Please try again.');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalled();
  });
});
