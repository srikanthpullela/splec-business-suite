import { Module } from '@nestjs/common';
import { DeliveryAccess } from './delivery-access';
import { MilestonesController } from './milestones.controller';
import { MilestonesService } from './milestones.service';
import { ProjectHealthService } from './project-health.service';
import { ProjectsController } from './projects.controller';
import { ProjectsService } from './projects.service';
import { TaskCommentsController, TasksController } from './tasks.controller';
import { TasksService } from './tasks.service';

/** Project delivery: projects, team, milestones, health, Jira-style tasks, Kanban, comments & activity. */
@Module({
  controllers: [ProjectsController, MilestonesController, TasksController, TaskCommentsController],
  providers: [DeliveryAccess, ProjectHealthService, ProjectsService, MilestonesService, TasksService],
  exports: [DeliveryAccess, ProjectHealthService, ProjectsService, TasksService],
})
export class DeliveryModule {}
