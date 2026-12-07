import { Controller, Delete, Get, HttpCode, Patch, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  createReleaseSchema,
  releaseActionSchema,
  releaseCandidatesQuerySchema,
  releaseListQuerySchema,
  scopeTasksSchema,
  updateReleaseSchema,
  type CreateReleaseInput,
  type ReleaseActionInput,
  type ReleaseCandidatesQuery,
  type ReleaseListQuery,
  type ScopeTasksInput,
  type UpdateReleaseInput,
} from '@splec/shared';
import { RequireAnyPermission, RequirePermissions } from '../../core/auth/auth.decorators';
import { ApiZodBody, ApiZodQuery, IdParam, ZBody, ZQuery } from '../../core/validation/zod';
import { ReleasesService } from './releases.service';

@ApiTags('Releases')
@Controller('releases')
export class ReleasesController {
  constructor(private readonly releases: ReleasesService) {}

  @Get()
  @RequireAnyPermission('tasks.view_all', 'tasks.view_assigned')
  @ApiOperation({ summary: 'List releases of visible projects with task counts and progress' })
  @ApiZodQuery(releaseListQuerySchema)
  list(@ZQuery(releaseListQuerySchema) q: ReleaseListQuery) {
    return this.releases.list(q);
  }

  @Post()
  @RequirePermissions('releases.manage')
  @ApiZodBody(createReleaseSchema)
  create(@ZBody(createReleaseSchema) body: CreateReleaseInput) {
    return this.releases.create(body);
  }

  @Get(':id')
  @RequireAnyPermission('tasks.view_all', 'tasks.view_assigned')
  @ApiOperation({ summary: 'Release detail with tasks and the generated changelog' })
  get(@IdParam() id: string) {
    return this.releases.get(id);
  }

  @Patch(':id')
  @RequirePermissions('releases.manage')
  @ApiZodBody(updateReleaseSchema)
  update(@IdParam() id: string, @ZBody(updateReleaseSchema) body: UpdateReleaseInput) {
    return this.releases.update(id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('releases.manage')
  @ApiOperation({ summary: 'Delete an unreleased version (its tasks are unlinked)' })
  async remove(@IdParam() id: string) {
    await this.releases.remove(id);
  }

  @Get(':id/candidates')
  @RequireAnyPermission('tasks.view_all', 'tasks.view_assigned')
  @ApiOperation({ summary: 'Tasks of the project that can be added to this release' })
  @ApiZodQuery(releaseCandidatesQuerySchema)
  candidates(@IdParam() id: string, @ZQuery(releaseCandidatesQuerySchema) q: ReleaseCandidatesQuery) {
    return this.releases.candidates(id, q);
  }

  @Post(':id/tasks')
  @HttpCode(200)
  @RequirePermissions('releases.manage')
  @ApiZodBody(scopeTasksSchema)
  addTasks(@IdParam() id: string, @ZBody(scopeTasksSchema) body: ScopeTasksInput) {
    return this.releases.addTasks(id, body);
  }

  @Delete(':id/tasks/:taskId')
  @HttpCode(204)
  @RequirePermissions('releases.manage')
  async removeTask(@IdParam() id: string, @IdParam('taskId') taskId: string) {
    await this.releases.removeTask(id, taskId);
  }

  @Post(':id/release')
  @HttpCode(200)
  @RequirePermissions('releases.manage')
  @ApiOperation({
    summary:
      'Mark as released (notes default to the changelog); 409 with details.openTasks unless force=true',
  })
  @ApiZodBody(releaseActionSchema)
  release(@IdParam() id: string, @ZBody(releaseActionSchema) body: ReleaseActionInput) {
    return this.releases.release(id, body);
  }
}
