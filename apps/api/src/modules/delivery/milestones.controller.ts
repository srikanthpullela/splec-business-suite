import { Controller, Delete, Get, HttpCode, Patch } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { milestoneListQuerySchema, updateMilestoneSchema, type MilestoneListQuery, type UpdateMilestoneInput } from '@splec/shared';
import { RequireAnyPermission, RequirePermissions } from '../../core/auth/auth.decorators';
import { ApiZodBody, ApiZodQuery, IdParam, ZBody, ZQuery } from '../../core/validation/zod';
import { MilestonesService } from './milestones.service';

@ApiTags('Milestones')
@Controller('milestones')
export class MilestonesController {
  constructor(private readonly milestones: MilestonesService) {}

  @Get()
  @RequireAnyPermission('projects.view_all', 'projects.view_assigned')
  @ApiZodQuery(milestoneListQuerySchema)
  list(@ZQuery(milestoneListQuerySchema) q: MilestoneListQuery) {
    return this.milestones.list(q);
  }

  @Patch(':id')
  @RequirePermissions('milestones.manage')
  @ApiZodBody(updateMilestoneSchema)
  update(@IdParam() id: string, @ZBody(updateMilestoneSchema) body: UpdateMilestoneInput) {
    return this.milestones.update(id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('milestones.manage')
  async remove(@IdParam() id: string) {
    await this.milestones.remove(id);
  }
}
