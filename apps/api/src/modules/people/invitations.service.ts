import { BadRequestException, GoneException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type {
  AcceptInvitationInput,
  CreateInvitationResponse,
  createInvitationSchema,
  InvitationDto,
  InvitationLookupDto,
  InvitationStatus,
} from '@splec/shared';
import type { z } from 'zod';
import { memberInclude, toMemberRef } from '../../common/members';
import { AuditService } from '../../core/audit/audit.service';
import { requireAuth } from '../../core/auth/auth.decorators';
import type { SessionMeta } from '../../core/auth/tokens.service';
import { loadEnv } from '../../core/config/env';
import { CryptoService } from '../../core/crypto/crypto.service';
import { Db, type Tx } from '../../core/db/db.service';
import { assertFound, conflict, forbidden } from '../../core/errors/app-errors';
import { EventsService } from '../../core/events/events.service';
import { MailService } from '../../core/mail/mail.service';
import { AuthService, type IssuedSession } from '../auth/auth.service';
import { nextEmployeeCode } from './employees.service';
import { badRequest, fullName } from './people.util';
import { assertSeatsAvailable } from './seats';

type CreateInvitationData = z.output<typeof createInvitationSchema>;

const INVITE_TTL_MS = 7 * 86_400_000;

const invitationInclude = {
  role: { select: { id: true, key: true, name: true } },
  department: { select: { id: true, name: true } },
  invitedBy: { include: memberInclude },
} satisfies Prisma.InvitationInclude;

type InvitationRow = Prisma.InvitationGetPayload<{ include: typeof invitationInclude }>;

function effectiveStatus(i: { status: InvitationStatus; expiresAt: Date }): InvitationStatus {
  return i.status === 'PENDING' && i.expiresAt <= new Date() ? 'EXPIRED' : i.status;
}

function toInvitationDto(i: InvitationRow): InvitationDto {
  return {
    id: i.id,
    email: i.email,
    role: i.role,
    department: i.department,
    designation: i.designation,
    invitedBy: toMemberRef(i.invitedBy),
    status: effectiveStatus(i),
    expiresAt: i.expiresAt.toISOString(),
    acceptedAt: i.acceptedAt?.toISOString() ?? null,
    createdAt: i.createdAt.toISOString(),
  };
}

const invalidLink = () =>
  new NotFoundException({ message: 'This invitation link is invalid. Ask your administrator for a new one.', code: 'INVITATION_INVALID' });

@Injectable()
export class InvitationsService {
  private readonly env = loadEnv();

  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly events: EventsService,
    private readonly crypto: CryptoService,
    private readonly mail: MailService,
    private readonly auth: AuthService,
  ) {}

  private inviteUrl(token: string) {
    return `${this.env.APP_URL}/invite/${token}`;
  }

  list(status?: InvitationStatus): Promise<InvitationDto[]> {
    const auth = requireAuth();
    const now = new Date();
    const where: Prisma.InvitationWhereInput = { tenantId: auth.tenantId! };
    if (status === 'PENDING') Object.assign(where, { status: 'PENDING', expiresAt: { gt: now } });
    else if (status === 'EXPIRED') Object.assign(where, { OR: [{ status: 'EXPIRED' }, { status: 'PENDING', expiresAt: { lte: now } }] });
    else if (status) where.status = status;
    return this.db.tenant(async (tx) => {
      const rows = await tx.invitation.findMany({ where, include: invitationInclude, orderBy: { createdAt: 'desc' }, take: 500 });
      return rows.map(toInvitationDto);
    });
  }

  async create(input: CreateInvitationData): Promise<CreateInvitationResponse> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    const token = this.crypto.randomToken(32);
    const result = await this.db.tenant(async (tx) => {
      const role = await tx.role.findFirst({ where: { id: input.roleId, tenantId } });
      if (!role) throw badRequest('Role not found', 'INVALID_REFERENCE', [{ path: 'roleId', message: 'Role not found' }]);
      if (role.key === 'owner') {
        throw forbidden('People cannot be invited as owner. Invite them with another role; ownership transfer is a separate action.', 'OWNER_ROLE_RESERVED');
      }
      if (input.departmentId && !(await tx.department.findFirst({ where: { id: input.departmentId, tenantId } }))) {
        throw badRequest('Department not found', 'INVALID_REFERENCE', [{ path: 'departmentId', message: 'Department not found' }]);
      }
      const member = await tx.membership.findFirst({
        where: { tenantId, status: 'ACTIVE', user: { email: input.email } },
        select: { id: true },
      });
      if (member) throw conflict(`${input.email} is already an active member of this company`, 'ALREADY_MEMBER');
      const pending = await tx.invitation.findFirst({
        where: { tenantId, email: input.email, status: 'PENDING', expiresAt: { gt: new Date() } },
      });
      if (pending) throw conflict(`${input.email} already has a pending invitation — resend or revoke it instead`, 'INVITATION_PENDING');
      // Stale (expired) pending invitations no longer count; mark them so the list stays accurate.
      await tx.invitation.updateMany({ where: { tenantId, email: input.email, status: 'PENDING' }, data: { status: 'EXPIRED' } });
      if (role.key !== 'client') await assertSeatsAvailable(tx, tenantId);

      const created = await tx.invitation.create({
        data: {
          tenantId,
          email: input.email,
          roleId: role.id,
          departmentId: input.departmentId ?? null,
          designation: input.designation ?? null,
          invitedById: auth.membershipId!,
          tokenHash: this.crypto.sha256(token),
          expiresAt: new Date(Date.now() + INVITE_TTL_MS),
        },
        include: invitationInclude,
      });
      await this.audit.record(tx, {
        action: 'invitation.created',
        entityType: 'invitation',
        entityId: created.id,
        summary: `Invited ${created.email} as ${role.name}`,
      });
      await this.events.publish(tx, 'member.invited', { invitationId: created.id, email: created.email, roleKey: role.key });
      const company = await tx.companyProfile.findUnique({ where: { tenantId }, select: { displayName: true } });
      return { invitation: created, companyName: company?.displayName ?? 'your company', roleName: role.name };
    });
    const emailSent = await this.sendInviteEmail(result.invitation.email, token, result.companyName, result.roleName, auth.name);
    return { invitation: toInvitationDto(result.invitation), inviteUrl: this.inviteUrl(token), emailSent };
  }

  private async sendInviteEmail(email: string, token: string, companyName: string, roleName: string, inviter: string) {
    if (!this.mail.enabled) return false;
    await this.mail.send({
      to: email,
      subject: `${inviter} invited you to join ${companyName} on Splec Business Suite`,
      text: `Hi,\n\n${inviter} has invited you to join ${companyName} as ${roleName}.\n\nThis invitation expires in 7 days and can only be used once.`,
      action: { label: 'Accept invitation', url: this.inviteUrl(token) },
    });
    return true;
  }

  private async loadForAction(tx: Tx, id: string) {
    const auth = requireAuth();
    return assertFound(await tx.invitation.findFirst({ where: { id, tenantId: auth.tenantId! }, include: invitationInclude }), 'Invitation');
  }

  revoke(id: string): Promise<InvitationDto> {
    return this.db.tenant(async (tx) => {
      const inv = await this.loadForAction(tx, id);
      if (inv.status !== 'PENDING') {
        throw conflict(`This invitation is already ${inv.status.toLowerCase()}`, 'INVITATION_NOT_PENDING');
      }
      const updated = await tx.invitation.update({ where: { id }, data: { status: 'REVOKED' }, include: invitationInclude });
      await this.audit.record(tx, { action: 'invitation.revoked', entityType: 'invitation', entityId: id, summary: `Revoked invitation for ${inv.email}` });
      return toInvitationDto(updated);
    });
  }

  async resend(id: string): Promise<CreateInvitationResponse> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    const token = this.crypto.randomToken(32);
    const result = await this.db.tenant(async (tx) => {
      const inv = await this.loadForAction(tx, id);
      if (inv.status !== 'PENDING' && inv.status !== 'EXPIRED') {
        throw conflict(`This invitation was ${inv.status.toLowerCase()} and cannot be resent`, 'INVITATION_NOT_PENDING');
      }
      const member = await tx.membership.findFirst({ where: { tenantId, status: 'ACTIVE', user: { email: inv.email } }, select: { id: true } });
      if (member) throw conflict(`${inv.email} is already an active member of this company`, 'ALREADY_MEMBER');
      // An expired invitation no longer holds a seat, so re-check the plan limit before reviving it.
      if (effectiveStatus(inv) === 'EXPIRED' && inv.role.key !== 'client') await assertSeatsAvailable(tx, tenantId);
      const updated = await tx.invitation.update({
        where: { id },
        data: { status: 'PENDING', tokenHash: this.crypto.sha256(token), expiresAt: new Date(Date.now() + INVITE_TTL_MS) },
        include: invitationInclude,
      });
      await this.audit.record(tx, { action: 'invitation.resent', entityType: 'invitation', entityId: id, summary: `Resent invitation to ${inv.email}` });
      const company = await tx.companyProfile.findUnique({ where: { tenantId }, select: { displayName: true } });
      return { invitation: updated, companyName: company?.displayName ?? 'your company' };
    });
    const emailSent = await this.sendInviteEmail(result.invitation.email, token, result.companyName, result.invitation.role.name, auth.name);
    return { invitation: toInvitationDto(result.invitation), inviteUrl: this.inviteUrl(token), emailSent };
  }

  // ───────────── Public token flow ─────────────

  private findByToken(token: string) {
    if (!token || token.length < 20 || token.length > 200) throw invalidLink();
    return this.db.system('invitation token lookup', (tx) =>
      tx.invitation.findUnique({
        where: { tokenHash: this.crypto.sha256(token) },
        include: {
          role: { select: { id: true, key: true, name: true } },
          tenant: { select: { id: true, name: true, deletedAt: true, status: true, profile: { select: { displayName: true } } } },
          invitedBy: { include: memberInclude },
        },
      }),
    );
  }

  private assertUsable(inv: Awaited<ReturnType<InvitationsService['findByToken']>>) {
    if (!inv || inv.tenant.deletedAt) throw invalidLink();
    if (inv.status === 'ACCEPTED') throw new GoneException({ message: 'This invitation has already been used. Sign in to continue.', code: 'INVITATION_USED' });
    if (inv.status === 'REVOKED') throw new GoneException({ message: 'This invitation was revoked by the company.', code: 'INVITATION_REVOKED' });
    if (inv.status === 'EXPIRED' || inv.expiresAt <= new Date()) {
      throw new GoneException({ message: 'This invitation has expired. Ask your administrator to resend it.', code: 'INVITATION_EXPIRED' });
    }
    if (inv.tenant.status === 'SUSPENDED' || inv.tenant.status === 'CANCELLED') {
      throw new GoneException({ message: 'This company account is not active.', code: 'TENANT_SUSPENDED' });
    }
    return inv;
  }

  async lookup(token: string): Promise<InvitationLookupDto> {
    const inv = this.assertUsable(await this.findByToken(token));
    const user = await this.db.prisma.user.findUnique({ where: { email: inv.email }, select: { id: true } });
    return {
      email: inv.email,
      tenantName: inv.tenant.profile?.displayName ?? inv.tenant.name,
      roleName: inv.role.name,
      invitedByName: inv.invitedBy ? fullName(inv.invitedBy.user) : null,
      expiresAt: inv.expiresAt.toISOString(),
      userExists: !!user,
    };
  }

  async accept(token: string, input: AcceptInvitationInput, meta: SessionMeta): Promise<IssuedSession> {
    const inv = this.assertUsable(await this.findByToken(token));
    const tenantId = inv.tenantId;
    const existing = await this.db.prisma.user.findUnique({ where: { email: inv.email } });

    if (existing) {
      if (!input.password) {
        throw new BadRequestException({ message: 'Enter your password to join', code: 'VALIDATION_ERROR', details: [{ path: 'password', message: 'Required' }] });
      }
      if (existing.status !== 'ACTIVE' || !(await this.auth.verifyUserPassword(existing.id, input.password))) {
        throw new BadRequestException({
          message: 'Incorrect password',
          code: 'INVALID_PASSWORD',
          details: [{ path: 'password', message: 'Incorrect password' }],
        });
      }
    } else {
      const missing = (['firstName', 'lastName', 'password'] as const).filter((k) => !input[k]);
      if (missing.length) {
        throw new BadRequestException({
          message: 'Enter your name and choose a password',
          code: 'VALIDATION_ERROR',
          details: missing.map((path) => ({ path, message: 'Required' })),
        });
      }
    }

    const userId = await this.db.tenant(
      async (tx) => {
        // Re-check inside the transaction and claim the invitation atomically (single use).
        const claimed = await tx.invitation.updateMany({
          where: { id: inv.id, tenantId, status: 'PENDING', expiresAt: { gt: new Date() } },
          data: { status: 'ACCEPTED', acceptedAt: new Date() },
        });
        if (claimed.count !== 1) throw new GoneException({ message: 'This invitation is no longer valid.', code: 'INVITATION_USED' });

        const user =
          existing ??
          (await this.auth.createInvitedUser(tx, inv.email, {
            firstName: input.firstName!,
            lastName: input.lastName!,
            password: input.password!,
          }));
        if (existing && !existing.emailVerifiedAt) {
          await tx.user.update({ where: { id: existing.id }, data: { emailVerifiedAt: new Date() } });
        }
        // The invited role may have been deleted meanwhile; fall back to the default employee role
        // (or the client role for client-portal invitations — never escalate a client to staff).
        const role =
          (await tx.role.findFirst({ where: { id: inv.roleId, tenantId } })) ??
          assertFound(await tx.role.findFirst({ where: { tenantId, key: inv.clientId ? 'client' : 'employee' } }), 'Role');

        const prior = await tx.membership.findFirst({ where: { tenantId, userId: user.id } });
        if (prior?.status === 'ACTIVE') throw conflict('You are already a member of this company', 'ALREADY_MEMBER');
        const membership = prior
          ? await tx.membership.update({ where: { id: prior.id }, data: { status: 'ACTIVE', roleId: role.id, joinedAt: new Date() } })
          : await tx.membership.create({ data: { tenantId, userId: user.id, roleId: role.id } });

        // Client-portal invitation: grant access to that client's portal (client users get no employee profile).
        const client = inv.clientId ? await tx.client.findFirst({ where: { id: inv.clientId, tenantId, deletedAt: null }, select: { id: true } }) : null;
        if (inv.clientId && !client) throw new GoneException({ message: 'This invitation is no longer valid. Ask your contact for a new one.', code: 'INVITATION_INVALID' });
        if (client) {
          await tx.clientPortalAccess.upsert({
            where: { membershipId: membership.id },
            create: { tenantId, membershipId: membership.id, clientId: client.id, createdById: inv.invitedById },
            update: { clientId: client.id },
          });
        }
        const department = inv.departmentId ? await tx.department.findFirst({ where: { id: inv.departmentId, tenantId } }) : null;
        const profile = await tx.employeeProfile.findUnique({ where: { membershipId: membership.id } });
        if (client) {
          // Client users are not employees: no employee profile or code.
        } else if (profile) {
          await tx.employeeProfile.update({
            where: { membershipId: membership.id },
            data: {
              employmentStatus: 'ACTIVE',
              exitDate: null,
              ...(department ? { departmentId: department.id } : {}),
              ...(inv.designation ? { designation: inv.designation } : {}),
            },
          });
        } else {
          await tx.employeeProfile.create({
            data: {
              tenantId,
              membershipId: membership.id,
              employeeCode: await nextEmployeeCode(tx, tenantId),
              departmentId: department?.id ?? null,
              designation: inv.designation,
              joiningDate: new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`),
            },
          });
        }
        await this.audit.record(tx, {
          tenantId,
          action: 'invitation.accepted',
          actor: { userId: user.id, name: fullName(user) },
          entityType: 'invitation',
          entityId: inv.id,
          summary: `${fullName(user)} (${user.email}) accepted the invitation as ${role.name}`,
        });
        await this.events.publish(
          tx,
          'member.joined',
          { membershipId: membership.id, userId: user.id, email: user.email, roleKey: role.key, invitationId: inv.id },
          { tenantId },
        );
        return user.id;
      },
      { tenantId, userId: existing?.id ?? '' },
    );
    return this.auth.issueSession(userId, meta, tenantId);
  }
}
