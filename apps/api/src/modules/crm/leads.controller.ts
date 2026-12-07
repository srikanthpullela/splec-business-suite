import { Controller, Delete, Get, HttpCode, Patch, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  convertLeadSchema,
  createLeadSchema,
  crmActivityListQuerySchema,
  crmActivitySchema,
  leadBoardQuerySchema,
  leadListQuerySchema,
  moveLeadSchema,
  updateLeadSchema,
  type ConvertLeadInput,
  type CreateLeadInput,
  type CrmActivityInput,
  type CrmActivityListQuery,
  type LeadBoardQuery,
  type LeadListQuery,
  type MoveLeadInput,
  type UpdateLeadInput,
} from '@splec/shared';
import { RequirePermissions } from '../../core/auth/auth.decorators';
import { ApiZodBody, ApiZodQuery, IdParam, ZBody, ZQuery } from '../../core/validation/zod';
import { CrmAnalyticsService } from './crm-analytics.service';
import { LeadsService } from './leads.service';

@ApiTags('CRM · Leads')
@Controller('leads')
export class LeadsController {
  constructor(private readonly leads: LeadsService) {}

  @Get()
  @RequirePermissions('leads.view')
  @ApiZodQuery(leadListQuerySchema)
  list(@ZQuery(leadListQuerySchema) q: LeadListQuery) {
    return this.leads.list(q);
  }

  @Get('board')
  @RequirePermissions('leads.view')
  @ApiOperation({ summary: 'Kanban board: stages with their leads (max 200 per stage)' })
  @ApiZodQuery(leadBoardQuerySchema)
  board(@ZQuery(leadBoardQuerySchema) q: LeadBoardQuery) {
    return this.leads.board(q);
  }

  @Post()
  @RequirePermissions('leads.create')
  @ApiZodBody(createLeadSchema)
  create(@ZBody(createLeadSchema) body: CreateLeadInput) {
    return this.leads.create(body);
  }

  @Get(':id')
  @RequirePermissions('leads.view')
  get(@IdParam() id: string) {
    return this.leads.get(id);
  }

  @Patch(':id')
  @RequirePermissions('leads.update')
  @ApiZodBody(updateLeadSchema)
  update(@IdParam() id: string, @ZBody(updateLeadSchema) body: UpdateLeadInput) {
    return this.leads.update(id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('leads.delete')
  async remove(@IdParam() id: string) {
    await this.leads.remove(id);
  }

  @Post(':id/move')
  @HttpCode(200)
  @RequirePermissions('leads.update')
  @ApiOperation({ summary: 'Move a lead to a stage / position (logs a STAGE_CHANGE activity)' })
  @ApiZodBody(moveLeadSchema)
  move(@IdParam() id: string, @ZBody(moveLeadSchema) body: MoveLeadInput) {
    return this.leads.move(id, body);
  }

  @Post(':id/convert')
  @HttpCode(200)
  @RequirePermissions('leads.update')
  @ApiOperation({ summary: 'Convert a lead into a new client or link it to an existing one; marks the lead won' })
  @ApiZodBody(convertLeadSchema)
  convert(@IdParam() id: string, @ZBody(convertLeadSchema) body: ConvertLeadInput) {
    return this.leads.convert(id, body);
  }

  @Get(':id/duplicates')
  @RequirePermissions('leads.view')
  @ApiOperation({ summary: 'Existing clients matching the lead by email or name' })
  duplicates(@IdParam() id: string) {
    return this.leads.duplicates(id);
  }

  @Get(':id/activities')
  @RequirePermissions('leads.view')
  @ApiZodQuery(crmActivityListQuerySchema)
  activities(@IdParam() id: string, @ZQuery(crmActivityListQuerySchema) q: CrmActivityListQuery) {
    return this.leads.listActivities(id, q);
  }

  @Post(':id/activities')
  @RequirePermissions('leads.update')
  @ApiZodBody(crmActivitySchema)
  addActivity(@IdParam() id: string, @ZBody(crmActivitySchema) body: CrmActivityInput) {
    return this.leads.addActivity(id, body);
  }
}

@ApiTags('CRM · Analytics')
@Controller('crm')
export class CrmAnalyticsController {
  constructor(private readonly analytics: CrmAnalyticsService) {}

  @Get('analytics')
  @RequirePermissions('leads.view')
  @ApiOperation({ summary: 'Pipeline totals, conversion, source analytics, won by month, follow-ups, sales performance' })
  get() {
    return this.analytics.get();
  }
}
