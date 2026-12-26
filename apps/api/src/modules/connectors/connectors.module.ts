import { Module, type OnModuleInit } from '@nestjs/common';
import { DeliveryModule } from '../delivery/delivery.module';
import { ConnectorRegistry } from '../platform/integrations/connector-registry';
import { PlatformModule } from '../platform/platform.module';
import { ConnectionStore } from './connection-store';
import { ProjectDevController, TaskDevController } from './dev-links.controller';
import { DevLinksService } from './dev-links.service';
import { GithubClient } from './github/github.client';
import { GithubConnector } from './github/github.connector';
import { GithubController, GithubWebhookController } from './github/github.controller';
import { GithubService } from './github/github.service';
import { GithubWebhooksService } from './github/github-webhooks.service';
import { JiraClient } from './jira/jira.client';
import { JiraConnector } from './jira/jira.connector';
import { JiraController } from './jira/jira.controller';
import { JiraService } from './jira/jira.service';
import { WhereConnector, WhereController } from './where/where';

/**
 * Development integrations (Beta): GitHub (repositories ↔ projects, signed webhooks, commits / pull requests /
 * CI runs linked to tasks by key) and Atlassian Jira Cloud (project & issue import with duplicate-free re-sync).
 */
@Module({
  imports: [PlatformModule, DeliveryModule],
  controllers: [GithubController, GithubWebhookController, JiraController, ProjectDevController, TaskDevController, WhereController],
  providers: [ConnectionStore, GithubClient, GithubConnector, GithubService, GithubWebhooksService, JiraClient, JiraConnector, JiraService, DevLinksService, WhereConnector],
})
export class ConnectorsModule implements OnModuleInit {
  constructor(
    private readonly registry: ConnectorRegistry,
    private readonly github: GithubConnector,
    private readonly jira: JiraConnector,
    private readonly where: WhereConnector,
  ) {}

  onModuleInit() {
    this.registry.register(this.github);
    this.registry.register(this.jira);
    this.registry.register(this.where);
  }
}
