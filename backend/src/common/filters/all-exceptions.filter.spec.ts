import { BadRequestException, NotFoundException } from '@nestjs/common';
import { AllExceptionsFilter } from './all-exceptions.filter.js';

function run(exception: unknown) {
  const json = vi.fn();
  const status = vi.fn(() => ({ json }));
  const host = { switchToHttp: () => ({ getResponse: () => ({ status }) }) } as never;
  new AllExceptionsFilter().catch(exception, host);
  return { status: status.mock.calls[0][0] as number, body: json.mock.calls[0][0] };
}
const prismaError = (code: string, meta?: unknown) =>
  Object.assign(new Error('prisma'), { name: 'PrismaClientKnownRequestError', code, meta });

describe('AllExceptionsFilter', () => {
  it('passes HttpException status and fields through', () => {
    const r = run(new BadRequestException({ message: 'Bad', fields: { name: 'Required' } }));
    expect(r.status).toBe(400);
    expect(r.body).toEqual({ error: { status: 400, code: 'BAD_REQUEST', message: 'Bad', fields: { name: 'Required' } } });
  });
  it('maps 404', () => {
    expect(run(new NotFoundException()).body.error.code).toBe('NOT_FOUND');
  });
  it('maps P2002 on passport and iqama indexes to field messages', () => {
    const p = run(prismaError('P2002', { target: ['workers_passport_number_key'] }));
    expect(p.status).toBe(409);
    expect(p.body.error.fields).toEqual({ passportNumber: 'Another worker already has this passport number.' });
    const i = run(prismaError('P2002', { driverAdapterError: { cause: { constraint: { index: 'workers_iqama_number_key' } } } }));
    expect(i.body.error.fields).toEqual({ iqamaNumber: 'Another worker already has this Iqama number.' });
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
    expect(r.body.error.message).toBe('Something went wrong. Please try again.');
  });
});
