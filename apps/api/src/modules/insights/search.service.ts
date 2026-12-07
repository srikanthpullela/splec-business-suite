import { Injectable } from '@nestjs/common';
import type { SearchResponseDto, SearchResultDto } from '@splec/shared';
import { requireAuth } from '../../core/auth/auth.decorators';
import { Db } from '../../core/db/db.service';
import { parseTaskKey } from './insights.helpers';
import { projectWhere, scopeFor, taskWhere } from './insights.scope';

const PER_TYPE = 5;
const MAX_RESULTS = 20;

/** Global search across entities the member is allowed to see. */
@Injectable()
export class SearchService {
  constructor(private readonly db: Db) {}

  search(term: string): Promise<SearchResponseDto> {
    const auth = requireAuth();
    const scope = scopeFor(auth);
    const tenantId = scope.tenantId;
    const q = term.trim();
    const like = { contains: q, mode: 'insensitive' as const };
    const key = parseTaskKey(q);

    return this.db.tenant(async (tx) => {
      const results: SearchResultDto[] = [];

      if (scope.tasks) {
        const select = { id: true, number: true, title: true, status: true, project: { select: { code: true, name: true } } } as const;
        const exact = key
          ? await tx.task.findMany({
              where: taskWhere(scope, { number: key.number, project: { code: { equals: key.code, mode: 'insensitive' } } }),
              take: 2,
              select,
            })
          : [];
        const rest = await tx.task.findMany({
          where: taskWhere(scope, { title: like, id: { notIn: exact.map((t) => t.id) } }),
          orderBy: [{ updatedAt: 'desc' }],
          take: PER_TYPE - exact.length,
          select,
        });
        for (const t of [...exact, ...rest]) {
          results.push({
            type: 'task',
            id: t.id,
            title: `${t.project.code}-${t.number} ${t.title}`,
            subtitle: `${t.project.name} · ${t.status.replace(/_/g, ' ').toLowerCase()}`,
            url: `/tasks?task=${t.id}`,
          });
        }
      }

      if (scope.projects) {
        const projects = await tx.project.findMany({
          where: projectWhere(scope, { OR: [{ name: like }, { code: like }, { client: { name: like } }] }),
          orderBy: { updatedAt: 'desc' },
          take: PER_TYPE,
          select: { id: true, name: true, code: true, client: { select: { name: true } } },
        });
        for (const p of projects) {
          results.push({ type: 'project', id: p.id, title: p.name, subtitle: [p.code, p.client?.name].filter(Boolean).join(' · '), url: `/projects/${p.id}` });
        }
      }

      if (scope.has('clients.view')) {
        const clients = await tx.client.findMany({
          where: { tenantId, deletedAt: null, OR: [{ name: like }, { email: like }, { gstin: like }] },
          orderBy: { name: 'asc' },
          take: PER_TYPE,
          select: { id: true, name: true, email: true, city: true },
        });
        for (const c of clients) {
          results.push({ type: 'client', id: c.id, title: c.name, subtitle: [c.email, c.city].filter(Boolean).join(' · ') || undefined, url: `/crm/clients/${c.id}` });
        }
      }

      if (scope.has('leads.view')) {
        const leads = await tx.lead.findMany({
          where: { tenantId, deletedAt: null, OR: [{ title: like }, { contactName: like }, { companyName: like }, { email: like }] },
          orderBy: { updatedAt: 'desc' },
          take: PER_TYPE,
          select: { id: true, title: true, contactName: true, companyName: true, stage: { select: { name: true } } },
        });
        for (const l of leads) {
          results.push({
            type: 'lead',
            id: l.id,
            title: l.title,
            subtitle: [l.companyName ?? l.contactName, l.stage.name].filter(Boolean).join(' · '),
            url: `/crm/leads/${l.id}`,
          });
        }
      }

      if (scope.has('invoices.view')) {
        const invoices = await tx.invoice.findMany({
          where: { tenantId, OR: [{ number: like }, { client: { name: like } }] },
          orderBy: { issueDate: 'desc' },
          take: PER_TYPE,
          select: { id: true, number: true, status: true, total: true, currency: true, client: { select: { name: true } } },
        });
        for (const i of invoices) {
          results.push({
            type: 'invoice',
            id: i.id,
            title: i.number,
            subtitle: `${i.client.name} · ${i.currency} ${i.total.toFixed(2)} · ${i.status.replace(/_/g, ' ').toLowerCase()}`,
            url: `/finance/invoices/${i.id}`,
          });
        }
      }

      if (scope.has('employees.view')) {
        const words = q.split(/\s+/).filter(Boolean).slice(0, 3);
        const members = await tx.membership.findMany({
          where: {
            tenantId,
            status: 'ACTIVE',
            AND: words.map((w) => ({
              OR: [
                { user: { firstName: { contains: w, mode: 'insensitive' as const } } },
                { user: { lastName: { contains: w, mode: 'insensitive' as const } } },
                { user: { email: { contains: w, mode: 'insensitive' as const } } },
                { employee: { employeeCode: { contains: w, mode: 'insensitive' as const } } },
              ],
            })),
          },
          orderBy: { joinedAt: 'asc' },
          take: PER_TYPE,
          select: { id: true, user: { select: { firstName: true, lastName: true, email: true } }, employee: { select: { designation: true } } },
        });
        for (const m of members) {
          results.push({
            type: 'employee',
            id: m.id,
            title: `${m.user.firstName} ${m.user.lastName}`.trim(),
            subtitle: [m.employee?.designation, m.user.email].filter(Boolean).join(' · '),
            url: `/people/employees/${m.id}`,
          });
        }
      }

      return { results: results.slice(0, MAX_RESULTS) };
    });
  }
}
