import { Prisma } from '@prisma/client';
import { AuditService } from './audit.service';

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
