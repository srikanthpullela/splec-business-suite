import { Controller, Delete, Get, HttpCode, Patch, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { roleSchema, updateRoleSchema } from '@splec/shared';
import type { z } from 'zod';
import { RequirePermissions } from '../../core/auth/auth.decorators';
import { ApiZodBody, IdParam, ZBody } from '../../core/validation/zod';
import { RolesService } from './roles.service';

@ApiTags('Roles')
@Controller('roles')
export class RolesController {
  constructor(private readonly roles: RolesService) {}

  @Get()
  @RequirePermissions('roles.view')
  list() {
    return this.roles.list();
  }

  @Get('permissions')
  @RequirePermissions('roles.view')
  @ApiOperation({ summary: 'Permission catalog grouped by module' })
  permissions() {
    return this.roles.permissionCatalog();
  }

  @Post()
  @RequirePermissions('roles.manage')
  @ApiZodBody(roleSchema)
  create(@ZBody(roleSchema) body: z.output<typeof roleSchema>) {
    return this.roles.create(body);
  }

  @Patch(':id')
  @RequirePermissions('roles.manage')
  @ApiZodBody(updateRoleSchema)
  update(@IdParam() id: string, @ZBody(updateRoleSchema) body: z.output<typeof updateRoleSchema>) {
    return this.roles.update(id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('roles.manage')
  remove(@IdParam() id: string) {
    return this.roles.remove(id);
  }
}
