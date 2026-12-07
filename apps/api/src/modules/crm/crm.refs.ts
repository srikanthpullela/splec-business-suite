import { BadRequestException } from '@nestjs/common';
import type { Tx } from '../../core/db/db.service';

/** Validates that `membershipId` is an ACTIVE member of the tenant (cross-tenant ids are rejected). */
export async function assertActiveMember(tx: Tx, tenantId: string, membershipId: string, field = 'assignedToId') {
  const m = await tx.membership.findFirst({ where: { id: membershipId, tenantId, status: 'ACTIVE' }, select: { id: true } });
  if (!m) {
    throw new BadRequestException({
      message: 'The selected team member was not found in this company',
      code: 'INVALID_MEMBER',
      details: [{ path: field, message: 'Not an active member of this company' }],
    });
  }
  return m;
}

/** Loads a pipeline stage of the tenant or throws 400 INVALID_STAGE. */
export async function loadStage(tx: Tx, tenantId: string, stageId: string) {
  const stage = await tx.pipelineStage.findFirst({ where: { id: stageId, tenantId } });
  if (!stage) {
    throw new BadRequestException({
      message: 'Pipeline stage not found',
      code: 'INVALID_STAGE',
      details: [{ path: 'stageId', message: 'Unknown pipeline stage' }],
    });
  }
  return stage;
}
