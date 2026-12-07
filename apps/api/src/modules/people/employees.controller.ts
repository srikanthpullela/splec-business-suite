import { Controller, Get, HttpCode, Patch, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  deactivateEmployeeSchema,
  employeeListQuerySchema,
  updateEmployeeSchema,
  type EmployeeListQuery,
  type UpdateEmployee,
} from '@splec/shared';
import type { z } from 'zod';
import { RequireAnyPermission, RequirePermissions } from '../../core/auth/auth.decorators';
import { ApiZodBody, ApiZodQuery, IdParam, ZBody, ZQuery } from '../../core/validation/zod';
import { EmployeesService } from './employees.service';

@ApiTags('Employees')
@Controller('employees')
export class EmployeesController {
  constructor(private readonly employees: EmployeesService) {}

  @Get()
  @RequirePermissions('employees.view')
  @ApiZodQuery(employeeListQuerySchema)
  list(@ZQuery(employeeListQuerySchema) q: EmployeeListQuery) {
    return this.employees.list(q);
  }

  @Get('options')
  // Staff-only: portal (client) users must never enumerate the team.
  @RequireAnyPermission(
    'dashboard.view',
    'employees.view',
    'projects.view_all',
    'projects.view_assigned',
    'tasks.view_all',
    'tasks.view_assigned',
    'leads.view',
    'clients.view',
    'time.track',
  )
  @ApiOperation({ summary: 'Active staff members for pickers (staff only — not available to client portal users)' })
  options() {
    return this.employees.options();
  }

  @Get(':membershipId')
  @RequirePermissions('employees.view')
  get(@IdParam('membershipId') id: string) {
    return this.employees.get(id);
  }

  @Get(':membershipId/workload')
  @RequirePermissions('employees.view')
  workload(@IdParam('membershipId') id: string) {
    return this.employees.workload(id);
  }

  @Patch(':membershipId')
  @RequirePermissions('employees.update')
  @ApiZodBody(updateEmployeeSchema)
  update(@IdParam('membershipId') id: string, @ZBody(updateEmployeeSchema) body: UpdateEmployee) {
    return this.employees.update(id, body);
  }

  @Post(':membershipId/deactivate')
  @HttpCode(200)
  @RequirePermissions('employees.deactivate')
  @ApiOperation({ summary: 'Suspend the membership — access is revoked immediately' })
  @ApiZodBody(deactivateEmployeeSchema)
  deactivate(@IdParam('membershipId') id: string, @ZBody(deactivateEmployeeSchema) body: z.output<typeof deactivateEmployeeSchema>) {
    return this.employees.deactivate(id, body);
  }

  @Post(':membershipId/reactivate')
  @HttpCode(200)
  @RequirePermissions('employees.deactivate')
  reactivate(@IdParam('membershipId') id: string) {
    return this.employees.reactivate(id);
  }
}
