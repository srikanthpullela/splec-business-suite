import { Controller, Get, HttpCode, Param, Post, Req, type RawBodyRequest } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { inboundEventsQuerySchema, type InboundEventsQuery } from '@splec/shared';
import { Public, RequirePermissions } from '../../../core/auth/auth.decorators';
import { ApiZodQuery, ZQuery } from '../../../core/validation/zod';
import { GithubWebhooksService } from './github-webhooks.service';
import { GithubService } from './github.service';

@ApiTags('GitHub (Beta)')
@Controller('integrations/github')
@RequirePermissions('integrations.view')
export class GithubController {
  constructor(private readonly github: GithubService) {}

  /** Connection status (login, avatar) — the token is never returned. */
  @Get('status')
  status() {
    return this.github.status();
  }

  /** Repositories the connected token can access (up to 300). */
  @Get('repos')
  repos() {
    return this.github.repos();
  }

  /** Every repository ↔ project link in the company. */
  @Get('links')
  links() {
    return this.github.links();
  }

  /** Recent inbound webhook deliveries. */
  @Get('events')
  @ApiZodQuery(inboundEventsQuerySchema)
  events(@ZQuery(inboundEventsQuerySchema) q: InboundEventsQuery) {
    return this.github.events(q.limit);
  }
}

/** Public receiver for GitHub repository webhooks (authenticated by the per-repository HMAC signature). */
@ApiTags('GitHub (Beta)')
@Controller('webhooks/github')
export class GithubWebhookController {
  constructor(private readonly webhooks: GithubWebhooksService) {}

  @Post(':repositoryLinkId')
  @Public()
  @HttpCode(200)
  receive(@Param('repositoryLinkId') repositoryLinkId: string, @Req() req: RawBodyRequest<Request>) {
    return this.webhooks.receive(repositoryLinkId, req.headers, req.rawBody);
  }
}
