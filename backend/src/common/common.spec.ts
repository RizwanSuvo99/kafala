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

  describe('NODE_ENV=production', () => {
    const prod = {
      ...good,
      NODE_ENV: 'production',
      JWT_ACCESS_SECRET: 'ab'.repeat(32), // 64 hex characters, like `openssl rand -hex 32`
      REFRESH_COOKIE_SECURE: 'true',
      APP_URL: 'https://kafala.example.com',
    };

    it('accepts a production config and defaults HOST to 127.0.0.1', () => {
      const env = validateEnv(prod);
      expect(env.HOST).toBe('127.0.0.1');
      expect(validateEnv({ ...prod, HOST: '0.0.0.0' }).HOST).toBe('0.0.0.0');
    });

    it('rejects the example JWT secret (CHANGE_ME, any case)', () => {
      expect(() => validateEnv({ ...prod, JWT_ACCESS_SECRET: 'CHANGE_ME_generate_with_openssl_rand_hex_32' })).toThrow(
        /NODE_ENV=production[\s\S]*JWT_ACCESS_SECRET: still the example value/,
      );
      expect(() => validateEnv({ ...prod, JWT_ACCESS_SECRET: `change_me${'a'.repeat(64)}` })).toThrow(/CHANGE_ME/);
    });

    it('rejects a JWT secret shorter than 64 characters', () => {
      expect(() => validateEnv({ ...prod, JWT_ACCESS_SECRET: 'a'.repeat(63) })).toThrow(/JWT_ACCESS_SECRET: must be at least 64 characters/);
      expect(validateEnv({ ...prod, JWT_ACCESS_SECRET: 'a'.repeat(64) }).JWT_ACCESS_SECRET).toHaveLength(64);
    });

    it('requires REFRESH_COOKIE_SECURE=true', () => {
      expect(() => validateEnv({ ...prod, REFRESH_COOKIE_SECURE: 'false' })).toThrow(/REFRESH_COOKIE_SECURE: must be true in production/);
    });

    it('requires an https:// APP_URL (the default http://localhost:3000 is refused too)', () => {
      expect(() => validateEnv({ ...prod, APP_URL: 'http://kafala.example.com' })).toThrow(/APP_URL: must start with https:\/\//);
      expect(() => validateEnv({ ...prod, APP_URL: undefined })).toThrow(/APP_URL/);
    });

    it('lists every problem at once', () => {
      const run = () => validateEnv({ ...good, NODE_ENV: 'production' });
      expect(run).toThrow(/JWT_ACCESS_SECRET[\s\S]*REFRESH_COOKIE_SECURE[\s\S]*APP_URL/);
    });
  });

  it('outside production: the dev/test settings stay valid and HOST stays unset (every interface)', () => {
    for (const NODE_ENV of [undefined, 'development', 'test']) {
      const env = validateEnv({ ...good, NODE_ENV, JWT_ACCESS_SECRET: 'CHANGE_ME_generate_with_openssl_rand_hex_32', APP_URL: 'http://localhost:3000' });
      expect(env.HOST).toBeUndefined();
      expect(env.REFRESH_COOKIE_SECURE).toBe(false);
    }
    expect(validateEnv({ ...good, HOST: '127.0.0.1' }).HOST).toBe('127.0.0.1');
  });

  it('fails on missing DATABASE_URL and bad timezone', () => {
    expect(() => validateEnv({ ...good, DATABASE_URL: undefined })).toThrow(/DATABASE_URL/);
    expect(() => validateEnv({ ...good, APP_TIMEZONE: 'Nope/Zone' })).toThrow(/APP_TIMEZONE/);
  });
});
