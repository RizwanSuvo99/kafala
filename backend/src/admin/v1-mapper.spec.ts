import { mapV1 } from './v1-mapper.js';

describe('mapV1', () => {
  const v1 = {
    version: 1 as const,
    workers: [{ id: 'W07', name: 'A', photo: '', record: 'sample', amount: 100 }, { id: 'W08', name: 'B', photo: 'data:image/png;base64,AA==' }],
    payments: [
      { id: 'P-W07-1', workerId: 'W07', amount: 10, method: 'SADAD', note: 'kept' },
      { id: 'P-x', workerId: 'W07', amount: 5, method: 'Cash', note: '  ' },
    ],
    expenses: [{ id: 'X1', workerId: 'W08', category: 'Other expense', amount: 3, status: 'Planned' }],
  };

  it('renames ids to codes, keeps wire strings, fills v2-only fields', () => {
    const out = mapV1(v1);
    expect(out.version).toBe(1);
    expect(out.workers[0]).toEqual({ code: 'W07', name: 'A', photo: null, record: 'sample', amount: 100, verifiedAt: null, archivedAt: null });
    expect(out.workers[1]).toMatchObject({ code: 'W08', record: 'entered', photo: 'data:image/png;base64,AA==' });
    expect(out.payments[0]).toEqual({ workerId: 'W07', amount: 10, method: 'SADAD', note: 'kept', voidedAt: null, voidReason: null });
    expect(out.expenses[0]).toEqual({ workerId: 'W08', category: 'Other expense', amount: 3, status: 'Planned', note: 'v1 id: X1', deletedAt: null });
  });

  it('puts the old id into the note only when the note is empty', () => {
    expect((mapV1(v1).payments[1] as { note: string }).note).toBe('v1 id: P-x');
  });

  it('leaves non-object entries for the validator to report', () => {
    expect(mapV1({ ...v1, workers: [42] }).workers).toEqual([42]);
  });
});
