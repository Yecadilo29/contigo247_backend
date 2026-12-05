import nodemailer from 'nodemailer';
import type SMTPPool from 'nodemailer/lib/smtp-pool';
import { env, isTest } from './env.js';
import { logger } from './logger.js';

export interface MailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
}

export interface MailResult {
  ok: boolean;
  messageId?: string;
  error?: string;
}

// `pool: true` selects the pooled transport, whose types differ from the plain SMTP ones
type Transporter = nodemailer.Transporter<SMTPPool.SentMessageInfo>;
let transporter: Transporter | undefined;

function getTransporter(): Transporter {
  transporter ??= nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_SECURE,
    ...(env.SMTP_USER ? { auth: { user: env.SMTP_USER, pass: env.SMTP_PASS } } : {}),
    // Never let a slow mail server hold requests or the event loop hostage
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
    pool: true,
    maxConnections: 3,
    // Refuse to downgrade to plain text when the server offers STARTTLS
    requireTLS: !env.SMTP_SECURE && Boolean(env.SMTP_USER),
  });
  return transporter;
}

/**
 * Sends an e-mail. Never throws: callers decide what to do with the result,
 * and a mail outage must not break registration or login.
 */
export async function sendMail(message: MailMessage): Promise<MailResult> {
  if (isTest) {
    return { ok: true, messageId: 'test' };
  }
  try {
    const info = (await getTransporter().sendMail({
      from: { name: env.SMTP_FROM_NAME, address: env.SMTP_FROM_EMAIL },
      to: message.to,
      subject: message.subject,
      html: message.html,
      text: message.text,
    })) as { messageId?: string };
    return { ok: true, messageId: info.messageId };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    logger.error({ reason, subject: message.subject }, 'Failed to send e-mail');
    return { ok: false, error: reason };
  }
}
