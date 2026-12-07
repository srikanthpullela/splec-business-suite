import { Controller, Delete, Get, HttpCode, Patch, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  createMilestoneSchema,
  createProjectSchema,
  projectListQuerySchema,
  projectMemberInputSchema,
  updateProjectMemberSchema,
  updateProjectSchema,
  type CreateMilestoneInput,
  type CreateProjectInput,
  type ProjectListQuery,
  type ProjectMemberInput,
  type UpdateProjectInput,
  type UpdateProjectMemberInput,
} from '@splec/shared';
import { RequireAnyPermission, RequirePermissions } from '../../core/auth/auth.decorators';
import { ApiZodBody, ApiZodQuery, IdParam, ZBody, ZQuery } from '../../core/validation/zod';
import { MilestonesService } from './milestones.service';
import { ProjectsService } from './projects.service';

@ApiTags('Projects')
@Controller('projects')
export class ProjectsController {
  constructor(
    private readonly projects: ProjectsService,
    private readonly milestones: MilestonesService,
  ) {}

  @Get()
  @RequireAnyPermission('projects.view_all', 'projects.view_assigned')
  @ApiOperation({ summary: 'List visible projects with progress, task counts and health' })
  @ApiZodQuery(projectListQuerySchema)
  list(@ZQuery(projectListQuerySchema) q: ProjectListQuery) {
    return this.projects.list(q);
  }

  @Get('summary')
  @RequireAnyPermission('projects.view_all', 'projects.view_assigned')
  @ApiOperation({ summary: 'Project counts by status' })
  summary() {
    return this.projects.summary();
  }

  @Post()
  @RequirePermissions('projects.create')
  @ApiZodBody(createProjectSchema)
  create(@ZBody(createProjectSchema) body: CreateProjectInput) {
    return this.projects.create(body);
  }

  @Get(':id')
  @RequireAnyPermission('projects.view_all', 'projects.view_assigned')
  get(@IdParam() id: string) {
    return this.projects.get(id);
  }

  @Patch(':id')
  @RequirePermissions('projects.update')
  @ApiZodBody(updateProjectSchema)
  update(@IdParam() id: string, @ZBody(updateProjectSchema) body: UpdateProjectInput) {
    return this.projects.update(id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('projects.delete')
  async remove(@IdParam() id: string) {
    await this.projects.remove(id);
  }

  @Get(':id/health')
  @RequireAnyPermission('projects.view_all', 'projects.view_assigned')
  @ApiOperation({ summary: 'Explainable project health score with indicators and warnings' })
  health(@IdParam() id: string) {
    return this.projects.health(id);
  }

  @Get(':id/members')
  @RequireAnyPermission('projects.view_all', 'projects.view_assigned')
  members(@IdParam() id: string) {
    return this.projects.listMembers(id);
  }

  @Post(':id/members')
  @RequirePermissions('projects.update')
  @ApiZodBody(projectMemberInputSchema)
  addMember(@IdParam() id: string, @ZBody(projectMemberInputSchema) body: ProjectMemberInput) {
    return this.projects.addMember(id, body);
  }

  @Patch(':id/members/:membershipId')
  @RequirePermissions('projects.update')
  @ApiZodBody(updateProjectMemberSchema)
  updateMember(@IdParam() id: string, @IdParam('membershipId') membershipId: string, @ZBody(updateProjectMemberSchema) body: UpdateProjectMemberInput) {
    return this.projects.updateMember(id, membershipId, body);
  }

  @Delete(':id/members/:membershipId')
  @HttpCode(204)
  @RequirePermissions('projects.update')
  async removeMember(@IdParam() id: string, @IdParam('membershipId') membershipId: string) {
    await this.projects.removeMember(id, membershipId);
  }

  @Get(':id/milestones')
  @RequireAnyPermission('projects.view_all', 'projects.view_assigned')
  listMilestones(@IdParam() id: string) {
    return this.milestones.listForProject(id);
  }

  @Post(':id/milestones')
  @RequirePermissions('milestones.manage')
  @ApiZodBody(createMilestoneSchema)
  createMilestone(@IdParam() id: string, @ZBody(createMilestoneSchema) body: CreateMilestoneInput) {
    return this.milestones.create(id, body);
  }
}
