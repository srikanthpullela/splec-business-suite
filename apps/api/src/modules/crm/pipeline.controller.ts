import { Controller, Delete, Get, HttpCode, Patch, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  pipelineStageSchema,
  reorderStagesSchema,
  updatePipelineStageSchema,
  type PipelineStageInput,
  type ReorderStagesInput,
  type UpdatePipelineStageInput,
} from '@splec/shared';
import { RequirePermissions } from '../../core/auth/auth.decorators';
import { ApiZodBody, IdParam, ZBody } from '../../core/validation/zod';
import { PipelineService } from './pipeline.service';

@ApiTags('CRM · Pipeline')
@Controller('pipeline/stages')
export class PipelineController {
  constructor(private readonly pipeline: PipelineService) {}

  @Get()
  @RequirePermissions('leads.view')
  @ApiOperation({ summary: 'Pipeline stages (ordered) with lead count and total budget per stage' })
  list() {
    return this.pipeline.list();
  }

  @Post()
  @RequirePermissions('leads.update')
  @ApiZodBody(pipelineStageSchema)
  create(@ZBody(pipelineStageSchema) body: PipelineStageInput) {
    return this.pipeline.create(body);
  }

  @Post('reorder')
  @HttpCode(200)
  @RequirePermissions('leads.update')
  @ApiZodBody(reorderStagesSchema)
  reorder(@ZBody(reorderStagesSchema) body: ReorderStagesInput) {
    return this.pipeline.reorder(body);
  }

  @Patch(':id')
  @RequirePermissions('leads.update')
  @ApiZodBody(updatePipelineStageSchema)
  update(@IdParam() id: string, @ZBody(updatePipelineStageSchema) body: UpdatePipelineStageInput) {
    return this.pipeline.update(id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('leads.update')
  async remove(@IdParam() id: string) {
    await this.pipeline.remove(id);
  }
}
