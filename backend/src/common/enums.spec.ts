import { fromWire, toWire, WIRE } from './enums.js';

describe('wire <-> Prisma enum maps', () => {
  it('maps payment methods both ways', () => {
    expect(toWire.method('BankTransfer')).toBe('Bank transfer');
    expect(fromWire.method('Bank transfer')).toBe('BankTransfer');
    expect(fromWire.method('SADAD')).toBe('SADAD');
  });

  it('maps expense categories both ways', () => {
    expect(toWire.category('GovernmentFee')).toBe('Government fee');
    expect(toWire.category('Other')).toBe('Other expense');
    expect(fromWire.category('Medical insurance')).toBe('MedicalInsurance');
    expect(fromWire.category('Iqama renewal')).toBe('IqamaRenewal');
    expect(fromWire.category('Work permit')).toBe('WorkPermit');
  });

  it('maps statuses, gender and record status (identical strings)', () => {
    expect(toWire.kafalaStatus('Completed')).toBe('Completed');
    expect(fromWire.employmentStatus('Expired')).toBe('Expired');
    expect(fromWire.gender('Female')).toBe('Female');
    expect(toWire.record('verified')).toBe('verified');
    expect(fromWire.expenseStatus('Planned')).toBe('Planned');
  });

  it('round-trips every wire value and exposes the lists the frontend uses', () => {
    for (const key of Object.keys(WIRE) as (keyof typeof WIRE)[]) {
      for (const w of WIRE[key]) {
        const there = (fromWire[key] as (v: string) => string)(w);
        expect((toWire[key] as (v: string) => string)(there)).toBe(w);
      }
    }
    expect(WIRE.method).toEqual(['Bank transfer', 'SADAD', 'Cheque', 'Cash']);
    expect(WIRE.kafalaStatus).toEqual([
      'Active',
      'Pending',
      'Expired',
      'Completed',
    ]);
  });

  it('throws on unknown values instead of passing them through', () => {
    expect(() => fromWire.method('Bitcoin')).toThrow(/Unknown method/);
    expect(() => toWire.category('Nope' as never)).toThrow(/Unknown category/);
  });
});
