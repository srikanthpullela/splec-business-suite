import { Controller, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { createCompanySchema, type CreateCompanyInput } from '@splec/shared';
import { AllowNoTenant, Auth } from '../../core/auth/auth.decorators';
import type { AuthContext } from '../../core/context/request-context';
import { ApiZodBody, ZBody } from '../../core/validation/zod';
import { AuthService } from '../auth/auth.service';

@ApiTags('Companies')
@Controller('companies')
export class CompaniesController {
  constructor(private readonly auth: AuthService) {}

  @AllowNoTenant()
  @Post()
  @ApiOperation({ summary: 'Create an additional company owned by the current user' })
  @ApiZodBody(createCompanySchema)
  create(@Auth() auth: AuthContext, @ZBody(createCompanySchema) body: CreateCompanyInput) {
    return this.auth.createCompany(auth, body);
  }
}
