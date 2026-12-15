import { Controller, Delete, Get, HttpCode, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  assetListQuerySchema,
  assignAssetSchema,
  createAssetSchema,
  returnAssetSchema,
  updateAssetSchema,
  type AssetListQuery,
  type AssignAssetInput,
  type CreateAssetInput,
  type ReturnAssetInput,
  type UpdateAssetInput,
} from '@splec/shared';
import { RequirePermissions } from '../../core/auth/auth.decorators';
import { ApiZodBody, ApiZodQuery, IdParam, ZBody, ZQuery } from '../../core/validation/zod';
import { AssetsService } from './assets.service';

@ApiTags('Assets')
@Controller('assets')
export class AssetsController {
  constructor(private readonly assets: AssetsService) {}

  @Get()
  @RequirePermissions('assets.view')
  @ApiZodQuery(assetListQuerySchema)
  list(@ZQuery(assetListQuerySchema) q: AssetListQuery) {
    return this.assets.list(q);
  }

  @Get('summary')
  @RequirePermissions('assets.view')
  summary() {
    return this.assets.summary();
  }

  @Post()
  @RequirePermissions('assets.manage')
  @ApiZodBody(createAssetSchema)
  create(@ZBody(createAssetSchema) body: CreateAssetInput) {
    return this.assets.create(body);
  }

  @Get(':id')
  @RequirePermissions('assets.view')
  get(@IdParam() id: string) {
    return this.assets.get(id);
  }

  @Patch(':id')
  @RequirePermissions('assets.manage')
  @ApiZodBody(updateAssetSchema)
  update(@IdParam() id: string, @ZBody(updateAssetSchema) body: UpdateAssetInput) {
    return this.assets.update(id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('assets.manage')
  async remove(@IdParam() id: string) {
    await this.assets.remove(id);
  }

  @Post(':id/assign')
  @HttpCode(200)
  @RequirePermissions('assets.manage')
  @ApiZodBody(assignAssetSchema)
  assign(@IdParam() id: string, @ZBody(assignAssetSchema) body: AssignAssetInput) {
    return this.assets.assign(id, body);
  }

  @Post(':id/return')
  @HttpCode(200)
  @RequirePermissions('assets.manage')
  @ApiZodBody(returnAssetSchema)
  giveBack(@IdParam() id: string, @ZBody(returnAssetSchema) body: ReturnAssetInput) {
    return this.assets.return(id, body);
  }
}
