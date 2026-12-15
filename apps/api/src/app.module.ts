import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AuthGuard, PermissionsGuard } from './core/auth/guards';
import { CoreModule } from './core/core.module';
import { HttpExceptionFilter } from './core/errors/http-exception.filter';
import { AuthModule } from './modules/auth/auth.module';
import { CrmModule } from './modules/crm/crm.module';
import { DeliveryModule } from './modules/delivery/delivery.module';
import { FinanceModule } from './modules/finance/finance.module';
import { HealthController } from './modules/health/health.controller';
import { InsightsModule } from './modules/insights/insights.module';
import { PeopleModule } from './modules/people/people.module';
import { PlatformModule } from './modules/platform/platform.module';
import { AgileModule } from './modules/agile/agile.module';
import { ConnectorsModule } from './modules/connectors/connectors.module';
import { GatewaysModule } from './modules/gateways/gateways.module';
import { PortalModule } from './modules/portal/portal.module';
import { QuotesModule } from './modules/quotes/quotes.module';
import { TimeModule } from './modules/time/time.module';
import { IdeasModule } from './modules/ideas/ideas.module';
import { AssetsModule } from './modules/assets/assets.module';
import { AttachmentsModule } from './modules/attachments/attachments.module';
import { DocumentsModule } from './modules/documents/documents.module';

@Module({
  imports: [
    ThrottlerModule.forRoot({ throttlers: [{ name: 'default', ttl: 60_000, limit: 600 }], skipIf: () => process.env.NODE_ENV === 'test' }),
    CoreModule,
    AuthModule,
    PeopleModule,
    CrmModule,
    DeliveryModule,
    FinanceModule,
    InsightsModule,
    PlatformModule,
    QuotesModule,
    GatewaysModule,
    TimeModule,
    AgileModule,
    ConnectorsModule,
    PortalModule,
    IdeasModule,
    AttachmentsModule,
    AssetsModule,
    DocumentsModule,
  ],
  controllers: [HealthController],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
    { provide: APP_FILTER, useClass: HttpExceptionFilter },
  ],
})
export class AppModule {}
