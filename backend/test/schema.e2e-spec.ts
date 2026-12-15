import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { createTestPrisma, resetDb } from './helpers/db.js';

/** Resolves to the error a promise rejects with (fails the test if it resolves). */
async function failure(
  promise: Promise<unknown>,
): Promise<Error & { code?: string; meta?: unknown }> {
  try {
    await promise;
  } catch (e) {
    return e as Error & { code?: string; meta?: unknown };
  }
  throw new Error(
    'Expected the database to reject this write, but it succeeded.',
  );
}
/** Everything the error says about itself, for asserting on constraint names. */
const describe_ = (e: Error & { code?: string; meta?: unknown }) =>
  [e.code, e.message, JSON.stringify(e.meta ?? {})].join(' ');

/** Runs an error through the global exception filter and returns the HTTP status + body. */
function throughFilter(exception: unknown) {
  const json = vi.fn();
  const status = vi.fn((_code: number) => ({ json }));
  const host = {
    switchToHttp: () => ({ getResponse: () => ({ status }) }),
  } as never;
  new AllExceptionsFilter().catch(exception, host);
  return {
    status: status.mock.calls[0][0] as number,
    body: json.mock.calls[0][0],
  };
}

let seq = 0;
function workerData(overrides: Record<string, unknown> = {}) {
  seq += 1;
  return {
    name: `Test Worker ${seq}`,
    nationalityCode: 'BD',
    age: 30,
    gender: 'Male' as const,
    passport: `AB${String(1000000 + seq)}`,
    iqama: `2${String(100000000 + seq)}`,
    iqamaExpiry: new Date('2027-08-14'),
    mobile: '+966512345678',
    location: 'Riyadh',
    homeAddress: 'Sample address, Dhaka',
    employer: 'Sample Employer',
    jobTitle: 'Welder',
    employmentStatus: 'Active' as const,
    kafalaStatus: 'Active' as const,
    contractStart: new Date('2026-01-01'),
    contractExpiry: new Date('2028-01-01'),
    amount: '30000.00',
    recordStatus: 'entered' as const,
    ...overrides,
  };
}

describe('database schema (e2e, kafala_test)', () => {
  let prisma: PrismaClient;

  beforeAll(() => {
    prisma = createTestPrisma();
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });
  beforeEach(async () => {
    await resetDb(prisma);
    await prisma.nationality.create({
      data: {
        code: 'BD',
        label: 'Bangladesh',
        adjective: 'Bangladeshi',
        slug: 'bangladesh',
        sortOrder: 1,
      },
    });
  });

  it('generates never-reused codes from sequences (W01, P000001, X000001)', async () => {
    const w1 = await prisma.worker.create({ data: workerData() });
    const w2 = await prisma.worker.create({ data: workerData() });
    expect([w1.code, w2.code]).toEqual(['W01', 'W02']);
    const p = await prisma.payment.create({
      data: {
        workerId: w1.id,
        amount: '6000.00',
        paidOn: new Date('2026-12-05'),
        method: 'BankTransfer',
      },
    });
    expect(p.code).toBe('P000001');
    const x = await prisma.expense.create({
      data: {
        workerId: w1.id,
        category: 'IqamaRenewal',
        amount: '650.00',
        incurredOn: new Date('2026-12-05'),
        status: 'Paid',
      },
    });
    expect(x.code).toBe('X000001');
  });

  it('pads worker codes to at least 2 digits and grows past 99', async () => {
    await prisma.$executeRawUnsafe(`SELECT setval('worker_code_seq', 122)`);
    const w = await prisma.worker.create({ data: workerData() });
    expect(w.code).toBe('W123');
  });

  it('rejects two non-archived workers with the same Iqama (P2002) and archiving frees the slot', async () => {
    const first = await prisma.worker.create({
      data: workerData({ iqama: '2123456789' }),
    });
    const err = await failure(
      prisma.worker.create({ data: workerData({ iqama: '2123456789' }) }),
    );
    expect(err.code).toBe('P2002');
    expect(describe_(err)).toContain('workers_iqama_active_key');

    await prisma.worker.update({
      where: { id: first.id },
      data: { archivedAt: new Date() },
    });
    await expect(
      prisma.worker.create({ data: workerData({ iqama: '2123456789' }) }),
    ).resolves.toBeTruthy();
  });

  it('checks passport uniqueness case-insensitively among non-archived workers', async () => {
    await prisma.worker.create({ data: workerData({ passport: 'AB1234567' }) });
    const err = await failure(
      prisma.worker.create({ data: workerData({ passport: 'ab1234567' }) }),
    );
    expect(err.code).toBe('P2002');
    expect(describe_(err)).toContain('workers_passport_active_key');
  });

  it('maps real duplicate Iqama / passport violations to 409 field errors via the exception filter', async () => {
    await prisma.worker.create({
      data: workerData({ iqama: '2999999999', passport: 'ZZ0000001' }),
    });

    const iq = throughFilter(
      await failure(
        prisma.worker.create({ data: workerData({ iqama: '2999999999' }) }),
      ),
    );
    expect(iq.status).toBe(409);
    expect(iq.body.error.fields).toEqual({
      iqama: 'Another worker already has this Iqama number.',
    });

    const pp = throughFilter(
      await failure(
        prisma.worker.create({ data: workerData({ passport: 'zz0000001' }) }),
      ),
    );
    expect(pp.status).toBe(409);
    expect(pp.body.error.fields).toEqual({
      passport: 'Another worker already has this passport number.',
    });
  });

  it('rejects age 17 with a CHECK constraint', async () => {
    const err = await failure(
      prisma.worker.create({ data: workerData({ age: 17 }) }),
    );
    expect(describe_(err)).toContain('workers_age_check');
  });

  it('requires a transfer date when the Kafala status is Completed', async () => {
    const err = await failure(
      prisma.worker.create({
        data: workerData({ kafalaStatus: 'Completed', transferDate: null }),
      }),
    );
    expect(describe_(err)).toContain('workers_transfer_date_check');
    await expect(
      prisma.worker.create({
        data: workerData({
          kafalaStatus: 'Completed',
          transferDate: new Date('2026-06-01'),
        }),
      }),
    ).resolves.toBeTruthy();
  });

  it('requires contract expiry to be after contract start', async () => {
    const same = await failure(
      prisma.worker.create({
        data: workerData({
          contractStart: new Date('2026-01-01'),
          contractExpiry: new Date('2026-01-01'),
        }),
      }),
    );
    expect(describe_(same)).toContain('workers_contract_dates_check');
    const before = await failure(
      prisma.worker.create({
        data: workerData({
          contractStart: new Date('2026-01-01'),
          contractExpiry: new Date('2025-12-31'),
        }),
      }),
    );
    expect(describe_(before)).toContain('workers_contract_dates_check');
  });

  it('rejects a payment of 0 with a CHECK constraint', async () => {
    const w = await prisma.worker.create({ data: workerData() });
    const err = await failure(
      prisma.payment.create({
        data: {
          workerId: w.id,
          amount: '0',
          paidOn: new Date('2026-12-05'),
          method: 'Cash',
        },
      }),
    );
    expect(describe_(err)).toContain('payments_amount_check');
  });

  it('refuses to delete a worker that has payments (RESTRICT)', async () => {
    const w = await prisma.worker.create({ data: workerData() });
    await prisma.payment.create({
      data: {
        workerId: w.id,
        amount: '6000',
        paidOn: new Date('2026-12-05'),
        method: 'SADAD',
      },
    });
    await failure(prisma.worker.delete({ where: { id: w.id } }));
    expect(await prisma.worker.count()).toBe(1);
  });

  describe('date columns in a far-east client time zone', () => {
    const originalTz = process.env.TZ;
    beforeAll(() => {
      process.env.TZ = 'Pacific/Kiritimati'; // UTC+14
    });
    afterAll(() => {
      if (originalTz === undefined) delete process.env.TZ;
      else process.env.TZ = originalTz;
    });

    it("round-trips '2026-12-05' unchanged", async () => {
      expect(new Date(2026, 11, 5).getTimezoneOffset()).toBe(-14 * 60); // TZ really applied
      const w = await prisma.worker.create({
        data: workerData({ iqamaExpiry: new Date('2026-12-05') }),
      });
      const [raw] = await prisma.$queryRaw<
        { d: string }[]
      >`SELECT iqama_expiry::text AS d FROM workers WHERE id = ${w.id}::uuid`;
      expect(raw.d).toBe('2026-12-05');
      const back = await prisma.worker.findUniqueOrThrow({
        where: { id: w.id },
      });
      expect(back.iqamaExpiry.toISOString().slice(0, 10)).toBe('2026-12-05');

      const p = await prisma.payment.create({
        data: {
          workerId: w.id,
          amount: '6000',
          paidOn: new Date('2026-12-05'),
          method: 'Cheque',
        },
      });
      const [rawP] = await prisma.$queryRaw<
        { d: string }[]
      >`SELECT paid_on::text AS d FROM payments WHERE id = ${p.id}::uuid`;
      expect(rawP.d).toBe('2026-12-05');
    });
  });
});
