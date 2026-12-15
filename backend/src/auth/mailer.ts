import { Injectable, Logger } from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';

export interface Mailer {
  sendReset(to: string, link: string): Promise<void>;
}

export const MAILER = Symbol('MAILER');

/** Development mailer (never used in production): writes the link to the log. */
@Injectable()
export class ConsoleMailer implements Mailer {
  private readonly logger = new Logger('Mailer');
  async sendReset(to: string, link: string): Promise<void> {
    this.logger.log(`Password reset link for ${to}: ${link}`);
  }
}

/** Sends through SMTP (SMTP_URL, e.g. smtps://user:pass@host:465). */
export class SmtpMailer implements Mailer {
  private readonly transport: Transporter;
  constructor(
    smtpUrl: string,
    private readonly from: string,
  ) {
    this.transport = nodemailer.createTransport(smtpUrl);
  }
  async sendReset(to: string, link: string): Promise<void> {
    await this.transport.sendMail({
      from: this.from,
      to,
      subject: 'Reset your password',
      text: `Use this link to choose a new password. It expires in 1 hour and works once.\n\n${link}\n\nIf you did not ask for this, ignore this email.`,
    });
  }
}

/**
 * Production without SMTP_URL: sends nothing and never logs the link or the token (a reset link in the log
 * would be a working credential for anyone who can read it). An admin creates the link under Users instead.
 */
export class DisabledMailer implements Mailer {
  private readonly logger = new Logger('Mailer');
  async sendReset(to: string): Promise<void> {
    this.logger.log(`Password reset requested for ${to}; no SMTP configured, so no link was sent. An admin can create one under Users.`);
  }
}

/** Startup warning when production runs without SMTP (logged once, from createMailer). */
export const RESET_EMAIL_DISABLED_WARNING =
  'SMTP_URL is not set: password reset emails are disabled. Admins can create reset links under Users.';

/** True when a reset request delivers a link somewhere: SMTP, or the development log. False for DisabledMailer. */
export function resetEmailEnabled(env: { NODE_ENV?: string; SMTP_URL?: string }): boolean {
  return !!env.SMTP_URL || env.NODE_ENV !== 'production';
}

/** MAILER factory: SMTP when SMTP_URL is set; otherwise the console in development and nothing in production. */
export function createMailer(env: { NODE_ENV?: string; SMTP_URL?: string; MAIL_FROM: string }): Mailer {
  if (env.SMTP_URL) return new SmtpMailer(env.SMTP_URL, env.MAIL_FROM);
  if (env.NODE_ENV === 'production') {
    new Logger('Mailer').warn(RESET_EMAIL_DISABLED_WARNING);
    return new DisabledMailer();
  }
  return new ConsoleMailer();
}
