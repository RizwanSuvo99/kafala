import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ write: vi.fn(), save: vi.fn(), pdf: null, blob: vi.fn() }));
vi.mock('write-excel-file/browser', () => ({ default: (...a) => mocks.write(...a) }));
vi.mock('@/lib/save', () => ({ saveFile: (...a) => mocks.save(...a) }));
vi.mock('@/lib/api', () => ({ api: { blob: (...a) => mocks.blob(...a) } }));
vi.mock('jspdf', () => ({
  jsPDF: class {
    constructor() { mocks.pdf = this; this.calls = []; }
    setFontSize() {} text(...a) { this.calls.push(['text', ...a]); }
    addImage(...a) { this.calls.push(['addImage', ...a]); }
    output() { return new Blob(['pdf']); }
  },
}));
vi.mock('jspdf-autotable', () => ({ default: vi.fn() }));

const { exportExcel, exportPdf, exportProfilePdf } = await import('@/lib/export');

const plan = (paid) => ({ amount: 12000, months: 2, final: 6000, paid, remaining: 12000 - paid, schedule: [{ n: 1, amount: 6000, covered: paid, status: 'Part paid' }] });
const worker = (n, extra = {}) => ({
  id: `7d1c1f9e-0000-4000-8000-00000000000${n}`, code: `W0${n}`, name: `Worker ${n}`, nationality: 'BD', age: 30, gender: 'Male', passport: 'P1', iqama: '1', iqamaExpiry: '2027-01-01',
  mobile: '05', location: 'Riyadh', homeAddress: 'x', employer: 'A', previousEmployer: 'B', homeEmployer: 'C', jobTitle: 'Driver', employmentStatus: 'Active', kafalaStatus: 'Active',
  transferDate: null, contractStart: '2026-01-01', contractExpiry: '2027-01-01', amount: 12000, record: 'verified', plan: plan(6000), photoUrl: null, ...extra,
});
const payload = () => {
  const [a, b] = [worker(1), worker(2)];
  return {
    company: { name: 'ACME', type: 'Establishment', unifiedNumber: '7001' }, generatedOn: '2026-12-15', workers: [a, b],
    payments: [{ workerId: b.id, worker: { id: b.id, code: 'W02', name: 'Worker 2' }, date: '2026-05-01', amount: 6000, method: 'Cash', reference: null, note: null }],
    expenses: [{ workerId: a.id, worker: { id: a.id, code: 'W01', name: 'Worker 1' }, date: '2026-05-02', category: 'Other expense', amount: 50, status: 'Paid', note: 'n' }],
  };
};

beforeEach(() => { mocks.write.mockReset(); mocks.save.mockReset(); mocks.blob.mockReset(); mocks.write.mockReturnValue({ toBlob: async () => new Blob(['x']) }); });

describe('exportExcel', () => {
  it('writes the three sheets, 27 worker columns, with worker codes as IDs', async () => {
    await exportExcel(payload());
    const sheets = mocks.write.mock.calls[0][0];
    expect(sheets.map((s) => s.sheet)).toEqual(['Workers', 'Payments', 'Company expenses']);
    expect(sheets[0].data[0]).toHaveLength(27);
    expect(sheets[0].data[1][0].value).toBe('W01');
    expect(sheets[0].data[2][0].value).toBe('W02');
    expect(sheets[0].data[0][22].value).toBe('Months');
  });
  it('maps payments and expenses to the worker code and name by workerId uuid', async () => {
    await exportExcel(payload());
    const [, pay, exp] = mocks.write.mock.calls[0][0];
    expect(pay.data[1].slice(0, 3).map((c) => c.value)).toEqual(['2026-05-01', 'W02', 'Worker 2']);
    expect(exp.data[1].slice(0, 3).map((c) => c.value)).toEqual(['2026-05-02', 'W01', 'Worker 1']);
  });
  it('saves workforce-report-<date>.xlsx', async () => {
    await exportExcel(payload());
    expect(mocks.save.mock.calls[0][1]).toMatch(/^workforce-report-\d{4}-\d{2}-\d{2}\.xlsx$/);
  });
});

describe('exportPdf', () => {
  it('saves workers-<date>.pdf using the payload company', async () => {
    await exportPdf(payload());
    expect(mocks.save.mock.calls[0][1]).toMatch(/^workers-\d{4}-\d{2}-\d{2}\.pdf$/);
    expect(mocks.pdf.calls.some((c) => c[1] === 'ACME')).toBe(true);
  });
});

describe('exportProfilePdf', () => {
  it('uses w.plan and the code in the file name, with no photo when none', async () => {
    await exportProfilePdf(worker(1), { company: { name: 'ACME', type: 't', unifiedNumber: '1' } });
    expect(mocks.save.mock.calls[0][1]).toBe('profile-W01.pdf');
    expect(mocks.pdf.calls.some((c) => c[0] === 'addImage')).toBe(false);
    expect(mocks.blob).not.toHaveBeenCalled();
  });
  it('embeds the photo as a data URL fetched through api.blob, never the URL', async () => {
    mocks.blob.mockResolvedValue(new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }));
    await exportProfilePdf(worker(1, { photoUrl: '/api/v1/workers/x/photo?v=1' }), { company: null });
    expect(mocks.blob).toHaveBeenCalledWith('/workers/x/photo?v=1');
    const img = mocks.pdf.calls.find((c) => c[0] === 'addImage');
    expect(img[1]).toMatch(/^data:image\/png;base64,/);
    expect(img[2]).toBe('PNG');
  });
  it('still produces the PDF when the photo cannot be fetched', async () => {
    mocks.blob.mockRejectedValue(new Error('x'));
    await exportProfilePdf(worker(1, { photoUrl: '/api/v1/workers/x/photo' }), { company: null });
    expect(mocks.save).toHaveBeenCalled();
  });
});
