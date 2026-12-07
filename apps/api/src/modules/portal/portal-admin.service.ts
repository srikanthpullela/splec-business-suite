import { BadRequestException, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  ROLE_TEMPLATE_BY_KEY,
  type ClientPortalUsersDto,
  type InvitationStatus,
  type InvitePortalUser,
  type InvitePortalUserResponse,
  type PortalAdminClientsQuery,
  type PortalAdminCommentDto,
  type PortalAdminProjectDto,
  type PortalAdminProjectsQuery,
  type PortalAdminTaskDto,
  type PortalClientSummaryDto,
  type PortalContactOptionDto,
  type PortalInvitationDto,
  type PortalUserDto,
  type UpdatePortalProjectInput,
  type UpdatePortalTaskInput,
} from '@splec/shared';
import { AuditService } from '../../core/audit/audit.service';
import { requireAuth } from '../../core/auth/auth.decorators';
import type { AuthContext } from '../../core/context/request-context';
import { loadEnv } from '../../core/config/env';
import { CryptoService } from '../../core/crypto/crypto.service';
import { Db, type Tx } from '../../core/db/db.service';
import { conflict, notFound } from '../../core/errors/app-errors';
import { EventsService } from '../../core/events/events.service';
import { MailService } from '../../core/mail/mail.service';
import { DeliveryAccess } from '../delivery/delivery-access';
import { PortalNotifier } from './portal-notifier.service';
import { authorKind, authorSelect, excerpt, isPortalOnlyRole, portalTaskLink } from './portal.scope';

const INVITE_TTL_MS = 7 * 86_400_000;

const invitationSelect = {
  id: true,
  email: true,
  status: true,
  expiresAt: true,
  createdAt: true,
  invitedBy: { select: { user: { select: { firstName: true, lastName: true } } } },
} satisfies Prisma.InvitationSelect;
type InvitationRow = Prisma.InvitationGetPayload<{ select: typeof invitationSelect }>;

function effectiveStatus(i: { status: InvitationStatus; expiresAt: Date }): InvitationStatus {
  return i.status === 'PENDING' && i.expiresAt <= new Date() ? 'EXPIRED' : i.status;
}

function toInvitationDto(i: InvitationRow): PortalInvitationDto {
  return {
    id: i.id,
    email: i.email,
    status: effectiveStatus(i),
    expiresAt: i.expiresAt.toISOString(),
    createdAt: i.createdAt.toISOString(),
    invitedByName: `${i.invitedBy.user.firstName} ${i.invitedBy.user.lastName}`.trim() || null,
  };
}

const fullName = (u: { firstName: string; lastName: string }) => `${u.firstName} ${u.lastName}`.trim();
const badRequest = (message: string, code: string) => new BadRequestException({ message, code });

/** Staff side of the client portal: who can sign in for a client, and what each client can see. */
@Injectable()
export class PortalAdminService {
  private readonly env = loadEnv();

  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly events: EventsService,
    private readonly crypto: CryptoService,
    private readonly mail: MailService,
    private readonly access: DeliveryAccess,
    private readonly notifier: PortalNotifier,
  ) {}

  private inviteUrl(token: string) {
    return `${this.env.APP_URL.replace(/\/$/, '')}/invite/${token}`;
  }

  // ─────────────────────────── Clients & portal users ───────────────────────────

  listClients(q: PortalAdminClientsQuery): Promise<PortalClientSummaryDto[]> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const clients = await tx.client.findMany({
        where: { tenantId, deletedAt: null, ...(q.q ? { name: { contains: q.q, mode: 'insensitive' as const } } : {}) },
        select: { id: true, name: true, status: true },
        orderBy: { name: 'asc' },
        take: 500,
      });
      if (!clients.length) return [];
      const ids = clients.map((c) => c.id);
      const [access, invites, projects] = await Promise.all([
        tx.clientPortalAccess.findMany({
          where: { tenantId, clientId: { in: ids } },
          select: { clientId: true, membership: { select: { status: true, lastActiveAt: true } } },
        }),
        tx.invitation.groupBy({ by: ['clientId'], where: { tenantId, clientId: { in: ids }, status: 'PENDING', expiresAt: { gt: new Date() } }, _count: { _all: true } }),
        tx.project.groupBy({ by: ['clientId', 'clientPortalVisible'], where: { tenantId, deletedAt: null, clientId: { in: ids } }, _count: { _all: true } }),
      ]);
      const rows = clients.map((c): PortalClientSummaryDto => {
        const mine = access.filter((a) => a.clientId === c.id);
        const last = mine.reduce<Date | null>((acc, a) => (a.membership.lastActiveAt && (!acc || a.membership.lastActiveAt > acc) ? a.membership.lastActiveAt : acc), null);
        const proj = projects.filter((p) => p.clientId === c.id);
        return {
          id: c.id,
          name: c.name,
          status: c.status,
          activeUsers: mine.filter((a) => a.membership.status === 'ACTIVE').length,
          pendingInvitations: invites.find((i) => i.clientId === c.id)?._count._all ?? 0,
          visibleProjects: proj.filter((p) => p.clientPortalVisible).reduce((n, p) => n + p._count._all, 0),
          totalProjects: proj.reduce((n, p) => n + p._count._all, 0),
          lastActiveAt: last?.toISOString() ?? null,
        };
      });
      const engaged = (r: PortalClientSummaryDto) => (r.activeUsers + r.pendingInvitations > 0 ? 1 : 0);
      return rows.sort((a, b) => engaged(b) - engaged(a) || a.name.localeCompare(b.name));
    });
  }

  listUsers(clientId: string): Promise<ClientPortalUsersDto> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => this.usersOf(tx, auth.tenantId!, await this.loadClient(tx, auth.tenantId!, clientId)));
  }

  async invite(clientId: string, input: InvitePortalUser): Promise<InvitePortalUserResponse> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    const token = this.crypto.randomToken(32);
    const result = await this.db.tenant(async (tx) => {
      const client = await this.loadClient(tx, tenantId, clientId);
      const role = await this.clientRole(tx, tenantId);
      const member = await tx.membership.findFirst({
        where: { tenantId, user: { email: input.email } },
        select: { status: true, portalAccess: { select: { clientId: true } } },
      });
      if (member?.status === 'ACTIVE') {
        if (member.portalAccess?.clientId === client.id) throw conflict(`${input.email} already has access to ${client.name}'s portal`, 'ALREADY_PORTAL_USER');
        if (member.portalAccess) throw conflict(`${input.email} already uses the client portal for another client`, 'PORTAL_USER_OTHER_CLIENT');
        throw conflict(`${input.email} is a member of your team. Team members can't also be invited as client users.`, 'ALREADY_MEMBER');
      }
      const pending = await tx.invitation.findFirst({ where: { tenantId, email: input.email, status: 'PENDING', expiresAt: { gt: new Date() } } });
      if (pending) {
        throw conflict(
          pending.clientId === client.id
            ? `${input.email} already has a pending invitation — resend or revoke it instead`
            : `${input.email} already has a pending invitation to your company`,
          'INVITATION_PENDING',
        );
      }
      // Stale (expired) pending invitations no longer count; mark them so lists stay accurate.
      await tx.invitation.updateMany({ where: { tenantId, email: input.email, status: 'PENDING' }, data: { status: 'EXPIRED' } });
      const created = await tx.invitation.create({
        data: {
          tenantId,
          email: input.email,
          roleId: role.id,
          clientId: client.id,
          invitedById: auth.membershipId!,
          tokenHash: this.crypto.sha256(token),
          expiresAt: new Date(Date.now() + INVITE_TTL_MS),
        },
        select: invitationSelect,
      });
      await this.audit.record(tx, {
        action: 'portal.user_invited',
        entityType: 'client',
        entityId: client.id,
        summary: `Invited ${input.email} to ${client.name}'s client portal`,
      });
      await this.events.publish(tx, 'member.invited', { invitationId: created.id, email: created.email, roleKey: role.key, clientId: client.id });
      return { invitation: created, client, company: await this.company(tx, tenantId) };
    });
    const emailSent = await this.sendInvite(result.invitation.email, input.name ?? null, token, result.client.name, result.company, auth.name);
    return { invitation: toInvitationDto(result.invitation), inviteUrl: this.inviteUrl(token), emailSent };
  }

  async resendInvitation(clientId: string, invitationId: string): Promise<InvitePortalUserResponse> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    const token = this.crypto.randomToken(32);
    const result = await this.db.tenant(async (tx) => {
      const client = await this.loadClient(tx, tenantId, clientId);
      const inv = await tx.invitation.findFirst({ where: { id: invitationId, tenantId, clientId: client.id } });
      if (!inv) throw notFound('Invitation');
      if (inv.status !== 'PENDING' && inv.status !== 'EXPIRED') {
        throw conflict(`This invitation was ${inv.status.toLowerCase()} and cannot be resent`, 'INVITATION_NOT_PENDING');
      }
      const member = await tx.membership.findFirst({ where: { tenantId, status: 'ACTIVE', user: { email: inv.email } }, select: { id: true } });
      if (member) throw conflict(`${inv.email} is already an active member of your company`, 'ALREADY_MEMBER');
      const role = await this.clientRole(tx, tenantId);
      const updated = await tx.invitation.update({
        where: { id: inv.id },
        data: { status: 'PENDING', roleId: role.id, tokenHash: this.crypto.sha256(token), expiresAt: new Date(Date.now() + INVITE_TTL_MS) },
        select: invitationSelect,
      });
      await this.audit.record(tx, { action: 'portal.invitation_resent', entityType: 'client', entityId: client.id, summary: `Resent the client portal invitation to ${inv.email}` });
      return { invitation: updated, client, company: await this.company(tx, tenantId) };
    });
    const emailSent = await this.sendInvite(result.invitation.email, null, token, result.client.name, result.company, auth.name);
    return { invitation: toInvitationDto(result.invitation), inviteUrl: this.inviteUrl(token), emailSent };
  }

  revokeInvitation(clientId: string, invitationId: string): Promise<void> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const client = await this.loadClient(tx, tenantId, clientId);
      const inv = await tx.invitation.findFirst({ where: { id: invitationId, tenantId, clientId: client.id } });
      if (!inv) throw notFound('Invitation');
      if (inv.status !== 'PENDING' && inv.status !== 'EXPIRED') throw conflict(`This invitation is already ${inv.status.toLowerCase()}`, 'INVITATION_NOT_PENDING');
      await tx.invitation.update({ where: { id: inv.id }, data: { status: 'REVOKED' } });
      await this.audit.record(tx, { action: 'portal.invitation_revoked', entityType: 'client', entityId: client.id, summary: `Revoked the client portal invitation for ${inv.email}` });
    });
  }

  /** Removes portal access and suspends the client user's membership — effective on their next request. */
  revokeUser(clientId: string, membershipId: string): Promise<void> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const client = await this.loadClient(tx, tenantId, clientId);
      const access = await tx.clientPortalAccess.findFirst({
        where: { tenantId, clientId: client.id, membershipId },
        select: { id: true, membership: { select: { id: true, isOwner: true, status: true, role: { select: { permissions: true } }, user: { select: { id: true, email: true, firstName: true, lastName: true } } } } },
      });
      if (!access) throw notFound('Portal user');
      const m = access.membership;
      await tx.clientPortalAccess.delete({ where: { id: access.id } });
      // Only portal-only memberships are suspended; a team membership never loses staff access here.
      const suspend = !m.isOwner && isPortalOnlyRole(m.role.permissions);
      if (suspend && m.status === 'ACTIVE') await tx.membership.update({ where: { id: m.id }, data: { status: 'SUSPENDED' } });
      await this.audit.record(tx, {
        action: 'portal.user_revoked',
        entityType: 'client',
        entityId: client.id,
        summary: `Revoked ${fullName(m.user)} (${m.user.email}) from ${client.name}'s client portal`,
      });
      if (suspend) {
        await this.events.publish(tx, 'member.removed', { membershipId: m.id, userId: m.user.id, email: m.user.email, clientId: client.id, reason: 'portal_access_revoked' });
      }
    });
  }

  // ─────────────────────────── Project & task visibility ───────────────────────────

  listProjects(q: PortalAdminProjectsQuery): Promise<PortalAdminProjectDto[]> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const rows = await tx.project.findMany({
        where: { AND: [this.access.projectWhere(auth), q.clientId ? { clientId: q.clientId } : { clientId: { not: null } }] },
        select: this.projectSelect(auth),
        orderBy: [{ name: 'asc' }],
        take: 500,
      });
      return this.toProjectDtos(tx, auth, rows);
    });
  }

  updateProject(id: string, input: UpdatePortalProjectInput): Promise<PortalAdminProjectDto> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const project = await this.access.visibleProject(tx, auth, id);
      this.access.assertCanManage(auth, project);
      if (input.clientPortalVisible && !project.clientId) {
        throw badRequest('Link this project to a client before sharing it in the client portal', 'PROJECT_HAS_NO_CLIENT');
      }
      if (project.clientPortalVisible !== input.clientPortalVisible) {
        const changes = { clientPortalVisible: { from: project.clientPortalVisible, to: input.clientPortalVisible } };
        await tx.project.update({ where: { id: project.id }, data: { clientPortalVisible: input.clientPortalVisible } });
        await this.audit.record(tx, {
          action: 'project.portal_visibility_changed',
          entityType: 'project',
          entityId: project.id,
          summary: `${input.clientPortalVisible ? 'Shared' : 'Hid'} ${project.code} · ${project.name} ${input.clientPortalVisible ? 'in' : 'from'} the client portal`,
          changes,
        });
        await this.events.publish(tx, 'project.updated', { projectId: project.id, code: project.code, name: project.name, changes, actorMembershipId: auth.membershipId });
      }
      const row = await tx.project.findFirstOrThrow({ where: { id: project.id, tenantId: auth.tenantId! }, select: this.projectSelect(auth) });
      return (await this.toProjectDtos(tx, auth, [row]))[0]!;
    });
  }

  getTask(id: string): Promise<PortalAdminTaskDto> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => this.taskDto(tx, auth, await this.visibleTask(tx, auth, id)));
  }

  updateTask(id: string, input: UpdatePortalTaskInput): Promise<PortalAdminTaskDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const task = await this.visibleTask(tx, auth, id);
      if (input.clientVisible && !task.project.clientId) {
        throw badRequest("Link this task's project to a client before sharing the task", 'PROJECT_HAS_NO_CLIENT');
      }
      if (task.clientVisible !== input.clientVisible) {
        const label = (v: boolean) => (v ? 'visible' : 'hidden');
        await tx.task.update({ where: { id: task.id }, data: { clientVisible: input.clientVisible } });
        await tx.taskActivity.create({
          data: {
            tenantId,
            taskId: task.id,
            actorId: auth.membershipId,
            type: 'UPDATED',
            data: { changes: { 'client visibility': { from: label(task.clientVisible), to: label(input.clientVisible) } } },
          },
        });
        await this.audit.record(tx, {
          action: 'task.client_visibility_changed',
          entityType: 'task',
          entityId: task.id,
          summary: `${input.clientVisible ? 'Shared' : 'Hid'} ${task.project.code}-${task.number} ${input.clientVisible ? 'with' : 'from'} ${task.project.client?.name ?? 'the client'}`,
          changes: { clientVisible: { from: task.clientVisible, to: input.clientVisible } },
        });
      }
      return this.taskDto(tx, auth, { ...task, clientVisible: input.clientVisible });
    });
  }

  listTaskComments(id: string): Promise<PortalAdminCommentDto[]> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const task = await this.visibleTask(tx, auth, id);
      const rows = await tx.taskComment.findMany({
        where: { tenantId: auth.tenantId!, taskId: task.id, isInternal: false },
        orderBy: { createdAt: 'asc' },
        select: { id: true, body: true, createdAt: true, authorId: true, author: { select: authorSelect } },
        take: 500,
      });
      return rows.map((c) => ({
        id: c.id,
        body: c.body,
        author: c.author ? { name: fullName(c.author.user), kind: authorKind(c.author) } : null,
        isMine: c.authorId === auth.membershipId,
        createdAt: c.createdAt.toISOString(),
      }));
    });
  }

  /** A team reply in the client-visible discussion (isInternal = false). */
  replyToClient(id: string, body: string): Promise<PortalAdminCommentDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const task = await this.visibleTask(tx, auth, id);
      const clientId = task.project.clientId;
      if (!task.clientVisible || !task.project.clientPortalVisible || !clientId) {
        throw conflict('Share this task and its project in the client portal before replying to the client', 'TASK_NOT_SHARED');
      }
      const c = await tx.taskComment.create({
        data: { tenantId, taskId: task.id, authorId: auth.membershipId, body, isInternal: false },
        select: { id: true, body: true, createdAt: true, authorId: true, author: { select: authorSelect } },
      });
      const k = `${task.project.code}-${task.number}`;
      await tx.taskActivity.create({
        data: { tenantId, taskId: task.id, actorId: auth.membershipId, type: 'COMMENTED', data: { commentId: c.id, excerpt: body.slice(0, 140), clientVisible: true } },
      });
      await this.events.publish(tx, 'portal.comment_added', {
        taskId: task.id,
        key: k,
        title: task.title,
        projectId: task.projectId,
        clientId,
        commentId: c.id,
        authorMembershipId: auth.membershipId,
        authorType: 'TEAM',
        excerpt: body.slice(0, 280),
      });
      // Notify the people at the client who are part of this conversation (or all portal users when nobody is yet).
      const everyone = await this.notifier.clientRecipients(tx, tenantId, clientId);
      const commenters = await tx.taskComment.findMany({
        where: { tenantId, taskId: task.id, isInternal: false, authorId: { in: everyone } },
        select: { authorId: true },
        distinct: ['authorId'],
      });
      const involved = new Set([task.reporterId, ...commenters.map((x) => x.authorId)].filter((v): v is string => !!v && everyone.includes(v)));
      const recipients = involved.size ? [...involved] : everyone;
      const first = auth.name.split(' ')[0] || 'The team';
      const company = await this.company(tx, tenantId);
      await this.notifier.notify(
        tx,
        tenantId,
        recipients.map((recipientId) => ({
          recipientId,
          type: 'portal.comment_added',
          title: `${first} from ${company.name} replied on ${task.title}`,
          body: excerpt(body, 200),
          link: portalTaskLink(task),
          data: { taskId: task.id, commentId: c.id },
          dedupeKey: `portal.comment:${c.id}`,
        })),
      );
      return { id: c.id, body: c.body, author: c.author ? { name: fullName(c.author.user), kind: authorKind(c.author) } : null, isMine: true, createdAt: c.createdAt.toISOString() };
    });
  }

  // ─────────────────────────── Helpers ───────────────────────────

  private async loadClient(tx: Tx, tenantId: string, clientId: string) {
    const client = await tx.client.findFirst({ where: { id: clientId, tenantId, deletedAt: null }, select: { id: true, name: true } });
    if (!client) throw notFound('Client');
    return client;
  }

  private async company(tx: Tx, tenantId: string) {
    const p = await tx.companyProfile.findUnique({ where: { tenantId }, select: { displayName: true, email: true } });
    return { name: p?.displayName ?? 'your service provider', email: p?.email ?? null };
  }

  /** The tenant's portal-only `client` role (re-created from the template if missing). Never hands out staff permissions. */
  private async clientRole(tx: Tx, tenantId: string) {
    let role = await tx.role.findFirst({ where: { tenantId, key: 'client' } });
    if (!role) {
      const t = ROLE_TEMPLATE_BY_KEY.client;
      role = await tx.role.create({ data: { tenantId, key: t.key, name: t.name, description: t.description, isSystem: true, permissions: t.permissions } });
    }
    if (!isPortalOnlyRole(role.permissions)) {
      throw conflict(
        'The Client role must grant only "Access the client portal". Reset its permissions in Roles & permissions before inviting clients.',
        'CLIENT_ROLE_UNSAFE',
      );
    }
    return role;
  }

  private async usersOf(tx: Tx, tenantId: string, client: { id: string; name: string }): Promise<ClientPortalUsersDto> {
    const [access, invitations, contacts, visibleProjects] = await Promise.all([
      tx.clientPortalAccess.findMany({
        where: { tenantId, clientId: client.id },
        orderBy: { createdAt: 'asc' },
        select: {
          createdAt: true,
          membership: { select: { id: true, status: true, lastActiveAt: true, joinedAt: true, user: { select: { id: true, email: true, firstName: true, lastName: true } } } },
        },
      }),
      tx.invitation.findMany({ where: { tenantId, clientId: client.id, status: { in: ['PENDING', 'EXPIRED'] } }, select: invitationSelect, orderBy: { createdAt: 'desc' }, take: 100 }),
      tx.clientContact.findMany({
        where: { tenantId, clientId: client.id, email: { not: null } },
        select: { id: true, name: true, email: true, designation: true, isPrimary: true },
        orderBy: [{ isPrimary: 'desc' }, { name: 'asc' }],
        take: 100,
      }),
      tx.project.count({ where: { tenantId, clientId: client.id, deletedAt: null, clientPortalVisible: true } }),
    ]);
    const users: PortalUserDto[] = access.map((a) => ({
      membershipId: a.membership.id,
      userId: a.membership.user.id,
      name: fullName(a.membership.user),
      email: a.membership.user.email,
      status: a.membership.status,
      lastActiveAt: a.membership.lastActiveAt?.toISOString() ?? null,
      joinedAt: a.membership.joinedAt.toISOString(),
      grantedAt: a.createdAt.toISOString(),
    }));
    const userEmails = new Set(users.map((u) => u.email.toLowerCase()));
    // One row per email (the latest invitation), and none for people who already joined.
    const seen = new Set<string>();
    const invites = invitations
      .filter((i) => {
        const e = i.email.toLowerCase();
        if (userEmails.has(e) || seen.has(e)) return false;
        seen.add(e);
        return true;
      })
      .map(toInvitationDto);
    const invited = new Set(invites.filter((i) => i.status === 'PENDING').map((i) => i.email.toLowerCase()));
    const contactDtos: PortalContactOptionDto[] = contacts.map((c) => {
      const e = c.email!.toLowerCase();
      return { id: c.id, name: c.name, email: c.email!, designation: c.designation, isPrimary: c.isPrimary, portalStatus: userEmails.has(e) ? 'USER' : invited.has(e) ? 'INVITED' : null };
    });
    return { client, users, invitations: invites, contacts: contactDtos, visibleProjects };
  }

  private async sendInvite(email: string, name: string | null, token: string, clientName: string, company: { name: string; email: string | null }, inviter: string) {
    if (!this.mail.enabled) return false;
    await this.mail.send({
      to: email,
      subject: `${company.name} invited you to your client portal`,
      text:
        `Hi ${name || 'there'},\n\n${inviter} at ${company.name} has invited you to the client portal for ${clientName}. ` +
        `You'll be able to follow project progress and milestones, review quotations, view and pay invoices, and raise support requests.\n\n` +
        'This invitation expires in 7 days and can only be used once.',
      action: { label: 'Accept invitation', url: this.inviteUrl(token) },
      replyTo: company.email ?? undefined,
    });
    return true;
  }

  private projectSelect(auth: AuthContext) {
    return {
      id: true,
      code: true,
      name: true,
      status: true,
      clientPortalVisible: true,
      managerId: true,
      client: { select: { id: true, name: true } },
      members: { where: { membershipId: auth.membershipId! }, select: { role: true } },
    } satisfies Prisma.ProjectSelect;
  }

  private async toProjectDtos(
    tx: Tx,
    auth: AuthContext,
    rows: Prisma.ProjectGetPayload<{ select: ReturnType<PortalAdminService['projectSelect']> }>[],
  ): Promise<PortalAdminProjectDto[]> {
    const counts = rows.length
      ? await tx.task.groupBy({ by: ['projectId'], where: { tenantId: auth.tenantId!, projectId: { in: rows.map((r) => r.id) }, deletedAt: null, clientVisible: true }, _count: { _all: true } })
      : [];
    return rows.map((p) => ({
      id: p.id,
      code: p.code,
      name: p.name,
      status: p.status,
      client: p.client,
      clientPortalVisible: p.clientPortalVisible,
      clientVisibleTasks: counts.find((c) => c.projectId === p.id)?._count._all ?? 0,
      canManage: this.access.canManage(auth, p),
    }));
  }

  private async visibleTask(tx: Tx, auth: AuthContext, id: string) {
    const task = await tx.task.findFirst({
      where: { AND: [{ id }, this.access.taskWhere(auth)] },
      select: {
        id: true,
        number: true,
        title: true,
        type: true,
        projectId: true,
        reporterId: true,
        clientVisible: true,
        project: { select: { id: true, code: true, name: true, clientPortalVisible: true, clientId: true, client: { select: { id: true, name: true } } } },
      },
    });
    if (!task) throw notFound('Task');
    return task;
  }

  private async taskDto(tx: Tx, auth: AuthContext, task: Awaited<ReturnType<PortalAdminService['visibleTask']>>): Promise<PortalAdminTaskDto> {
    const clientId = task.project.clientId;
    const portalUsers = clientId ? await tx.clientPortalAccess.count({ where: { tenantId: auth.tenantId!, clientId, membership: { status: 'ACTIVE' } } }) : 0;
    return {
      id: task.id,
      key: `${task.project.code}-${task.number}`,
      clientVisible: task.clientVisible,
      project: { id: task.project.id, code: task.project.code, name: task.project.name, clientPortalVisible: task.project.clientPortalVisible },
      client: task.project.client,
      portalUsers,
      canEdit: auth.permissions.has('tasks.update'),
      canComment: auth.permissions.has('tasks.comment'),
    };
  }
}
