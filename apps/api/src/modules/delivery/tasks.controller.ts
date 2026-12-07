import { Controller, Delete, Get, HttpCode, Patch, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  createTaskSchema,
  moveTaskSchema,
  taskBoardQuerySchema,
  taskCommentSchema,
  taskDependencySchema,
  taskListQuerySchema,
  updateTaskSchema,
  type CreateTaskInput,
  type MoveTaskInput,
  type TaskBoardQuery,
  type TaskCommentInput,
  type TaskDependencyInput,
  type TaskListQuery,
  type UpdateTaskInput,
} from '@splec/shared';
import { RequireAnyPermission, RequirePermissions } from '../../core/auth/auth.decorators';
import { ApiZodBody, ApiZodQuery, IdParam, ZBody, ZQuery } from '../../core/validation/zod';
import { TasksService } from './tasks.service';

@ApiTags('Tasks')
@Controller('tasks')
export class TasksController {
  constructor(private readonly tasks: TasksService) {}

  @Get()
  @RequireAnyPermission('tasks.view_all', 'tasks.view_assigned')
  @ApiZodQuery(taskListQuerySchema)
  list(@ZQuery(taskListQuerySchema) q: TaskListQuery) {
    return this.tasks.list(q);
  }

  @Get('board')
  @RequireAnyPermission('tasks.view_all', 'tasks.view_assigned')
  @ApiOperation({ summary: 'Kanban columns per status with ordered tasks (300 per column max)' })
  @ApiZodQuery(taskBoardQuerySchema)
  board(@ZQuery(taskBoardQuerySchema) q: TaskBoardQuery) {
    return this.tasks.board(q);
  }

  @Post()
  @RequirePermissions('tasks.create')
  @ApiZodBody(createTaskSchema)
  create(@ZBody(createTaskSchema) body: CreateTaskInput) {
    return this.tasks.create(body);
  }

  @Get(':id')
  @RequireAnyPermission('tasks.view_all', 'tasks.view_assigned')
  get(@IdParam() id: string) {
    return this.tasks.get(id);
  }

  @Patch(':id')
  @RequirePermissions('tasks.update')
  @ApiZodBody(updateTaskSchema)
  update(@IdParam() id: string, @ZBody(updateTaskSchema) body: UpdateTaskInput) {
    return this.tasks.update(id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('tasks.delete')
  async remove(@IdParam() id: string) {
    await this.tasks.remove(id);
  }

  @Post(':id/move')
  @HttpCode(200)
  @RequirePermissions('tasks.update')
  @ApiOperation({ summary: 'Move a task on the Kanban board (status + position between neighbours)' })
  @ApiZodBody(moveTaskSchema)
  move(@IdParam() id: string, @ZBody(moveTaskSchema) body: MoveTaskInput) {
    return this.tasks.move(id, body);
  }

  @Get(':id/comments')
  @RequireAnyPermission('tasks.view_all', 'tasks.view_assigned')
  comments(@IdParam() id: string) {
    return this.tasks.listComments(id);
  }

  @Post(':id/comments')
  @RequirePermissions('tasks.comment')
  @ApiZodBody(taskCommentSchema)
  addComment(@IdParam() id: string, @ZBody(taskCommentSchema) body: TaskCommentInput) {
    return this.tasks.addComment(id, body.body);
  }

  @Get(':id/activity')
  @RequireAnyPermission('tasks.view_all', 'tasks.view_assigned')
  activity(@IdParam() id: string) {
    return this.tasks.listActivity(id);
  }

  @Post(':id/dependencies')
  @RequirePermissions('tasks.update')
  @ApiZodBody(taskDependencySchema)
  addDependency(@IdParam() id: string, @ZBody(taskDependencySchema) body: TaskDependencyInput) {
    return this.tasks.addDependency(id, body.dependsOnTaskId);
  }

  @Delete(':id/dependencies/:dependsOnTaskId')
  @HttpCode(204)
  @RequirePermissions('tasks.update')
  async removeDependency(@IdParam() id: string, @IdParam('dependsOnTaskId') dependsOnTaskId: string) {
    await this.tasks.removeDependency(id, dependsOnTaskId);
  }
}

@ApiTags('Tasks')
@Controller('comments')
export class TaskCommentsController {
  constructor(private readonly tasks: TasksService) {}

  @Patch(':id')
  @RequirePermissions('tasks.comment')
  @ApiZodBody(taskCommentSchema)
  update(@IdParam() id: string, @ZBody(taskCommentSchema) body: TaskCommentInput) {
    return this.tasks.updateComment(id, body.body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('tasks.comment')
  async remove(@IdParam() id: string) {
    await this.tasks.removeComment(id);
  }
}
