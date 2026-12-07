import { Controller, Delete, Get, HttpCode, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ciRunsQuerySchema, linkRepositorySchema, type CiRunsQuery, type LinkRepositoryInput } from '@splec/shared';
import { RequireAnyPermission, RequirePermissions } from '../../core/auth/auth.decorators';
import { ApiZodBody, ApiZodQuery, IdParam, ZBody, ZQuery } from '../../core/validation/zod';
import { DevLinksService } from './dev-links.service';
import { GithubService } from './github/github.service';

@ApiTags('Projects · development')
@Controller('projects')
export class ProjectDevController {
  constructor(
    private readonly github: GithubService,
    private readonly links: DevLinksService,
  ) {}

  @Get(':id/repositories')
  @RequireAnyPermission('projects.view_all', 'projects.view_assigned')
  repositories(@IdParam() id: string) {
    return this.github.projectRepositories(id);
  }

  /** Links a GitHub repository and tries to create its signed webhook (falls back to manual setup). */
  @Post(':id/repositories')
  @RequirePermissions('integrations.manage')
  @ApiZodBody(linkRepositorySchema)
  linkRepository(@IdParam() id: string, @ZBody(linkRepositorySchema) body: LinkRepositoryInput) {
    return this.github.link(id, body);
  }

  @Delete(':id/repositories/:linkId')
  @HttpCode(204)
  @RequirePermissions('integrations.manage')
  async unlinkRepository(@IdParam() id: string, @IdParam('linkId') linkId: string) {
    await this.github.unlink(id, linkId);
  }

  /** Recent GitHub Actions runs of the project's linked repositories (read-only build status). */
  @Get(':id/ci-runs')
  @RequireAnyPermission('projects.view_all', 'projects.view_assigned')
  @ApiZodQuery(ciRunsQuerySchema)
  ciRuns(@IdParam() id: string, @ZQuery(ciRunsQuerySchema) q: CiRunsQuery) {
    return this.links.ciRuns(id, q.limit);
  }
}

@ApiTags('Tasks · development')
@Controller('tasks')
export class TaskDevController {
  constructor(private readonly links: DevLinksService) {}

  /** Commits, pull requests and Jira issues linked to the task. */
  @Get(':id/external-links')
  @RequireAnyPermission('tasks.view_all', 'tasks.view_assigned')
  externalLinks(@IdParam() id: string) {
    return this.links.taskLinks(id);
  }
}
