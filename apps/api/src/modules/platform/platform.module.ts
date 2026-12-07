import { Module } from '@nestjs/common';
import { PlatformAdminController } from './admin/platform-admin.controller';
import { PlatformAdminService } from './admin/platform-admin.service';
import { CONNECTORS, type Connector } from './integrations/connector';
import { ConnectorRegistry } from './integrations/connector-registry';
import { IntegrationsController } from './integrations/integrations.controller';
import { IntegrationsService } from './integrations/integrations.service';
import { WebhooksConnector } from './integrations/webhooks.connector';
import { SubscriptionController } from './subscription/subscription.controller';
import { SubscriptionService } from './subscription/subscription.service';
import { WebhookSender } from './webhooks/webhook-sender.service';
import { WebhooksController } from './webhooks/webhooks.controller';
import { WebhooksService } from './webhooks/webhooks.service';

/**
 * Platform: integrations marketplace + connector framework, outgoing webhooks,
 * tenant-side SaaS subscription and the Platform Super Admin console.
 */
@Module({
  controllers: [IntegrationsController, WebhooksController, SubscriptionController, PlatformAdminController],
  providers: [
    WebhookSender,
    WebhooksService,
    WebhooksConnector,
    // Register implemented connectors here. Only these can ever be connected.
    { provide: CONNECTORS, useFactory: (webhooks: WebhooksConnector): Connector[] => [webhooks], inject: [WebhooksConnector] },
    ConnectorRegistry,
    IntegrationsService,
    SubscriptionService,
    PlatformAdminService,
  ],
  exports: [WebhooksService, SubscriptionService, ConnectorRegistry],
})
export class PlatformModule {}
