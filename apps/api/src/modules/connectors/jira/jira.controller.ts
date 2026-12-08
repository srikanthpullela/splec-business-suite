import { Controller, Get, HttpCode, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { jiraImportSchema, type JiraImportInput } from '@splec/shared';
import { RequirePermissions } from '../../../core/auth/auth.decorators';
import { ApiZodBody, ZBody } from '../../../core/validation/zod';
import { JiraService } from './jira.service';

@ApiTags('Jira Cloud (Beta)')
@Controller('integrations/jira')
export class JiraController {
  constructor(private readonly jira: JiraService) {}

  /** Connection status (site, account, last sync/error) — credentials are never returned. */
  @Get('status')
  @RequirePermissions('integrations.view')
  status() {
    return this.jira.status();
  }

  /** Jira projects visible to the connected account, with where each was imported. */
  @Get('projects')
  @RequirePermissions('integrations.view')
  projects() {
    return this.jira.projectsList();
  }

  /** Jira projects already imported into Elqyra. */
  @Get('imports')
  @RequirePermissions('integrations.view')
  imports() {
    return this.jira.imports();
  }

  /** Imports a Jira project's issues into a new or existing Elqyra project (re-imports update, never duplicate). */
  @Post('import')
  @HttpCode(200)
  @RequirePermissions('integrations.manage')
  @ApiZodBody(jiraImportSchema)
  import(@ZBody(jiraImportSchema) body: JiraImportInput) {
    return this.jira.import(body);
  }

  /** Re-syncs every imported project (issues updated since the last completed sync). */
  @Post('sync')
  @HttpCode(200)
  @RequirePermissions('integrations.manage')
  sync() {
    return this.jira.sync();
  }
}
