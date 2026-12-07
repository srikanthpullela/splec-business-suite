import { Module, type OnModuleInit } from '@nestjs/common';
import { FinanceModule } from '../finance/finance.module';
import { ConnectorRegistry } from '../platform/integrations/connector-registry';
import { PlatformModule } from '../platform/platform.module';
import {
  PayLinksController,
  PublicPayController,
  RazorpayGatewayController,
  RazorpayWebhookController,
} from './gateways.controller';
import { PayLinksService } from './pay-links.service';
import { RazorpayApi } from './razorpay.api';
import { RazorpayConnector } from './razorpay.connector';
import { RazorpayConnections } from './razorpay-connections';
import { RazorpayPaymentsService } from './razorpay-payments.service';
import { RazorpayWebhooksService } from './razorpay-webhooks.service';

/**
 * Payment gateways (Phase 3): per-company Razorpay credentials, public invoice pay links, hosted checkout,
 * signed webhooks and idempotent reconciliation. Exports PayLinksService for other modules (client portal).
 */
@Module({
  imports: [FinanceModule, PlatformModule],
  controllers: [
    RazorpayGatewayController,
    PayLinksController,
    PublicPayController,
    RazorpayWebhookController,
  ],
  providers: [
    RazorpayApi,
    RazorpayConnections,
    RazorpayConnector,
    PayLinksService,
    RazorpayPaymentsService,
    RazorpayWebhooksService,
  ],
  exports: [PayLinksService],
})
export class GatewaysModule implements OnModuleInit {
  constructor(
    private readonly registry: ConnectorRegistry,
    private readonly razorpay: RazorpayConnector,
  ) {}

  onModuleInit() {
    this.registry.register(this.razorpay);
  }
}
