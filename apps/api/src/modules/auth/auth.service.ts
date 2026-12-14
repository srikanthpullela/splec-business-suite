import { BadRequestException, ConflictException, HttpException, HttpStatus, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { authenticator } from 'otplib';
import QRCode from 'qrcode';
import type {
  AcceptInvitationInput,
  AuthSession,
  CreateCompanyInput,
  LoginInput,
  LoginResponse,
  MembershipSummary,
  PlanKey,
  RegisterInput,
  TokenResponse,
} from '@splec/shared';
import { requireAuth } from '../../core/auth/auth.decorators';
import { PasswordService } from '../../core/auth/password.service';
import { TokensService, type SessionMeta } from '../../core/auth/tokens.service';
import { loadEnv } from '../../core/config/env';
import type { AuthContext } from '../../core/context/request-context';
import { CryptoService } from '../../core/crypto/crypto.service';
import { Db } from '../../core/db/db.service';
import { describeMailError, MailService } from '../../core/mail/mail.service';
import { CompaniesService } from '../companies/companies.service';

authenticator.options = { window: 1 };

const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;

export interface IssuedSession extends TokenResponse {
  refreshToken: string;
}

@Injectable()
export class AuthService {
  private readonly env = loadEnv();
  private readonly logger = new Logger('Auth');

  constructor(
    private readonly db: Db,
    private readonly passwords: PasswordService,
    private readonly tokens: TokensService,
    private readonly crypto: CryptoService,
    private readonly mail: MailService,
    private readonly companies: CompaniesService,
  ) {}

  // ───────────── Registration & login ─────────────

  async register(input: RegisterInput, meta: SessionMeta): Promise<IssuedSession> {
    if (!this.env.REGISTRATION_ENABLED) {
      throw new BadRequestException({ message: 'New company sign-ups are currently disabled', code: 'REGISTRATION_DISABLED' });
    }
    const existing = await this.db.prisma.user.findUnique({ where: { email: input.owner.email } });
    if (existing) {
      throw new ConflictException({
        message: 'An account with this email already exists. Sign in, then create a new company from the company switcher.',
        code: 'EMAIL_TAKEN',
      });
    }
    const passwordHash = await this.passwords.hash(input.owner.password);
    const { user, tenantId } = await this.db.transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          email: input.owner.email,
          passwordHash,
          firstName: input.owner.firstName,
          lastName: input.owner.lastName,
        },
      });
      const { tenant } = await this.companies.provisionTenant(tx, { userId: user.id, company: input.company });
      await tx.user.update({ where: { id: user.id }, data: { lastTenantId: tenant.id, lastLoginAt: new Date() } });
      return { user, tenantId: tenant.id };
    });
    await this.sendVerificationEmail(user.id, user.email, user.firstName);
    return this.issueSession(user.id, meta, tenantId);
  }

  async login(input: LoginInput, meta: SessionMeta): Promise<{ response: LoginResponse; refreshToken?: string }> {
    const user = await this.db.prisma.user.findUnique({ where: { email: input.email } });
    if (user?.lockedUntil && user.lockedUntil > new Date()) {
      await this.recordAttempt(input.email, meta, false, 'locked');
      const minutes = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60_000);
      throw new HttpException(
        { message: `Too many failed attempts. Try again in ${minutes} minute(s) or reset your password.`, code: 'ACCOUNT_LOCKED' },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const ok = await this.passwords.verify(user?.passwordHash, input.password);
    if (!user || !ok || user.status !== 'ACTIVE') {
      if (user) {
        const failed = user.failedLoginCount + 1;
        await this.db.prisma.user.update({
          where: { id: user.id },
          data: {
            failedLoginCount: failed >= MAX_FAILED_LOGINS ? 0 : failed,
            lockedUntil: failed >= MAX_FAILED_LOGINS ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null,
          },
        });
      }
      await this.recordAttempt(input.email, meta, false, user ? (user.status !== 'ACTIVE' ? 'disabled' : 'bad_password') : 'unknown_email');
      throw new UnauthorizedException({ message: 'Invalid email or password', code: 'INVALID_CREDENTIALS' });
    }
    await this.db.prisma.user.update({ where: { id: user.id }, data: { failedLoginCount: 0, lockedUntil: null } });
    await this.recordAttempt(input.email, meta, true, user.mfaEnabled ? 'mfa_pending' : undefined);
    if (user.mfaEnabled) {
      return { response: { mfaRequired: true, mfaToken: await this.tokens.signMfaToken(user.id) } };
    }
    await this.db.prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    const issued = await this.issueSession(user.id, meta);
    return { response: { mfaRequired: false, accessToken: issued.accessToken, expiresIn: issued.expiresIn }, refreshToken: issued.refreshToken };
  }

  async completeMfaLogin(mfaToken: string, code: string, meta: SessionMeta): Promise<IssuedSession> {
    const userId = await this.tokens.verifyMfaToken(mfaToken);
    const user = await this.db.prisma.user.findUnique({ where: { id: userId } });
    if (!user || !user.mfaEnabled || !user.mfaSecretEnc) throw new UnauthorizedException({ message: 'Invalid verification', code: 'MFA_INVALID' });
    if (!authenticator.check(code, this.crypto.decrypt(user.mfaSecretEnc))) {
      await this.recordAttempt(user.email, meta, false, 'bad_mfa_code');
      throw new UnauthorizedException({ message: 'Invalid verification code', code: 'MFA_INVALID' });
    }
    await this.db.prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    return this.issueSession(user.id, meta);
  }

  async refresh(refreshToken: string | undefined, meta: SessionMeta): Promise<IssuedSession> {
    if (!refreshToken) throw new UnauthorizedException({ message: 'Not signed in', code: 'REFRESH_MISSING' });
    const rotated = await this.tokens.rotate(refreshToken, meta);
    const tenant = await this.pickTenant(rotated.userId, rotated.session.activeTenantId);
    if ((tenant?.tenantId ?? null) !== rotated.session.activeTenantId) {
      await this.tokens.setFamilyTenant(rotated.session.familyId, tenant?.tenantId ?? null);
    }
    const accessToken = await this.tokens.signAccessToken({
      userId: rotated.userId,
      tenantId: tenant?.tenantId ?? null,
      membershipId: tenant?.membershipId ?? null,
      familyId: rotated.session.familyId,
    });
    return { accessToken, expiresIn: this.tokens.accessTtlSeconds, refreshToken: rotated.refreshToken };
  }

  async logout(refreshToken: string | undefined) {
    if (!refreshToken) return;
    const familyId = await this.tokens.findFamilyByToken(refreshToken);
    if (familyId) await this.tokens.revokeFamily(familyId, 'logout');
  }

  /** Creates a new session family for a user, optionally preferring a company. */
  async issueSession(userId: string, meta: SessionMeta, preferredTenantId?: string | null): Promise<IssuedSession> {
    const tenant = await this.pickTenant(userId, preferredTenantId ?? null);
    const { refreshToken, session } = await this.tokens.createSession(this.db.prisma, {
      userId,
      activeTenantId: tenant?.tenantId ?? null,
      ...meta,
    });
    if (tenant) await this.db.prisma.user.update({ where: { id: userId }, data: { lastTenantId: tenant.tenantId } });
    const accessToken = await this.tokens.signAccessToken({
      userId,
      tenantId: tenant?.tenantId ?? null,
      membershipId: tenant?.membershipId ?? null,
      familyId: session.familyId,
    });
    return { accessToken, expiresIn: this.tokens.accessTtlSeconds, refreshToken };
  }

  /** Picks the company for a session: preferred → last used → earliest joined. */
  private async pickTenant(userId: string, preferredTenantId: string | null) {
    const user = await this.db.prisma.user.findUnique({ where: { id: userId }, select: { lastTenantId: true } });
    const memberships = await this.db.user(userId, (tx) =>
      tx.membership.findMany({
        where: { userId, status: 'ACTIVE', tenant: { deletedAt: null } },
        select: { id: true, tenantId: true },
        orderBy: { joinedAt: 'asc' },
      }),
    );
    const pick =
      memberships.find((m) => m.tenantId === preferredTenantId) ??
      memberships.find((m) => m.tenantId === user?.lastTenantId) ??
      memberships[0];
    return pick ? { tenantId: pick.tenantId, membershipId: pick.id } : null;
  }

  /** Public runtime flags for the web app (no secrets). */
  publicConfig() {
    return {
      demoLoginEnabled: this.env.DEMO_LOGIN_ENABLED,
      registrationEnabled: this.env.REGISTRATION_ENABLED,
      emailEnabled: this.mail.enabled,
    };
  }

  /**
   * One-click access to the seeded demo company (tenants.is_demo = true) for shared demos.
   * Disabled unless DEMO_LOGIN_ENABLED=true. Only ever signs in to a demo tenant.
   */
  async demoLogin(meta: SessionMeta): Promise<IssuedSession> {
    if (!this.env.DEMO_LOGIN_ENABLED) throw new BadRequestException({ message: 'Demo access is not enabled on this server', code: 'DEMO_DISABLED' });
    const user = await this.db.prisma.user.findUnique({ where: { email: this.env.DEMO_LOGIN_EMAIL.toLowerCase() } });
    const demoTenant = user
      ? await this.db.user(user.id, (tx) =>
          tx.membership.findFirst({ where: { userId: user.id, status: 'ACTIVE', tenant: { isDemo: true, deletedAt: null } }, select: { tenantId: true } }),
        )
      : null;
    if (!user || !demoTenant) throw new BadRequestException({ message: 'The demo company has not been set up yet', code: 'DEMO_MISSING' });
    await this.recordAttempt(user.email, meta, true, 'demo_login');
    return this.issueSession(user.id, meta, demoTenant.tenantId);
  }

  // ───────────── Session & profile ─────────────

  async me(auth: AuthContext): Promise<AuthSession> {
    const user = await this.db.prisma.user.findUniqueOrThrow({ where: { id: auth.userId } });
    const memberships = await this.db.user(auth.userId, (tx) =>
      tx.membership.findMany({
        where: { userId: auth.userId, status: { in: ['ACTIVE', 'SUSPENDED'] }, tenant: { deletedAt: null } },
        include: { tenant: true, role: true },
        orderBy: { joinedAt: 'asc' },
      }),
    );
    let tenant: AuthSession['tenant'] = null;
    let membership: AuthSession['membership'] = null;
    let subscription: AuthSession['subscription'] = null;
    if (auth.tenantId) {
      const data = await this.db.tenant(async (tx) => {
        const [t, profile, m, sub] = await Promise.all([
          tx.tenant.findUniqueOrThrow({ where: { id: auth.tenantId! } }),
          tx.companyProfile.findUnique({ where: { tenantId: auth.tenantId! } }),
          tx.membership.findUniqueOrThrow({ where: { id: auth.membershipId! }, include: { role: true } }),
          tx.subscription.findUnique({ where: { tenantId: auth.tenantId! }, include: { plan: true } }),
        ]);
        return { t, profile, m, sub };
      });
      tenant = {
        id: data.t.id,
        name: data.profile?.displayName ?? data.t.name,
        slug: data.t.slug,
        status: data.t.status,
        isDemo: data.t.isDemo,
        logoUrl: data.profile?.logoUrl ?? null,
        currency: data.profile?.currency ?? 'INR',
        timezone: data.profile?.timezone ?? 'Asia/Kolkata',
      };
      membership = {
        id: data.m.id,
        roleId: data.m.roleId,
        roleKey: data.m.role.key,
        roleName: data.m.role.name,
        isOwner: data.m.isOwner,
      };
      subscription = data.sub
        ? {
            planKey: data.sub.plan.key as PlanKey,
            planName: data.sub.plan.name,
            status: data.sub.status,
            trialEndsAt: data.sub.trialEndsAt?.toISOString() ?? null,
            currentPeriodEnd: data.sub.currentPeriodEnd?.toISOString() ?? null,
          }
        : null;
    }
    return {
      user: {
        id: user.id,
        email: user.email,
        secondaryEmail: user.secondaryEmail,
        firstName: user.firstName,
        lastName: user.lastName,
        avatarUrl: user.avatarUrl,
        emailVerified: !!user.emailVerifiedAt,
        mfaEnabled: user.mfaEnabled,
        isPlatformAdmin: user.platformRole === 'SUPER_ADMIN',
      },
      tenant,
      membership,
      permissions: [...auth.permissions] as AuthSession['permissions'],
      memberships: memberships.map(
        (m): MembershipSummary => ({
          membershipId: m.id,
          tenantId: m.tenantId,
          tenantName: m.tenant.name,
          tenantSlug: m.tenant.slug,
          roleKey: m.role.key,
          roleName: m.role.name,
          status: m.status,
        }),
      ),
      subscription,
    };
  }

  async updateProfile(userId: string, input: { firstName: string; lastName: string; secondaryEmail?: string | null }) {
    const user = await this.db.prisma.user.update({ where: { id: userId }, data: input });
    return { id: user.id, firstName: user.firstName, lastName: user.lastName };
  }

  /** Lets a user confirm that mail reaches their saved secondary address, and why not when it does not. */
  async sendSecondaryEmailTest(userId: string) {
    const user = await this.db.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { firstName: true, secondaryEmail: true } });
    if (!user.secondaryEmail) {
      throw new BadRequestException({ message: 'Save a secondary email first, then send a test.', code: 'NO_SECONDARY_EMAIL' });
    }
    if (!this.mail.enabled) {
      throw new HttpException(
        { message: 'Email sending is not set up on this server (SMTP is not configured).', code: 'EMAIL_NOT_CONFIGURED' },
        HttpStatus.FAILED_DEPENDENCY,
      );
    }
    try {
      await this.mail.sendRequired({
        to: user.secondaryEmail,
        subject: 'Test email from Elqyra',
        text: `Hi ${user.firstName},\n\nThis is a test message. If you can read it, tickets assigned to you in a sprint will reach this address.`,
      });
    } catch (err) {
      const { code, message } = err as { code?: string; message?: string };
      this.logger.warn(`Secondary email test failed (${code ?? 'no code'}): ${message}`);
      throw new HttpException({ message: describeMailError(err), code: 'EMAIL_DELIVERY_FAILED' }, HttpStatus.FAILED_DEPENDENCY);
    }
    return { sentTo: user.secondaryEmail };
  }

  async switchTenant(auth: AuthContext, tenantId: string): Promise<TokenResponse> {
    const membership = await this.db.user(auth.userId, (tx) =>
      tx.membership.findFirst({ where: { userId: auth.userId, tenantId, status: 'ACTIVE', tenant: { deletedAt: null } } }),
    );
    if (!membership) throw new BadRequestException({ message: 'You are not a member of that company', code: 'NOT_A_MEMBER' });
    if (auth.sessionFamilyId) await this.tokens.setFamilyTenant(auth.sessionFamilyId, tenantId);
    await this.db.prisma.user.update({ where: { id: auth.userId }, data: { lastTenantId: tenantId } });
    const accessToken = await this.tokens.signAccessToken({
      userId: auth.userId,
      tenantId,
      membershipId: membership.id,
      familyId: auth.sessionFamilyId ?? '',
    });
    return { accessToken, expiresIn: this.tokens.accessTtlSeconds };
  }

  async createCompany(auth: AuthContext, company: CreateCompanyInput) {
    const tenant = await this.db.transaction(async (tx) => {
      const { tenant } = await this.companies.provisionTenant(tx, { userId: auth.userId, company });
      return tenant;
    });
    return { tenantId: tenant.id };
  }

  // ───────────── Email verification & password reset ─────────────

  async sendVerificationEmail(userId: string, email: string, firstName: string) {
    const token = await this.createAuthToken(userId, 'EMAIL_VERIFICATION', 24 * 60);
    await this.mail.send({
      to: email,
      subject: 'Verify your email for Elqyra',
      text: `Hi ${firstName},\n\nPlease confirm your email address to secure your account.`,
      action: { label: 'Verify email', url: `${this.env.APP_URL}/verify-email?token=${token}` },
    });
  }

  async resendVerification() {
    const auth = requireAuth();
    const user = await this.db.prisma.user.findUniqueOrThrow({ where: { id: auth.userId } });
    if (!user.emailVerifiedAt) await this.sendVerificationEmail(user.id, user.email, user.firstName);
  }

  async verifyEmail(token: string) {
    const record = await this.consumeAuthToken(token, 'EMAIL_VERIFICATION');
    await this.db.prisma.user.update({ where: { id: record.userId }, data: { emailVerifiedAt: new Date() } });
  }

  async forgotPassword(email: string) {
    const user = await this.db.prisma.user.findUnique({ where: { email } });
    if (!user || user.status !== 'ACTIVE') return; // never reveal whether the account exists
    const token = await this.createAuthToken(user.id, 'PASSWORD_RESET', 60);
    await this.mail.send({
      to: user.email,
      subject: 'Reset your Elqyra password',
      text: `Hi ${user.firstName},\n\nWe received a request to reset your password. This link expires in 1 hour. If you didn't request it, you can ignore this email.`,
      action: { label: 'Reset password', url: `${this.env.APP_URL}/reset-password?token=${token}` },
    });
  }

  async resetPassword(token: string, password: string) {
    const record = await this.consumeAuthToken(token, 'PASSWORD_RESET');
    await this.db.prisma.user.update({
      where: { id: record.userId },
      data: { passwordHash: await this.passwords.hash(password), failedLoginCount: 0, lockedUntil: null, emailVerifiedAt: new Date() },
    });
    await this.tokens.revokeAllForUser(record.userId, 'password_reset');
  }

  async changePassword(auth: AuthContext, currentPassword: string, newPassword: string) {
    const user = await this.db.prisma.user.findUniqueOrThrow({ where: { id: auth.userId } });
    if (!(await this.passwords.verify(user.passwordHash, currentPassword))) {
      throw new BadRequestException({ message: 'Current password is incorrect', code: 'INVALID_PASSWORD', details: [{ path: 'currentPassword', message: 'Current password is incorrect' }] });
    }
    await this.db.prisma.user.update({ where: { id: user.id }, data: { passwordHash: await this.passwords.hash(newPassword) } });
    await this.tokens.revokeAllForUser(user.id, 'password_changed', auth.sessionFamilyId ?? undefined);
  }

  private async createAuthToken(userId: string, type: 'EMAIL_VERIFICATION' | 'PASSWORD_RESET', ttlMinutes: number) {
    const token = this.crypto.randomToken(32);
    await this.db.prisma.authToken.create({
      data: { userId, type, tokenHash: this.crypto.sha256(token), expiresAt: new Date(Date.now() + ttlMinutes * 60_000) },
    });
    return token;
  }

  private async consumeAuthToken(token: string, type: 'EMAIL_VERIFICATION' | 'PASSWORD_RESET') {
    const record = await this.db.prisma.authToken.findUnique({ where: { tokenHash: this.crypto.sha256(token) } });
    if (!record || record.type !== type || record.usedAt || record.expiresAt < new Date()) {
      throw new BadRequestException({ message: 'This link is invalid or has expired', code: 'TOKEN_INVALID' });
    }
    await this.db.prisma.authToken.update({ where: { id: record.id }, data: { usedAt: new Date() } });
    return record;
  }

  // ───────────── MFA (TOTP) ─────────────

  async mfaSetup(auth: AuthContext) {
    const user = await this.db.prisma.user.findUniqueOrThrow({ where: { id: auth.userId } });
    if (user.mfaEnabled) throw new BadRequestException({ message: 'Two-factor authentication is already enabled', code: 'MFA_ALREADY_ENABLED' });
    const secret = authenticator.generateSecret();
    await this.db.prisma.user.update({ where: { id: user.id }, data: { mfaSecretEnc: this.crypto.encrypt(secret) } });
    const otpauthUrl = authenticator.keyuri(user.email, 'Elqyra', secret);
    return { secret, otpauthUrl, qrCodeDataUrl: await QRCode.toDataURL(otpauthUrl, { margin: 1, width: 220 }) };
  }

  async mfaEnable(auth: AuthContext, code: string) {
    const user = await this.db.prisma.user.findUniqueOrThrow({ where: { id: auth.userId } });
    if (!user.mfaSecretEnc) throw new BadRequestException({ message: 'Start the setup first', code: 'MFA_NOT_SETUP' });
    if (!authenticator.check(code, this.crypto.decrypt(user.mfaSecretEnc))) {
      throw new BadRequestException({ message: 'Invalid code — check your authenticator app', code: 'MFA_INVALID', details: [{ path: 'code', message: 'Invalid code' }] });
    }
    await this.db.prisma.user.update({ where: { id: user.id }, data: { mfaEnabled: true } });
  }

  async mfaDisable(auth: AuthContext, code: string) {
    const user = await this.db.prisma.user.findUniqueOrThrow({ where: { id: auth.userId } });
    if (!user.mfaEnabled || !user.mfaSecretEnc) return;
    if (!authenticator.check(code, this.crypto.decrypt(user.mfaSecretEnc))) {
      throw new BadRequestException({ message: 'Invalid code', code: 'MFA_INVALID', details: [{ path: 'code', message: 'Invalid code' }] });
    }
    await this.db.prisma.user.update({ where: { id: user.id }, data: { mfaEnabled: false, mfaSecretEnc: null } });
  }

  // ───────────── Helpers used by other modules ─────────────

  /** Creates a user for an accepted invitation (email is verified by possession of the link). */
  async createInvitedUser(tx: import('../../core/db/db.service').Tx, email: string, input: Required<Pick<AcceptInvitationInput, 'firstName' | 'lastName' | 'password'>>) {
    return tx.user.create({
      data: {
        email,
        firstName: input.firstName,
        lastName: input.lastName,
        passwordHash: await this.passwords.hash(input.password),
        emailVerifiedAt: new Date(),
      },
    });
  }

  async verifyUserPassword(userId: string, password: string) {
    const user = await this.db.prisma.user.findUnique({ where: { id: userId } });
    return this.passwords.verify(user?.passwordHash, password);
  }

  private async recordAttempt(email: string, meta: SessionMeta, success: boolean, reason?: string) {
    await this.db.prisma.loginAttempt.create({ data: { email, ip: meta.ip, success, reason } });
  }
}
