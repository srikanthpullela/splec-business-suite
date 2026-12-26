import { Prisma } from '@prisma/client';
import { AuditService } from './audit.service';
import { requestContextStorage } from '../context/request-context';
import type { Tx } from '../db/db.service';

describe('AuditService.diff', () => {
  it('reports only changed fields with normalised values', () => {
    const before: Record<string, unknown> = { name: 'Alpha', budget: new Prisma.Decimal('100.50'), dueDate: new Date('2026-01-01T00:00:00Z'), notes: null };
    const after = { name: 'Alpha', budget: new Prisma.Decimal('120'), dueDate: new Date('2026-01-01T00:00:00Z'), notes: 'x' };
    expect(AuditService.diff(before, after)).toEqual({
      budget: { from: '100.5', to: '120' },
      notes: { from: null, to: 'x' },
    });

  });
});

it('omits actor and request metadata from anonymous audit events', async () => {
  const create = jest.fn();
  const tx = { auditLog: { create } } as unknown as Tx;
  await requestContextStorage.run({ requestId: 'request', ip: '127.0.0.1', userAgent: 'browser' }, () =>
    new AuditService().record(tx, { tenantId: 'tenant', action: 'where.members_viewed', entityType: 'integration_connection', anonymous: true }),
  );
  expect(create).toHaveBeenCalledWith({ data: expect.objectContaining({
    actorUserId: null, actorName: null, ip: null, userAgent: null, requestId: null,
  }) });
});
