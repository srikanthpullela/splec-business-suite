import { Module } from '@nestjs/common';
import { ClientsController } from './clients.controller';
import { ClientsService } from './clients.service';
import { CrmAnalyticsService } from './crm-analytics.service';
import { CrmAnalyticsController, LeadsController } from './leads.controller';
import { LeadsService } from './leads.service';
import { PipelineController } from './pipeline.controller';
import { PipelineService } from './pipeline.service';

/** CRM: sales pipeline, leads, clients, contacts and communication history. */
@Module({
  controllers: [PipelineController, LeadsController, CrmAnalyticsController, ClientsController],
  providers: [PipelineService, LeadsService, ClientsService, CrmAnalyticsService],
  exports: [ClientsService, LeadsService],
})
export class CrmModule {}
