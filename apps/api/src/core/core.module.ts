import { Global, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AuditService } from './audit/audit.service';
import { AuthContextService } from './auth/auth-context.service';
import { PasswordService } from './auth/password.service';
import { TokensService } from './auth/tokens.service';
import { loadEnv } from './config/env';
import { CryptoService } from './crypto/crypto.service';
import { DbModule } from './db/db.module';
import { EventBus } from './events/event-bus';
import { EventsService } from './events/events.service';
import { OutboxDispatcher } from './events/outbox-dispatcher.service';
import { MailService } from './mail/mail.service';
import { RlsCheckService } from './db/rls-check.service';

/** Cross-cutting infrastructure available to every feature module. */
@Global()
@Module({
  imports: [
    DbModule,
    JwtModule.registerAsync({
      useFactory: () => ({ secret: loadEnv().JWT_ACCESS_SECRET, signOptions: { algorithm: 'HS256', issuer: 'splec' }, verifyOptions: { algorithms: ['HS256'], issuer: 'splec' } }),
    }),
  ],
  providers: [RlsCheckService, CryptoService, AuditService, EventsService, EventBus, OutboxDispatcher, MailService, TokensService, PasswordService, AuthContextService],
  exports: [DbModule, JwtModule, CryptoService, AuditService, EventsService, EventBus, OutboxDispatcher, MailService, TokensService, PasswordService, AuthContextService],
})
export class CoreModule {}
