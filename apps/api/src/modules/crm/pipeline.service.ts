import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { PipelineStageDto, PipelineStageInput, ReorderStagesInput, UpdatePipelineStageInput } from '@splec/shared';
import { BadRequestException } from '@nestjs/common';
import { requireAuth } from '../../core/auth/auth.decorators';
import { AuditService } from '../../core/audit/audit.service';
import type { Tx } from '../../core/db/db.service';
import { Db } from '../../core/db/db.service';
import { assertFound, conflict } from '../../core/errors/app-errors';
import { money } from '../../common/serialize';
import { assertPipelineInvariant } from './crm.utils';

type StageRow = Prisma.PipelineStageGetPayload<object>;

@Injectable()
export class PipelineService {
  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
  ) {}

  list(): Promise<PipelineStageDto[]> {
    const auth = requireAuth();
    return this.db.tenant((tx) => this.listInTx(tx, auth.tenantId!));
  }

  async listInTx(tx: Tx, tenantId: string, leadWhere: Prisma.LeadWhereInput = {}): Promise<PipelineStageDto[]> {
    const [stages, groups] = await Promise.all([
      tx.pipelineStage.findMany({ where: { tenantId }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] }),
      tx.lead.groupBy({
        by: ['stageId'],
        where: { ...leadWhere, tenantId, deletedAt: null },
        _count: { _all: true },
        _sum: { budget: true },
      }),
    ]);
    const byStage = new Map(groups.map((g) => [g.stageId, g]));
    return stages.map((s) => toStageDto(s, byStage.get(s.id)?._count._all ?? 0, byStage.get(s.id)?._sum.budget ?? null));
  }

  create(input: PipelineStageInput): Promise<PipelineStageDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const stages = await tx.pipelineStage.findMany({ where: { tenantId }, orderBy: { position: 'asc' } });
      if (stages.length >= 30) throw new BadRequestException({ message: 'A pipeline can have at most 30 stages', code: 'TOO_MANY_STAGES' });
      await this.assertUniqueName(tx, tenantId, input.name);
      // New OPEN stages go before the first closed (WON/LOST) stage; closed stages are appended.
      let position = (stages.at(-1)?.position ?? -1) + 1;
      if (input.type === 'OPEN') {
        const firstClosed = stages.find((s) => s.type !== 'OPEN');
        if (firstClosed) {
          position = firstClosed.position;
          await tx.pipelineStage.updateMany({ where: { tenantId, position: { gte: position } }, data: { position: { increment: 1 } } });
        }
      }
      const stage = await tx.pipelineStage.create({
        data: { tenantId, name: input.name, type: input.type, color: input.color ?? null, position },
      });
      await this.audit.record(tx, { action: 'pipeline_stage.created', entityType: 'pipeline_stage', entityId: stage.id, summary: `Added pipeline stage ${stage.name}` });
      return toStageDto(stage, 0, null);
    });
  }

  update(id: string, input: UpdatePipelineStageInput): Promise<PipelineStageDto> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const stage = assertFound(await tx.pipelineStage.findFirst({ where: { id, tenantId } }), 'Pipeline stage');
      if (input.name && input.name.toLowerCase() !== stage.name.toLowerCase()) await this.assertUniqueName(tx, tenantId, input.name, id);
      if (input.type && input.type !== stage.type) {
        const leads = await tx.lead.count({ where: { tenantId, stageId: id, deletedAt: null } });
        if (leads) throw conflict('Move the leads out of this stage before changing its type', 'STAGE_HAS_LEADS');
        const others = await tx.pipelineStage.findMany({ where: { tenantId, id: { not: id } }, select: { type: true } });
        assertPipelineInvariant([...others.map((o) => o.type), input.type]);
      }
      const data: Prisma.PipelineStageUpdateInput = {};
      if (input.name !== undefined) data.name = input.name;
      if (input.type !== undefined) data.type = input.type;
      if (input.color !== undefined) data.color = input.color;
      const updated = await tx.pipelineStage.update({ where: { id }, data });
      const changes = AuditService.diff(stage as unknown as Record<string, unknown>, data as Record<string, unknown>);
      if (Object.keys(changes).length) {
        await this.audit.record(tx, { action: 'pipeline_stage.updated', entityType: 'pipeline_stage', entityId: id, summary: `Updated pipeline stage ${updated.name}`, changes: changes as Prisma.InputJsonValue });
      }
      const agg = await tx.lead.aggregate({ where: { tenantId, stageId: id, deletedAt: null }, _count: { _all: true }, _sum: { budget: true } });
      return toStageDto(updated, agg._count._all, agg._sum.budget);
    });
  }

  reorder(input: ReorderStagesInput): Promise<PipelineStageDto[]> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const stages = await tx.pipelineStage.findMany({ where: { tenantId }, select: { id: true } });
      const known = new Set(stages.map((s) => s.id));
      const unique = new Set(input.ids);
      if (unique.size !== input.ids.length || unique.size !== known.size || input.ids.some((i) => !known.has(i))) {
        throw new BadRequestException({ message: 'Provide every pipeline stage exactly once', code: 'INVALID_STAGE_ORDER' });
      }
      for (const [index, stageId] of input.ids.entries()) {
        await tx.pipelineStage.update({ where: { id: stageId }, data: { position: index } });
      }
      await this.audit.record(tx, { action: 'pipeline_stage.reordered', entityType: 'pipeline_stage', summary: 'Reordered pipeline stages' });
      return this.listInTx(tx, tenantId);
    });
  }

  remove(id: string): Promise<void> {
    const auth = requireAuth();
    const tenantId = auth.tenantId!;
    return this.db.tenant(async (tx) => {
      const stage = assertFound(await tx.pipelineStage.findFirst({ where: { id, tenantId } }), 'Pipeline stage');
      const leads = await tx.lead.count({ where: { tenantId, stageId: id, deletedAt: null } });
      if (leads) throw conflict(`This stage still has ${leads} lead(s). Move them to another stage first.`, 'STAGE_HAS_LEADS');
      const others = await tx.pipelineStage.findMany({ where: { tenantId, id: { not: id } }, orderBy: { position: 'asc' } });
      assertPipelineInvariant(others.map((o) => o.type));
      // Soft-deleted leads still reference the stage (FK); park them on a remaining stage of the same type.
      const fallback = others.find((o) => o.type === stage.type) ?? others[0];
      await tx.lead.updateMany({ where: { tenantId, stageId: id, deletedAt: { not: null } }, data: { stageId: fallback.id } });
      await tx.pipelineStage.delete({ where: { id } });
      for (const [index, s] of others.entries()) {
        if (s.position !== index) await tx.pipelineStage.update({ where: { id: s.id }, data: { position: index } });
      }
      await this.audit.record(tx, { action: 'pipeline_stage.deleted', entityType: 'pipeline_stage', entityId: id, summary: `Deleted pipeline stage ${stage.name}` });
    });
  }

  private async assertUniqueName(tx: Tx, tenantId: string, name: string, exceptId?: string) {
    const clash = await tx.pipelineStage.findFirst({
      where: { tenantId, name: { equals: name, mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) },
      select: { id: true },
    });
    if (clash) throw conflict(`A stage named "${name}" already exists`, 'DUPLICATE_STAGE');
  }
}

export function toStageDto(s: StageRow, leadCount: number, total: Prisma.Decimal | null): PipelineStageDto {
  return {
    id: s.id,
    name: s.name,
    type: s.type,
    color: s.color,
    position: s.position,
    leadCount,
    totalValue: money(total) ?? '0.00',
  };
}
