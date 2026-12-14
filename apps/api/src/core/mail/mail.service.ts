import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';
import { loadEnv } from '../config/env';

export interface MailMessage {
  to: string;
  subject: string;
  /** Short plain-text body. An HTML version is rendered from it with the Elqyra layout. */
  text: string;
  action?: { label: string; url: string };
  attachments?: { filename: string; content: Buffer; contentType?: string }[];
  /** Reply-To header (e.g. the company's email when sending documents to clients). */
  replyTo?: string;
}

// nodemailer waits up to 2 minutes to connect by default, so a blocked SMTP port (Render's free plan
// blocks 25, 465 and 587) would stall every delivery attempt. Explicit `?connectionTimeout=…` etc. in
// `SMTP_URL` still win.
const SMTP_TIMEOUTS_MS = { connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 30_000 };

function withSmtpTimeouts(smtpUrl: string): string {
  const queryAt = smtpUrl.indexOf('?');
  const given = new URLSearchParams(queryAt === -1 ? '' : smtpUrl.slice(queryAt + 1));
  const missing = Object.entries(SMTP_TIMEOUTS_MS).filter(([key]) => !given.has(key));
  if (!missing.length) return smtpUrl;
  return `${smtpUrl}${queryAt === -1 ? '?' : '&'}${missing.map(([key, ms]) => `${key}=${ms}`).join('&')}`;
}

/** `host:port` of an SMTP URL, without its credentials, so it is safe to log. */
function hostOf(smtpUrl: string): string {
  try {
    return new URL(smtpUrl).host || 'the SMTP server';
  } catch {
    return 'the SMTP server';
  }
}

/** A short, credential-free reason for a failed SMTP delivery. Safe to show to the person who triggered it. */
export function describeMailError(err: unknown): string {
  const { code, response } = (err ?? {}) as { code?: unknown; response?: unknown };
  const reply = typeof response === 'string' ? response.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
  switch (code) {
    case 'EAUTH':
      return `The mail server rejected the SMTP login${reply ? `: ${reply}` : '.'}`;
    case 'ETIMEDOUT':
      return "The mail server didn't respond in time. Check its host and port; some hosts block outgoing SMTP ports.";
    case 'ESOCKET':
    case 'ECONNECTION':
    case 'EDNS':
      return "Couldn't connect to the mail server. Check its host and port, and whether it expects smtp:// or smtps://.";
    default:
      return reply ? `The mail server refused the message: ${reply}` : "The mail server couldn't deliver the message.";
  }
}

/**
 * Sends transactional email over SMTP when `SMTP_URL` is configured. Without SMTP
 * (local dev / free demo), emails are written to the server log instead so links
 * (verification, reset) can still be retrieved by an operator.
 */
@Injectable()
export class MailService implements OnModuleInit {
  private readonly logger = new Logger('Mail');
  private readonly transport: Transporter | null;
  private readonly from: string;
  private readonly smtpHost: string | null;

  constructor() {
    const env = loadEnv();
    this.from = env.MAIL_FROM;
    this.transport = env.SMTP_URL ? nodemailer.createTransport(withSmtpTimeouts(env.SMTP_URL)) : null;
    this.smtpHost = env.SMTP_URL ? hostOf(env.SMTP_URL) : null;
  }

  /** Providers such as Brevo accept a message and then block it when the sender isn't validated, so show which sender is in use. */
  onModuleInit() {
    if (this.smtpHost) {
      this.logger.log(`Sending email through ${this.smtpHost} as ${this.from}. The provider must have validated this sender or its domain.`);
    }
  }

  get enabled() {
    return this.transport !== null;
  }

  async send(msg: MailMessage): Promise<void> {
    if (!this.transport) {
      if (process.env.NODE_ENV !== 'test') {
        const files = msg.attachments?.length ? ` attachments=${msg.attachments.map((a) => a.filename).join(',')}` : '';
        this.logger.log(`✉  [not sent — SMTP not configured] to=${msg.to} subject="${msg.subject}"${msg.action ? ` link=${msg.action.url}` : ''}${files}`);
      }
      return;
    }
    try {
      await this.transport.sendMail({
        from: this.from,
        to: msg.to,
        replyTo: msg.replyTo,
        subject: msg.subject,
        text: renderText(msg),
        html: renderHtml(msg),
        attachments: msg.attachments,
      });
    } catch (err) {
      this.logger.error(`Failed to send "${msg.subject}" to ${msg.to}: ${(err as Error).message}`);
    }
  }

  /** Outbox consumers need delivery failures to propagate so they can be retried. */
  async sendRequired(msg: MailMessage): Promise<void> {
    if (!this.transport) throw new Error('SMTP is not configured');
    await this.transport.sendMail({
      from: this.from,
      to: msg.to,
      replyTo: msg.replyTo,
      subject: msg.subject,
      text: renderText(msg),
      html: renderHtml(msg),
      attachments: msg.attachments,
    });
  }
}

function renderText(msg: MailMessage) {
  return msg.action ? `${msg.text}\n\n${msg.action.label}: ${msg.action.url}\n` : msg.text;
}

function esc(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

function renderHtml(msg: MailMessage) {
  const paragraphs = esc(msg.text)
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 16px;line-height:1.6">${p.replace(/\n/g, '<br>')}</p>`)
    .join('');
  const button = msg.action
    ? `<p style="margin:24px 0"><a href="${esc(msg.action.url)}" style="display:inline-block;background:#0f3b45;color:#ffffff;padding:12px 20px;border-radius:10px;text-decoration:none;font-weight:600">${esc(msg.action.label)}</a></p><p style="color:#56696e;font-size:12px">Or paste this link into your browser:<br>${esc(msg.action.url)}</p>`
    : '';
  return `<!doctype html><html><body style="margin:0;background:#f2f6f5;font-family:'Public Sans',Segoe UI,Arial,sans-serif;color:#132a30"><div style="max-width:560px;margin:32px auto;background:#ffffff;border-radius:16px;padding:32px;border:1px solid #d9e3e2"><img src="https://elqyra.com/assets/elqyra-logo.png" width="124" height="36" alt="Elqyra" style="display:block;border:0;margin-bottom:24px;font-weight:700;font-size:18px;color:#0f3b45">${paragraphs}${button}</div></body></html>`;
}
