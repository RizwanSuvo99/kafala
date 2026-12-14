import { Injectable, Logger } from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';

export interface Mailer {
  sendReset(to: string, link: string): Promise<void>;
}

export const MAILER = Symbol('MAILER');

/** Development mailer: writes the link to the log. */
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
