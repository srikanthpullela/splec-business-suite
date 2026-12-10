import { Injectable, Logger } from '@nestjs/common';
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

/**
 * Sends transactional email over SMTP when `SMTP_URL` is configured. Without SMTP
 * (local dev / free demo), emails are written to the server log instead so links
 * (verification, reset) can still be retrieved by an operator.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger('Mail');
  private readonly transport: Transporter | null;
  private readonly from: string;

  constructor() {
    const env = loadEnv();
    this.from = env.MAIL_FROM;
    this.transport = env.SMTP_URL ? nodemailer.createTransport(env.SMTP_URL) : null;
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
