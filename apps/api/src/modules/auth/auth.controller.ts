import { Body, Controller, ForbiddenException, Get, HttpCode, Patch, Post, Req, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { z } from 'zod';
import {
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  mfaCodeSchema,
  mfaLoginSchema,
  registerSchema,
  resetPasswordSchema,
  switchTenantSchema,
  verifyEmailSchema,
  type AuthSession,
  type LoginResponse,
  type TokenResponse,
} from '@splec/shared';
import { AllowNoTenant, Auth, Public } from '../../core/auth/auth.decorators';
import { REFRESH_COOKIE, TokensService, type SessionMeta } from '../../core/auth/tokens.service';
import type { AuthContext } from '../../core/context/request-context';
import { ApiZodBody, ZBody } from '../../core/validation/zod';
import { AuthService } from './auth.service';

const updateProfileSchema = z.object({
  firstName: z.string().trim().min(1).max(80),
  lastName: z.string().trim().min(1).max(80),
  secondaryEmail: z.string().trim().pipe(z.email().max(254)).nullable().optional(),
});

const AUTH_LIMIT = { default: { limit: 10, ttl: 60_000 } };

function meta(req: Request): SessionMeta {
  return { ip: req.ip, userAgent: req.headers['user-agent'] };
}

/** Refresh & logout rely on a cookie, so they require a custom header (CSRF defence). */
function assertCsrfHeader(req: Request) {
  if (req.headers['x-splec-csrf'] !== '1') {
    throw new ForbiddenException({ message: 'Missing CSRF header', code: 'CSRF' });
  }
}

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly tokens: TokensService,
  ) {}

  @Public()
  @Throttle(AUTH_LIMIT)
  @Post('register')
  @ApiOperation({ summary: 'Register a new company and its owner account' })
  @ApiZodBody(registerSchema)
  async register(@ZBody(registerSchema) body: z.output<typeof registerSchema>, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<TokenResponse> {
    const { refreshToken, ...tokens } = await this.auth.register(body, meta(req));
    this.tokens.setRefreshCookie(res, refreshToken);
    return tokens;
  }

  @Public()
  @Throttle(AUTH_LIMIT)
  @Post('login')
  @HttpCode(200)
  @ApiZodBody(loginSchema)
  async login(@ZBody(loginSchema) body: z.output<typeof loginSchema>, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<LoginResponse> {
    const { response, refreshToken } = await this.auth.login(body, meta(req));
    if (refreshToken) this.tokens.setRefreshCookie(res, refreshToken);
    return response;
  }

  @Public()
  @Get('config')
  @ApiOperation({ summary: 'Public runtime flags (demo login, registration, email delivery)' })
  config() {
    return this.auth.publicConfig();
  }

  @Public()
  @Throttle(AUTH_LIMIT)
  @Post('demo-login')
  @HttpCode(200)
  @ApiOperation({ summary: 'Sign in to the seeded demo company (only when DEMO_LOGIN_ENABLED=true)' })
  async demoLogin(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<TokenResponse> {
    const { refreshToken, ...tokens } = await this.auth.demoLogin(meta(req));
    this.tokens.setRefreshCookie(res, refreshToken);
    return tokens;
  }

  @Public()
  @Throttle(AUTH_LIMIT)
  @Post('mfa/login')
  @HttpCode(200)
  @ApiZodBody(mfaLoginSchema)
  async mfaLogin(@ZBody(mfaLoginSchema) body: z.output<typeof mfaLoginSchema>, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<TokenResponse> {
    const { refreshToken, ...tokens } = await this.auth.completeMfaLogin(body.mfaToken, body.code, meta(req));
    this.tokens.setRefreshCookie(res, refreshToken);
    return tokens;
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('refresh')
  @HttpCode(200)
  @ApiOperation({ summary: 'Rotate the refresh cookie and get a new access token (requires X-Splec-CSRF: 1)' })
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<TokenResponse> {
    assertCsrfHeader(req);
    try {
      const { refreshToken, ...tokens } = await this.auth.refresh(req.cookies?.[REFRESH_COOKIE], meta(req));
      this.tokens.setRefreshCookie(res, refreshToken);
      return tokens;
    } catch (err) {
      this.tokens.clearRefreshCookie(res);
      throw err;
    }
  }

  @Public()
  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    assertCsrfHeader(req);
    await this.auth.logout(req.cookies?.[REFRESH_COOKIE]);
    this.tokens.clearRefreshCookie(res);
  }

  @AllowNoTenant()
  @Get('me')
  @ApiOperation({ summary: 'Current user, active company, permissions and memberships' })
  me(@Auth() auth: AuthContext): Promise<AuthSession> {
    return this.auth.me(auth);
  }

  @AllowNoTenant()
  @Patch('me')
  @ApiZodBody(updateProfileSchema)
  updateMe(@Auth() auth: AuthContext, @ZBody(updateProfileSchema) body: z.output<typeof updateProfileSchema>) {
    return this.auth.updateProfile(auth.userId, body);
  }

  @AllowNoTenant()
  @Throttle({ default: { limit: 5, ttl: 600_000 } })
  @Post('secondary-email/test')
  @HttpCode(200)
  @ApiOperation({ summary: 'Send a test message to your saved secondary email' })
  sendSecondaryEmailTest(@Auth() auth: AuthContext) {
    return this.auth.sendSecondaryEmailTest(auth.userId);
  }

  @AllowNoTenant()
  @Post('switch-tenant')
  @HttpCode(200)
  @ApiZodBody(switchTenantSchema)
  switchTenant(@Auth() auth: AuthContext, @ZBody(switchTenantSchema) body: z.output<typeof switchTenantSchema>): Promise<TokenResponse> {
    return this.auth.switchTenant(auth, body.tenantId);
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('forgot-password')
  @HttpCode(202)
  @ApiZodBody(forgotPasswordSchema)
  async forgotPassword(@ZBody(forgotPasswordSchema) body: z.output<typeof forgotPasswordSchema>) {
    await this.auth.forgotPassword(body.email);
    return { ok: true };
  }

  @Public()
  @Throttle(AUTH_LIMIT)
  @Post('reset-password')
  @HttpCode(204)
  @ApiZodBody(resetPasswordSchema)
  async resetPassword(@ZBody(resetPasswordSchema) body: z.output<typeof resetPasswordSchema>) {
    await this.auth.resetPassword(body.token, body.password);
  }

  @Public()
  @Throttle(AUTH_LIMIT)
  @Post('verify-email')
  @HttpCode(204)
  @ApiZodBody(verifyEmailSchema)
  async verifyEmail(@ZBody(verifyEmailSchema) body: z.output<typeof verifyEmailSchema>) {
    await this.auth.verifyEmail(body.token);
  }

  @AllowNoTenant()
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @Post('resend-verification')
  @HttpCode(202)
  async resendVerification() {
    await this.auth.resendVerification();
    return { ok: true };
  }

  @AllowNoTenant()
  @Throttle(AUTH_LIMIT)
  @Post('change-password')
  @HttpCode(204)
  @ApiZodBody(changePasswordSchema)
  async changePassword(@Auth() auth: AuthContext, @ZBody(changePasswordSchema) body: z.output<typeof changePasswordSchema>) {
    await this.auth.changePassword(auth, body.currentPassword, body.newPassword);
  }

  @AllowNoTenant()
  @Post('mfa/setup')
  @HttpCode(200)
  mfaSetup(@Auth() auth: AuthContext) {
    return this.auth.mfaSetup(auth);
  }

  @AllowNoTenant()
  @Throttle(AUTH_LIMIT)
  @Post('mfa/enable')
  @HttpCode(204)
  @ApiZodBody(mfaCodeSchema)
  async mfaEnable(@Auth() auth: AuthContext, @ZBody(mfaCodeSchema) body: z.output<typeof mfaCodeSchema>) {
    await this.auth.mfaEnable(auth, body.code);
  }

  @AllowNoTenant()
  @Throttle(AUTH_LIMIT)
  @Post('mfa/disable')
  @HttpCode(204)
  @ApiZodBody(mfaCodeSchema)
  async mfaDisable(@Auth() auth: AuthContext, @ZBody(mfaCodeSchema) body: z.output<typeof mfaCodeSchema>) {
    await this.auth.mfaDisable(auth, body.code);
  }
}
