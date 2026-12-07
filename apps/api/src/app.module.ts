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
