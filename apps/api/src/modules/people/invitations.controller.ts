import { Controller, Get, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import {
  acceptInvitationSchema,
  createInvitationSchema,
  invitationListQuerySchema,
  type AcceptInvitationInput,
  type TokenResponse,
} from '@splec/shared';
import type { z } from 'zod';
import { Public, RequirePermissions } from '../../core/auth/auth.decorators';
import { TokensService } from '../../core/auth/tokens.service';
import { ApiZodBody, ApiZodQuery, IdParam, ZBody, ZQuery } from '../../core/validation/zod';
import { InvitationsService } from './invitations.service';

const PUBLIC_LIMIT = { default: { limit: 10, ttl: 60_000 } };

@ApiTags('Invitations')
@Controller('invitations')
export class InvitationsController {
  constructor(
    private readonly invitations: InvitationsService,
    private readonly tokens: TokensService,
  ) {}

  @Get()
  @RequirePermissions('employees.view')
  @ApiZodQuery(invitationListQuerySchema)
  list(@ZQuery(invitationListQuerySchema) q: z.output<typeof invitationListQuerySchema>) {
    return this.invitations.list(q.status);
  }

  @Post()
  @RequirePermissions('employees.invite')
  @ApiOperation({ summary: 'Invite someone by email. Returns a single-use link (valid 7 days).' })
  @ApiZodBody(createInvitationSchema)
  create(@ZBody(createInvitationSchema) body: z.output<typeof createInvitationSchema>) {
    return this.invitations.create(body);
  }

  @Post(':id/revoke')
  @HttpCode(200)
  @RequirePermissions('employees.invite')
  revoke(@IdParam() id: string) {
    return this.invitations.revoke(id);
  }

  @Post(':id/resend')
  @HttpCode(200)
  @RequirePermissions('employees.invite')
  @ApiOperation({ summary: 'Issue a fresh link (old link stops working) and extend expiry by 7 days' })
  resend(@IdParam() id: string) {
    return this.invitations.resend(id);
  }

  @Public()
  @Throttle(PUBLIC_LIMIT)
  @Get('token/:token')
  @ApiOperation({ summary: 'Public: describe an invitation before accepting' })
  lookup(@Param('token') token: string) {
    return this.invitations.lookup(token);
  }

  @Public()
  @Throttle(PUBLIC_LIMIT)
  @Post('token/:token/accept')
  @HttpCode(200)
  @ApiOperation({ summary: 'Public: accept an invitation (creates the account if needed) and sign in' })
  @ApiZodBody(acceptInvitationSchema)
  async accept(
    @Param('token') token: string,
    @ZBody(acceptInvitationSchema) body: AcceptInvitationInput,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<TokenResponse> {
    const { refreshToken, ...tokens } = await this.invitations.accept(token, body, { ip: req.ip, userAgent: req.headers['user-agent'] });
    this.tokens.setRefreshCookie(res, refreshToken);
    return tokens;
  }
}
