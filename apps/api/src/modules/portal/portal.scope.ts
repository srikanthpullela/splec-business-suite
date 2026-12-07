import { ForbiddenException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { TASK_STATUSES, type PortalAuthorKind, type TaskStatus } from '@splec/shared';
import type { AuthContext } from '../../core/context/request-context';
import type { Tx } from '../../core/db/db.service';

/** The client a portal user represents. Every portal query is filtered by tenantId AND clientId. */
export interface PortalScope {
  tenantId: string;
  clientId: string;
  clientName: string;
  membershipId: string;
  userId: string;
}

export const noPortalAccess = () =>
  new ForbiddenException({
    message: "Your account isn't linked to a client portal. Ask your contact at the company to invite you again.",
    code: 'NO_PORTAL_ACCESS',
  });

/** Resolves the caller's ClientPortalAccess → client (403 NO_PORTAL_ACCESS when missing or the client was deleted). */
export async function resolvePortalScope(tx: Tx, auth: AuthContext): Promise<PortalScope> {
  if (!auth.tenantId || !auth.membershipId || !auth.permissions.has('portal.access')) throw noPortalAccess();
  const access = await tx.clientPortalAccess.findFirst({
    where: { tenantId: auth.tenantId, membershipId: auth.membershipId, client: { deletedAt: null } },
    select: { clientId: true, client: { select: { name: true } } },
  });
  if (!access) throw noPortalAccess();
  return { tenantId: auth.tenantId, clientId: access.clientId, clientName: access.client.name, membershipId: auth.membershipId, userId: auth.userId };
}

/** Projects of this client that are shared in the portal. */
export function visibleProjectWhere(s: PortalScope): Prisma.ProjectWhereInput {
  return { tenantId: s.tenantId, clientId: s.clientId, clientPortalVisible: true, deletedAt: null };
}

/** Client-visible tasks inside shared projects of this client. */
export function visibleTaskWhere(s: PortalScope): Prisma.TaskWhereInput {
  return { tenantId: s.tenantId, deletedAt: null, clientVisible: true, project: visibleProjectWhere(s) };
}

/** Issued (non-draft, non-cancelled) invoices of this client. */
export function visibleInvoiceWhere(s: PortalScope): Prisma.InvoiceWhereInput {
  return { tenantId: s.tenantId, clientId: s.clientId, status: { notIn: ['DRAFT', 'CANCELLED'] } };
}

export function unpaidInvoiceWhere(s: PortalScope): Prisma.InvoiceWhereInput {
  return { tenantId: s.tenantId, clientId: s.clientId, status: { in: ['ISSUED', 'PARTIALLY_PAID', 'OVERDUE'] }, balanceDue: { gt: 0 } };
}

/** Membership fields needed to label a comment author without exposing emails. */
export const authorSelect = {
  id: true,
  role: { select: { key: true } },
  portalAccess: { select: { clientId: true } },
  user: { select: { firstName: true, lastName: true } },
} satisfies Prisma.MembershipSelect;

export type AuthorRow = Prisma.MembershipGetPayload<{ select: typeof authorSelect }>;

export function authorKind(m: Pick<AuthorRow, 'role' | 'portalAccess'>): PortalAuthorKind {
  return m.portalAccess || m.role.key === 'client' ? 'CLIENT' : 'TEAM';
}

/** Team members are shown to clients by first name only; people from the client's organisation by full name. */
export function authorName(m: Pick<AuthorRow, 'role' | 'portalAccess' | 'user'>): string {
  const full = `${m.user.firstName} ${m.user.lastName}`.trim();
  return authorKind(m) === 'TEAM' ? m.user.firstName.trim() || 'Team' : full;
}

/** True when a role grants nothing but portal access (safe to hand to external client users). */
export function isPortalOnlyRole(permissions: readonly string[]): boolean {
  return permissions.includes('portal.access') && permissions.every((p) => p === 'portal.access');
}

export function isTaskStatus(v: unknown): v is TaskStatus {
  return typeof v === 'string' && (TASK_STATUSES as readonly string[]).includes(v);
}

const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

/** Only well-formed hex colours are passed to the portal theme. */
export function safeBrandColor(v: string | null | undefined): string | null {
  const c = v?.trim();
  return c && HEX_COLOR.test(c) ? c.toLowerCase() : null;
}

export function excerpt(body: string, max = 160): string {
  const flat = body.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** Deep link into the portal for a client-visible task. */
export function portalTaskLink(t: { id: string; projectId: string; type: string }): string {
  return t.type === 'SUPPORT' ? `/portal/support?task=${t.id}` : `/portal/projects/${t.projectId}?task=${t.id}`;
}
