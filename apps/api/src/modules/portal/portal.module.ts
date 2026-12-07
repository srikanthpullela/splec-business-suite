import { Module } from '@nestjs/common';
import { DeliveryModule } from '../delivery/delivery.module';
import { GatewaysModule } from '../gateways/gateways.module';
import { QuotesModule } from '../quotes/quotes.module';
import { ClientPortalUsersController, PortalAdminController } from './portal-admin.controller';
import { PortalAdminService } from './portal-admin.service';
import { PortalEvents } from './portal-events.service';
import { PortalIntegrations } from './portal-integrations.service';
import { PortalNotifier } from './portal-notifier.service';
import { PortalController } from './portal.controller';
import { PortalService } from './portal.service';

/**
 * Client portal (Phase 5): external customers see only their own authorised information — shared
 * projects, milestones, client-visible tasks and discussion, invoices & payments, quotations and
 * support requests. Staff invite client users and control visibility per project and task.
 */
@Module({
  imports: [DeliveryModule, QuotesModule, GatewaysModule],
  controllers: [PortalController, ClientPortalUsersController, PortalAdminController],
  providers: [PortalService, PortalAdminService, PortalNotifier, PortalEvents, PortalIntegrations],
})
export class PortalModule {}
