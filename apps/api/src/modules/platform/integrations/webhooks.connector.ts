import { Injectable } from '@nestjs/common';
import { INTEGRATION_PROVIDER_BY_KEY, type ConnectIntegrationResultDto } from '@splec/shared';
import type { Connector } from './connector';

/**
 * Outgoing webhooks are configured per endpoint (see WebhooksService) — "connecting" simply
 * sends the user to the endpoint management screen. There are no third-party credentials.
 */
@Injectable()
export class WebhooksConnector implements Connector {
  readonly key = 'webhooks';
  readonly provider = INTEGRATION_PROVIDER_BY_KEY.webhooks;

  async connect(): Promise<ConnectIntegrationResultDto> {
    return {
      provider: this.key,
      next: 'configure',
      url: '/integrations/webhooks',
      connection: null,
      message: 'Add an endpoint URL and choose which events to send.',
    };
  }

  async disconnect(): Promise<void> {
    // Endpoints are removed individually from the webhooks screen; nothing to revoke.
  }

  async healthCheck() {
    return { ok: true };
  }
}
