import { SettingsService } from './settings.service.js';

function make(env: Record<string, unknown>, row: unknown = { installmentAmount: { toNumber: () => 6000 }, iqamaAlertDays: 30 }) {
  const prisma = { appSettings: { findUnique: vi.fn().mockResolvedValue(row) }, $queryRaw: vi.fn().mockResolvedValue([{ any: true }]) };
  const config = { get: (k: string) => env[k] };
  return { svc: new SettingsService(prisma as never, config as never), prisma };
}

describe('SettingsService', () => {
  it('sampleResetEnabled requires non-production and ALLOW_SAMPLE_RESET=true', () => {
    expect(make({ NODE_ENV: 'development', ALLOW_SAMPLE_RESET: true }).svc.sampleResetEnabled()).toBe(true);
    expect(make({ NODE_ENV: undefined, ALLOW_SAMPLE_RESET: true }).svc.sampleResetEnabled()).toBe(true);
    expect(make({ NODE_ENV: 'production', ALLOW_SAMPLE_RESET: true }).svc.sampleResetEnabled()).toBe(false);
    expect(make({ NODE_ENV: 'development', ALLOW_SAMPLE_RESET: false }).svc.sampleResetEnabled()).toBe(false);
  });

  it('get serialises installmentAmount as a number and prefers the given tx', async () => {
    const { svc, prisma } = make({ NODE_ENV: 'production', ALLOW_SAMPLE_RESET: true });
    const tx = { appSettings: { findUnique: vi.fn().mockResolvedValue({ installmentAmount: { toNumber: () => 6000.5 }, iqamaAlertDays: 45 }) } };
    expect(await svc.get(tx as never)).toEqual({ installmentAmount: 6000.5, iqamaAlertDays: 45, sampleResetEnabled: false });
    expect(prisma.appSettings.findUnique).not.toHaveBeenCalled();
  });

  it('forClient adds resetEmailEnabled (false only in production without SMTP) and hasSampleData', async () => {
    expect(await make({ NODE_ENV: 'production' }).svc.forClient()).toEqual({
      installmentAmount: 6000, iqamaAlertDays: 30, sampleResetEnabled: false, resetEmailEnabled: false, hasSampleData: true,
    });
    expect((await make({ NODE_ENV: 'production', SMTP_URL: 'smtp://x' }).svc.forClient()).resetEmailEnabled).toBe(true);
    expect((await make({ NODE_ENV: 'development' }).svc.forClient()).resetEmailEnabled).toBe(true);
  });
});
