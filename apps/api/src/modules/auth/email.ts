import nodemailer from 'nodemailer';
import type { Config } from '../../config/env.ts';
export type AuthMail = { to: string; purpose: 'EMAIL_VERIFICATION' | 'PASSWORD_RESET'; url: string };
export interface EmailService { send(mail: AuthMail): Promise<void> }
export class CaptureEmailService implements EmailService {
  readonly messages: AuthMail[] = [];
  async send(mail: AuthMail) { this.messages.push(mail); if (this.messages.length > 100) this.messages.shift(); }
}
export function createEmailService(config: Config): EmailService {
  if (config.EMAIL_PROVIDER === 'capture') return new CaptureEmailService();
  const transport = nodemailer.createTransport({ host: config.SMTP_HOST, port: config.SMTP_PORT, secure: config.SMTP_SECURE,
    requireTLS: true, auth: { user: config.SMTP_USER!, pass: config.SMTP_PASSWORD! },
    connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: 10000 });
  return { async send(mail) {
    await transport.sendMail({ from: config.EMAIL_FROM, to: mail.to,
      subject: mail.purpose === 'PASSWORD_RESET' ? 'Reset your FB POST PRO password' : 'Verify your FB POST PRO email',
      text: `Use this one-time link: ${mail.url}\nIf you did not request this, ignore this message.`,
      disableFileAccess: true, disableUrlAccess: true });
  }};
}
