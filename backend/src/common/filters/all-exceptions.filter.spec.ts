import { BadRequestException, NotFoundException } from '@nestjs/common';
import { AllExceptionsFilter } from './all-exceptions.filter.js';

function run(exception: unknown) {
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
const prismaError = (code: string, meta?: unknown) =>
  Object.assign(new Error('prisma'), {
    name: 'PrismaClientKnownRequestError',
    code,
    meta,
  });

describe('AllExceptionsFilter', () => {
  it('passes HttpException status and fields through', () => {
    const r = run(
      new BadRequestException({ message: 'Bad', fields: { name: 'Required' } }),
    );
    expect(r.status).toBe(400);
    expect(r.body).toEqual({
      error: {
        status: 400,
        code: 'BAD_REQUEST',
        message: 'Bad',
        fields: { name: 'Required' },
      },
    });
  });
  it('maps 404', () => {
    expect(run(new NotFoundException()).body.error.code).toBe('NOT_FOUND');
  });
  // Exact meta shape produced by Prisma 7.10 + @prisma/adapter-pg for the partial unique indexes
  // (captured from a real violation in test/schema.e2e-spec.ts).
  const adapterMeta = (index: string) => ({
    driverAdapterError: {
      name: 'DriverAdapterError',
      cause: {
        originalCode: '23505',
        originalMessage: `duplicate key value violates unique constraint "${index}"`,
        kind: 'UniqueConstraintViolation',
        constraint: { index },
        table: 'workers',
      },
    },
    modelName: 'Worker',
  });
  const IQAMA = 'Another worker already has this Iqama number.';
  const PASSPORT = 'Another worker already has this passport number.';

  it('maps P2002 on workers_iqama_active_key / workers_passport_active_key (adapter-pg meta) to field errors', () => {
    const i = run(
      prismaError('P2002', adapterMeta('workers_iqama_active_key')),
    );
    expect(i.status).toBe(409);
    expect(i.body).toEqual({
      error: {
        status: 409,
        code: 'CONFLICT',
        message: IQAMA,
        fields: { iqama: IQAMA },
      },
    });
    const p = run(
      prismaError('P2002', adapterMeta('workers_passport_active_key')),
    );
    expect(p.body.error.fields).toEqual({ passport: PASSPORT });
  });
  it('also understands the classic meta.target form', () => {
    expect(
      run(prismaError('P2002', { target: 'workers_iqama_active_key' })).body
        .error.fields,
    ).toEqual({ iqama: IQAMA });
    expect(
      run(prismaError('P2002', { target: ['workers_passport_active_key'] }))
        .body.error.fields,
    ).toEqual({ passport: PASSPORT });
  });
  it('maps a raw pg 23505 (e.g. from $executeRaw, P2010) on those indexes to the same field errors', () => {
    const raw = prismaError('P2010', {
      driverAdapterError: {
        cause: {
          originalCode: '23505',
          constraint: { index: 'workers_iqama_active_key' },
        },
      },
    });
    expect(run(raw).status).toBe(409);
    expect(run(raw).body.error.fields).toEqual({ iqama: IQAMA });
    const pg = Object.assign(new Error('duplicate key'), {
      code: '23505',
      constraint: 'workers_passport_active_key',
    });
    expect(run(pg).body.error.fields).toEqual({ passport: PASSPORT });
  });
  it('does not guess from column names in unrelated unique constraints', () => {
    // e.g. a future table with a "passport" column must not be reported as the worker passport field
    const r = run(prismaError('P2002', adapterMeta('visa_passport_key')));
    expect(r.status).toBe(409);
    expect(r.body.error.fields).toBeUndefined();
  });
  it('maps other P2002 to Already exists.', () => {
    const r = run(prismaError('P2002', { target: ['x'] }));
    expect(r.body.error.message).toBe('Already exists.');
    expect(r.body.error.fields).toBeUndefined();
  });
  it('maps P2025 to 404', () => {
    const r = run(prismaError('P2025'));
    expect([r.status, r.body.error.message]).toEqual([404, 'Not found.']);
  });
  it('hides unknown errors behind a generic 500', () => {
    const r = run(new Error('secret db detail'));
    expect(r.status).toBe(500);
    expect(JSON.stringify(r.body)).not.toContain('secret');
    expect(r.body.error.message).toBe(
      'Something went wrong. Please try again.',
    );
  });
});
