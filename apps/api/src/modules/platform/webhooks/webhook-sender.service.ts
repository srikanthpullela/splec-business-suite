import { Injectable } from '@nestjs/common';
import { loadEnv } from '../../../core/config/env';
import { assertSafeWebhookUrl } from './webhook-url';
import { signWebhookPayload } from './webhook-signature';

export const WEBHOOK_TIMEOUT_MS = 10_000;
const MAX_ERROR_LENGTH = 500;

export interface WebhookPayload {
  id: string;
  type: string;
  tenantId: string;
  occurredAt: string;
  data: unknown;
}

export interface SendResult {
  ok: boolean;
  responseCode: number | null;
  durationMs: number;
  error: string | null;
}

/** Performs a single signed HTTP POST to a webhook endpoint. Never throws. */
@Injectable()
export class WebhookSender {
  async send(url: string, secret: string, payload: WebhookPayload): Promise<SendResult> {
    const started = Date.now();
    const rawBody = JSON.stringify(payload);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), WEBHOOK_TIMEOUT_MS);
    try {
      await assertSafeWebhookUrl(url, { production: loadEnv().NODE_ENV === 'production' });
      const res = await fetch(url, {
        method: 'POST',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'Elqyra-Webhooks/1.0',
          'X-Elqyra-Event': payload.type,
          'X-Elqyra-Delivery': payload.id,
          'X-Elqyra-Signature': signWebhookPayload(secret, rawBody),
        },
        body: rawBody,
      });
      await res.body?.cancel().catch(() => undefined);
      const ok = res.status >= 200 && res.status < 300;
      return { ok, responseCode: res.status, durationMs: Date.now() - started, error: ok ? null : `Endpoint responded with HTTP ${res.status}` };
    } catch (err) {
      const e = err as Error & { response?: { message?: string } };
      const message = e.name === 'AbortError' ? `Timed out after ${WEBHOOK_TIMEOUT_MS / 1000}s` : (e.response?.message ?? describeFetchError(e));
      return { ok: false, responseCode: null, durationMs: Date.now() - started, error: message.slice(0, MAX_ERROR_LENGTH) };
    } finally {
      clearTimeout(timer);
    }
  }
}

function describeFetchError(err: Error): string {
  const cause = (err as Error & { cause?: { code?: string; message?: string } }).cause;
  if (cause?.code) return `Connection failed (${cause.code})`;
  return err.message || 'Delivery failed';
}
