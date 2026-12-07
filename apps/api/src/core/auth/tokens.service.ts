import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'node:crypto';
import type { CookieOptions, Response } from 'express';
import { loadEnv } from '../config/env';
import { CryptoService } from '../crypto/crypto.service';
import { isSecureRequest } from '../http/secure-request';
import { PrismaService } from '../db/prisma.service';
import type { Tx } from '../db/db.service';

export const REFRESH_COOKIE = 'splec_rt';
const REFRESH_COOKIE_PATH = '/api/v1/auth';
/** Concurrent refreshes (e.g. two tabs) within this window don't trigger reuse detection. */
const ROTATION_GRACE_MS = 30_000;

export interface AccessTokenPayload {
  sub: string;
  tid: string | null;
  mid: string | null;
  fid: string;
  typ: 'access';
}

interface MfaTokenPayload {
  sub: string;
  typ: 'mfa';
}

export interface SessionMeta {
  ip?: string;
  userAgent?: string;
}

@Injectable()
export class TokensService {
  private readonly env = loadEnv();

  constructor(
    private readonly jwt: JwtService,
    private readonly crypto: CryptoService,
    private readonly prisma: PrismaService,
  ) {}

  get accessTtlSeconds() {
    return this.env.ACCESS_TOKEN_TTL_SECONDS;
  }

  async signAccessToken(p: { userId: string; tenantId: string | null; membershipId: string | null; familyId: string }) {
    const payload: AccessTokenPayload = { sub: p.userId, tid: p.tenantId, mid: p.membershipId, fid: p.familyId, typ: 'access' };
    return this.jwt.signAsync(payload, { expiresIn: this.env.ACCESS_TOKEN_TTL_SECONDS });
  }

  async verifyAccessToken(token: string): Promise<AccessTokenPayload> {
    try {
      const payload = await this.jwt.verifyAsync<AccessTokenPayload>(token);
      if (payload.typ !== 'access') throw new Error('wrong token type');
      return payload;
    } catch {
      throw new UnauthorizedException({ message: 'Your session has expired. Please sign in again.', code: 'TOKEN_INVALID' });
    }
  }

  async signMfaToken(userId: string) {
    const payload: MfaTokenPayload = { sub: userId, typ: 'mfa' };
    return this.jwt.signAsync(payload, { expiresIn: 300 });
  }

  async verifyMfaToken(token: string): Promise<string> {
    try {
      const payload = await this.jwt.verifyAsync<MfaTokenPayload>(token);
      if (payload.typ !== 'mfa') throw new Error('wrong token type');
      return payload.sub;
    } catch {
      throw new UnauthorizedException({ message: 'Verification expired. Please sign in again.', code: 'MFA_TOKEN_INVALID' });
    }
  }

  /** Creates a refresh-token session (new family unless `familyId` is given). */
  async createSession(
    db: Tx | PrismaService,
    p: { userId: string; activeTenantId: string | null; familyId?: string } & SessionMeta,
  ) {
    const refreshToken = this.crypto.randomToken(48);
    const session = await db.userSession.create({
      data: {
        userId: p.userId,
        familyId: p.familyId ?? randomUUID(),
        refreshTokenHash: this.crypto.sha256(refreshToken),
        activeTenantId: p.activeTenantId,
        ip: p.ip,
        userAgent: p.userAgent?.slice(0, 300),
        expiresAt: new Date(Date.now() + this.env.REFRESH_TOKEN_TTL_DAYS * 86_400_000),
      },
    });
    return { refreshToken, session };
  }

  /**
   * Rotates a refresh token. Presenting an already-rotated token outside the grace window
   * is treated as theft: the whole session family is revoked.
   */
  async rotate(refreshToken: string, meta: SessionMeta) {
    const hash = this.crypto.sha256(refreshToken);
    const existing = await this.prisma.userSession.findUnique({ where: { refreshTokenHash: hash } });
    if (!existing) throw this.invalid();
    if (existing.expiresAt < new Date()) throw this.invalid();
    if (existing.revokedAt) {
      const withinGrace =
        existing.revokedReason === 'rotated' && Date.now() - existing.revokedAt.getTime() < ROTATION_GRACE_MS;
      if (!withinGrace) {
        await this.revokeFamily(existing.familyId, 'reuse_detected');
        throw this.invalid();
      }
    }
    return this.prisma.$transaction(async (tx) => {
      if (!existing.revokedAt) {
        await tx.userSession.update({
          where: { id: existing.id },
          data: { revokedAt: new Date(), revokedReason: 'rotated', lastUsedAt: new Date() },
        });
      }
      const created = await this.createSession(tx, {
        userId: existing.userId,
        activeTenantId: existing.activeTenantId,
        familyId: existing.familyId,
        ...meta,
      });
      return { ...created, userId: existing.userId };
    });
  }

  async findFamilyByToken(refreshToken: string) {
    const s = await this.prisma.userSession.findUnique({ where: { refreshTokenHash: this.crypto.sha256(refreshToken) } });
    return s?.familyId ?? null;
  }

  async revokeFamily(familyId: string, reason: string) {
    await this.prisma.userSession.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: new Date(), revokedReason: reason },
    });
  }

  async revokeAllForUser(userId: string, reason: string, exceptFamilyId?: string) {
    await this.prisma.userSession.updateMany({
      where: { userId, revokedAt: null, ...(exceptFamilyId ? { familyId: { not: exceptFamilyId } } : {}) },
      data: { revokedAt: new Date(), revokedReason: reason },
    });
  }

  async setFamilyTenant(familyId: string, tenantId: string | null) {
    await this.prisma.userSession.updateMany({ where: { familyId, revokedAt: null }, data: { activeTenantId: tenantId } });
  }

  /** `secure` follows the request's transport so login works on HTTPS and on plain-HTTP localhost. */
  private cookieOptions(res: Response): CookieOptions {
    return {
      httpOnly: true,
      secure: isSecureRequest(res.req),
      sameSite: 'strict',
      path: REFRESH_COOKIE_PATH,
    };
  }

  setRefreshCookie(res: Response, token: string) {
    res.cookie(REFRESH_COOKIE, token, { ...this.cookieOptions(res), maxAge: this.env.REFRESH_TOKEN_TTL_DAYS * 86_400_000 });
  }

  clearRefreshCookie(res: Response) {
    res.clearCookie(REFRESH_COOKIE, this.cookieOptions(res));
  }

  private invalid() {
    return new UnauthorizedException({ message: 'Your session has expired. Please sign in again.', code: 'REFRESH_INVALID' });
  }
}
