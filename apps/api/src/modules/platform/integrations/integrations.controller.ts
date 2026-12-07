import { Controller, Delete, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { connectIntegrationSchema, type ConnectIntegrationInput } from '@splec/shared';
import { RequirePermissions } from '../../../core/auth/auth.decorators';
import { ZBody } from '../../../core/validation/zod';
import { IntegrationsService } from './integrations.service';

@ApiTags('Integrations')
@Controller('integrations')
export class IntegrationsController {
  constructor(private readonly integrations: IntegrationsService) {}

  @Get('catalog')
  @RequirePermissions('integrations.view')
  catalog() {
    return this.integrations.catalog();
  }

  @Get('connections')
  @RequirePermissions('integrations.view')
  connections() {
    return this.integrations.connections();
  }

  @Post(':provider/connect')
  @HttpCode(200)
  @RequirePermissions('integrations.manage')
  connect(@Param('provider') provider: string, @ZBody(connectIntegrationSchema) body: ConnectIntegrationInput) {
    return this.integrations.connect(provider, body);
  }

  @Delete('connections/:id')
  @HttpCode(204)
  @RequirePermissions('integrations.manage')
  async disconnect(@Param('id') id: string) {
    await this.integrations.disconnect(id);
  }
}
