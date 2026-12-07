import { Controller, Delete, Get, HttpCode, Patch, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  branchSchema,
  departmentSchema,
  updateBranchSchema,
  updateCompanyProfileSchema,
  updateDepartmentSchema,
  type UpdateCompanyProfile,
} from '@splec/shared';
import type { z } from 'zod';
import { RequirePermissions } from '../../core/auth/auth.decorators';
import { ApiZodBody, IdParam, ZBody } from '../../core/validation/zod';
import { CompanyService } from './company.service';

@ApiTags('Company')
@Controller('company')
export class CompanyController {
  constructor(private readonly company: CompanyService) {}

  @Get('profile')
  @RequirePermissions('company.view')
  @ApiOperation({ summary: 'Company profile, tax, invoicing, localization and branding settings' })
  getProfile() {
    return this.company.getProfile();
  }

  @Patch('profile')
  @RequirePermissions('company.manage')
  @ApiZodBody(updateCompanyProfileSchema)
  updateProfile(@ZBody(updateCompanyProfileSchema) body: UpdateCompanyProfile) {
    return this.company.updateProfile(body);
  }
}

@ApiTags('Company')
@Controller('departments')
export class DepartmentsController {
  constructor(private readonly company: CompanyService) {}

  @Get()
  @RequirePermissions('employees.view')
  list() {
    return this.company.listDepartments();
  }

  @Post()
  @RequirePermissions('departments.manage')
  @ApiZodBody(departmentSchema)
  create(@ZBody(departmentSchema) body: z.output<typeof departmentSchema>) {
    return this.company.createDepartment(body);
  }

  @Patch(':id')
  @RequirePermissions('departments.manage')
  @ApiZodBody(updateDepartmentSchema)
  update(@IdParam() id: string, @ZBody(updateDepartmentSchema) body: z.output<typeof updateDepartmentSchema>) {
    return this.company.updateDepartment(id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('departments.manage')
  remove(@IdParam() id: string) {
    return this.company.deleteDepartment(id);
  }
}

@ApiTags('Company')
@Controller('branches')
export class BranchesController {
  constructor(private readonly company: CompanyService) {}

  @Get()
  @RequirePermissions('company.view')
  list() {
    return this.company.listBranches();
  }

  @Post()
  @RequirePermissions('departments.manage')
  @ApiZodBody(branchSchema)
  create(@ZBody(branchSchema) body: z.output<typeof branchSchema>) {
    return this.company.createBranch(body);
  }

  @Patch(':id')
  @RequirePermissions('departments.manage')
  @ApiZodBody(updateBranchSchema)
  update(@IdParam() id: string, @ZBody(updateBranchSchema) body: z.output<typeof updateBranchSchema>) {
    return this.company.updateBranch(id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('departments.manage')
  remove(@IdParam() id: string) {
    return this.company.deleteBranch(id);
  }
}
