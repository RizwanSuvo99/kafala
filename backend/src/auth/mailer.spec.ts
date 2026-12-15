import { Logger } from '@nestjs/common';
import { ConsoleMailer, createMailer, DisabledMailer, RESET_EMAIL_DISABLED_WARNING, resetEmailEnabled, SmtpMailer } from './mailer.js';

const LINK = 'https://kafala.example.com/reset-password?token=abc123secret';
const LEVELS = ['log', 'warn', 'error', 'debug', 'verbose', 'fatal'] as const;

/** Captures every Nest Logger line (any level) and anything written to stdout/stderr or console. */
function captureLogs() {
  const lines: string[] = [];
  const push = (...args: unknown[]) => { lines.push(args.map(String).join(' ')); };
  const spies = [
    ...LEVELS.map((l) => vi.spyOn(Logger.prototype, l).mockImplementation(push as never)),
    ...LEVELS.filter((l) => l !== 'verbose' && l !== 'fatal').map((l) => vi.spyOn(Logger, l as 'log').mockImplementation(push as never)),
    vi.spyOn(process.stdout, 'write').mockImplementation(((s: unknown) => { push(s); return true; }) as never),
    vi.spyOn(process.stderr, 'write').mockImplementation(((s: unknown) => { push(s); return true; }) as never),
    ...(['log', 'info', 'warn', 'error', 'debug'] as const).map((l) => vi.spyOn(console, l).mockImplementation(push)),
  ];
  return { lines, restore: () => spies.forEach((s) => s.mockRestore()) };
}

describe('createMailer', () => {
  afterEach(() => vi.restoreAllMocks());

  it('production without SMTP_URL: DisabledMailer, one boot warning, and no log line ever contains the link or token=', async () => {
    const cap = captureLogs();
    const mailer = createMailer({ NODE_ENV: 'production', SMTP_URL: undefined, MAIL_FROM: 'x <a@b.c>' });
    await mailer.sendReset('someone@example.com', LINK);
    await mailer.sendReset('admin@example.com', LINK);
    cap.restore();
    expect(mailer).toBeInstanceOf(DisabledMailer);
    expect(cap.lines.filter((l) => l.includes(RESET_EMAIL_DISABLED_WARNING))).toHaveLength(1);
    expect(cap.lines.length).toBeGreaterThan(1); // the capture really ran
    for (const line of cap.lines) {
      expect(line).not.toContain('token=');
      expect(line).not.toContain('abc123secret');
      expect(line).not.toContain('/reset-password');
    }
  });

  it('non-production without SMTP_URL keeps the ConsoleMailer (development link in the log)', async () => {
    const cap = captureLogs();
    const mailer = createMailer({ NODE_ENV: 'development', MAIL_FROM: 'x <a@b.c>' });
    await mailer.sendReset('dev@example.com', LINK);
    cap.restore();
    expect(mailer).toBeInstanceOf(ConsoleMailer);
    expect(cap.lines.some((l) => l.includes('token='))).toBe(true);
    expect(createMailer({ NODE_ENV: undefined, MAIL_FROM: 'x' })).toBeInstanceOf(ConsoleMailer);
    expect(createMailer({ NODE_ENV: 'test', MAIL_FROM: 'x' })).toBeInstanceOf(ConsoleMailer);
  });

  it('uses SMTP whenever SMTP_URL is set, production included', () => {
    expect(createMailer({ NODE_ENV: 'production', SMTP_URL: 'smtp://localhost:2525', MAIL_FROM: 'x <a@b.c>' })).toBeInstanceOf(SmtpMailer);
    expect(createMailer({ NODE_ENV: 'development', SMTP_URL: 'smtp://localhost:2525', MAIL_FROM: 'x <a@b.c>' })).toBeInstanceOf(SmtpMailer);
  });

  it('resetEmailEnabled is false only for production without SMTP', () => {
    expect(resetEmailEnabled({ NODE_ENV: 'production' })).toBe(false);
    expect(resetEmailEnabled({ NODE_ENV: 'production', SMTP_URL: 'smtp://x' })).toBe(true);
    expect(resetEmailEnabled({ NODE_ENV: 'development' })).toBe(true);
    expect(resetEmailEnabled({})).toBe(true);
  });
});
