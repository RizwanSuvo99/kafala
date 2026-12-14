import { BadRequestException } from '@nestjs/common';
import { todayIn } from './dates.js';
import { ok, paginated } from './envelope.js';
import { ListQueryDto, parseSort } from './dto/list-query.dto.js';
import { validateEnv } from '../config/env.js';

describe('todayIn', () => {
  it('uses the target time zone, not UTC', () => {
    const instant = new Date('2026-12-05T22:30:00Z'); // 01:30 on the 6th in Riyadh
    expect(todayIn('Asia/Riyadh', instant)).toBe('2026-12-06');
    expect(todayIn('UTC', instant)).toBe('2026-12-05');
  });
});

describe('envelope', () => {
  it('ok wraps data, with optional meta', () => {
    expect(ok(1)).toEqual({ data: 1 });
    expect(ok(1, { a: 2 })).toEqual({ data: 1, meta: { a: 2 } });
  });
  it('paginated builds list meta', () => {
    const q = Object.assign(new ListQueryDto(), { page: 2, pageSize: 10, sort: '-name' });
    expect(paginated(['a'], 11, q)).toEqual({ data: ['a'], meta: { page: 2, pageSize: 10, total: 11, sort: '-name' } });
  });
});

describe('parseSort', () => {
  const allowed = { name: 'fullName', createdAt: 'createdAt' };
  it('maps asc, desc and fallback', () => {
    expect(parseSort('name', allowed, { createdAt: 'desc' })).toEqual({ fullName: 'asc' });
    expect(parseSort('-name', allowed, { createdAt: 'desc' })).toEqual({ fullName: 'desc' });
    expect(parseSort(undefined, allowed, { createdAt: 'desc' })).toEqual({ createdAt: 'desc' });
  });
  it('rejects unknown fields with fields.sort', () => {
    try {
      parseSort('bogus', allowed, {});
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(BadRequestException);
      expect(((e as BadRequestException).getResponse() as { fields: object }).fields).toHaveProperty('sort');
    }
  });
});

describe('validateEnv', () => {
  const good = {
    DATABASE_URL: 'postgresql://x', JWT_ACCESS_SECRET: 'a'.repeat(32), REFRESH_COOKIE_SECURE: 'false',
    CORS_ORIGINS: 'http://localhost:3000', APP_TIMEZONE: 'Asia/Riyadh', ALLOW_SAMPLE_RESET: 'true',
  };
  it('accepts valid env and applies defaults', () => {
    const env = validateEnv(good);
    expect(env.PORT).toBe(4000);
    expect(env.THROTTLE_LIMIT).toBe(100);
    expect(env.REFRESH_COOKIE_SECURE).toBe(false);
    expect(env.ALLOW_SAMPLE_RESET).toBe(true);
  });
  it('fails fast on a short JWT secret', () => {
    expect(() => validateEnv({ ...good, JWT_ACCESS_SECRET: 'short' })).toThrow(/JWT_ACCESS_SECRET/);
  });
  it('TRUST_PROXY: defaults to 0, accepts a hop count, rejects true/negative/non-integer', () => {
    expect(validateEnv(good).TRUST_PROXY).toBe(0);
    expect(validateEnv({ ...good, TRUST_PROXY: '' }).TRUST_PROXY).toBe(0);
    expect(validateEnv({ ...good, TRUST_PROXY: '1' }).TRUST_PROXY).toBe(1);
    expect(validateEnv({ ...good, TRUST_PROXY: '2' }).TRUST_PROXY).toBe(2);
    for (const bad of ['true', 'false', '-1', '1.5', 'loopback', '11']) {
      expect(() => validateEnv({ ...good, TRUST_PROXY: bad })).toThrow(/TRUST_PROXY/);
    }
  });

  it('LOGIN_THROTTLE_LIMIT defaults to 5', () => {
    expect(validateEnv(good).LOGIN_THROTTLE_LIMIT).toBe(5);
  });

  it('fails on missing DATABASE_URL and bad timezone', () => {
    expect(() => validateEnv({ ...good, DATABASE_URL: undefined })).toThrow(/DATABASE_URL/);
    expect(() => validateEnv({ ...good, APP_TIMEZONE: 'Nope/Zone' })).toThrow(/APP_TIMEZONE/);
  });
});
