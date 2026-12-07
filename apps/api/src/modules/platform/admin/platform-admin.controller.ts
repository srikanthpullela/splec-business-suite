import { Controller, Get, Patch } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { platformAuditQuerySchema, platformTenantQuerySchema, updatePlanSchema, updatePlatformTenantSchema } from '@splec/shared';
import type { z } from 'zod';
import { PlatformAdminOnly } from '../../../core/auth/auth.decorators';
import { ApiZodBody, ApiZodQuery, IdParam, ZBody, ZQuery } from '../../../core/validation/zod';
import { PlatformAdminService } from './platform-admin.service';

/** SaaS operator console. Tenant metadata and aggregate counts only — never company business data. */
@ApiTags('Platform admin')
@Controller('platform')
@PlatformAdminOnly()
export class PlatformAdminController {
  constructor(private readonly admin: PlatformAdminService) {}

  @Get('overview')
  overview() {
    return this.admin.overview();
  }

  @Get('tenants')
  @ApiZodQuery(platformTenantQuerySchema)
  tenants(@ZQuery(platformTenantQuerySchema) q: z.output<typeof platformTenantQuerySchema>) {
    return this.admin.tenants(q);
  }

  @Patch('tenants/:id')
  @ApiZodBody(updatePlatformTenantSchema)
  updateTenant(@IdParam() id: string, @ZBody(updatePlatformTenantSchema) body: z.output<typeof updatePlatformTenantSchema>) {
    return this.admin.updateTenant(id, body);
  }

  @Get('plans')
  plans() {
    return this.admin.plans();
  }

  @Patch('plans/:id')
  @ApiZodBody(updatePlanSchema)
  updatePlan(@IdParam() id: string, @ZBody(updatePlanSchema) body: z.output<typeof updatePlanSchema>) {
    return this.admin.updatePlan(id, body);
  }

  @Get('audit-logs')
  @ApiZodQuery(platformAuditQuerySchema)
  auditLogs(@ZQuery(platformAuditQuerySchema) q: z.output<typeof platformAuditQuerySchema>) {
    return this.admin.auditLogs(q);
  }
}
