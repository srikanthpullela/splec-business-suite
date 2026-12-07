import { Controller, Delete, Get, HttpCode, Patch, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  completeSprintSchema,
  createSprintSchema,
  scopeTasksSchema,
  sprintBacklogQuerySchema,
  sprintListQuerySchema,
  startSprintSchema,
  updateSprintSchema,
  velocityQuerySchema,
  type CompleteSprintInput,
  type CreateSprintInput,
  type ScopeTasksInput,
  type SprintBacklogQuery,
  type SprintListQuery,
  type StartSprintInput,
  type UpdateSprintInput,
  type VelocityQuery,
} from '@splec/shared';
import { RequireAnyPermission, RequirePermissions } from '../../core/auth/auth.decorators';
import { ApiZodBody, ApiZodQuery, IdParam, ZBody, ZQuery } from '../../core/validation/zod';
import { SprintsService } from './sprints.service';

@ApiTags('Sprints')
@Controller('sprints')
export class SprintsController {
  constructor(private readonly sprints: SprintsService) {}

  @Get()
  @RequireAnyPermission('tasks.view_all', 'tasks.view_assigned')
  @ApiOperation({ summary: 'List sprints of visible projects with task / point totals' })
  @ApiZodQuery(sprintListQuerySchema)
  list(@ZQuery(sprintListQuerySchema) q: SprintListQuery) {
    return this.sprints.list(q);
  }

  @Get('backlog')
  @RequireAnyPermission('tasks.view_all', 'tasks.view_assigned')
  @ApiOperation({
    summary:
      'Plannable backlog of a project: open top-level tasks not in a planned/active sprint, by priority',
  })
  @ApiZodQuery(sprintBacklogQuerySchema)
  backlog(@ZQuery(sprintBacklogQuerySchema) q: SprintBacklogQuery) {
    return this.sprints.backlog(q);
  }

  @Post()
  @RequirePermissions('sprints.manage')
  @ApiOperation({ summary: 'Create a planned sprint (name defaults to "Sprint N")' })
  @ApiZodBody(createSprintSchema)
  create(@ZBody(createSprintSchema) body: CreateSprintInput) {
    return this.sprints.create(body);
  }

  @Get(':id')
  @RequireAnyPermission('tasks.view_all', 'tasks.view_assigned')
  @ApiOperation({ summary: 'Sprint detail with tasks grouped by status and totals' })
  get(@IdParam() id: string) {
    return this.sprints.get(id);
  }

  @Patch(':id')
  @RequirePermissions('sprints.manage')
  @ApiZodBody(updateSprintSchema)
  update(@IdParam() id: string, @ZBody(updateSprintSchema) body: UpdateSprintInput) {
    return this.sprints.update(id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('sprints.manage')
  @ApiOperation({ summary: 'Delete a planned sprint; its tasks return to the backlog' })
  async remove(@IdParam() id: string) {
    await this.sprints.remove(id);
  }

  @Post(':id/tasks')
  @HttpCode(200)
  @RequirePermissions('sprints.manage')
  @ApiOperation({
    summary: 'Add tasks of the same project to the sprint (moves them out of other open sprints)',
  })
  @ApiZodBody(scopeTasksSchema)
  addTasks(@IdParam() id: string, @ZBody(scopeTasksSchema) body: ScopeTasksInput) {
    return this.sprints.addTasks(id, body);
  }

  @Delete(':id/tasks/:taskId')
  @HttpCode(204)
  @RequirePermissions('sprints.manage')
  @ApiOperation({ summary: 'Return a task to the backlog' })
  async removeTask(@IdParam() id: string, @IdParam('taskId') taskId: string) {
    await this.sprints.removeTask(id, taskId);
  }

  @Post(':id/start')
  @HttpCode(200)
  @RequirePermissions('sprints.manage')
  @ApiOperation({
    summary: 'Start a planned sprint (one active sprint per project); commits its story points',
  })
  @ApiZodBody(startSprintSchema)
  start(@IdParam() id: string, @ZBody(startSprintSchema) body: StartSprintInput) {
    return this.sprints.start(id, body);
  }

  @Post(':id/complete')
  @HttpCode(200)
  @RequirePermissions('sprints.manage')
  @ApiOperation({
    summary: 'Complete the active sprint; unfinished tasks move to the backlog or a planned sprint',
  })
  @ApiZodBody(completeSprintSchema)
  complete(@IdParam() id: string, @ZBody(completeSprintSchema) body: CompleteSprintInput) {
    return this.sprints.complete(id, body);
  }

  @Get(':id/burndown')
  @RequireAnyPermission('tasks.view_all', 'tasks.view_assigned')
  @ApiOperation({ summary: 'Daily burndown / burnup series in the company timezone' })
  burndown(@IdParam() id: string) {
    return this.sprints.burndown(id);
  }
}

@ApiTags('Sprints')
@Controller('projects')
export class ProjectVelocityController {
  constructor(private readonly sprints: SprintsService) {}

  @Get(':id/velocity')
  @RequireAnyPermission('tasks.view_all', 'tasks.view_assigned')
  @ApiOperation({
    summary: 'Committed vs completed points of the last N completed sprints, with the average velocity',
  })
  @ApiZodQuery(velocityQuerySchema)
  velocity(@IdParam() id: string, @ZQuery(velocityQuerySchema) q: VelocityQuery) {
    return this.sprints.velocity(id, q);
  }
}
