import { Controller, Delete, Get, HttpCode, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  createWebhookSchema,
  updateWebhookSchema,
  webhookDeliveryQuerySchema,
  type CreateWebhookData,
  type UpdateWebhookData,
  type WebhookDeliveryQuery,
} from '@splec/shared';
import { RequirePermissions } from '../../../core/auth/auth.decorators';
import { ApiZodBody, ApiZodQuery, IdParam, ZBody, ZQuery } from '../../../core/validation/zod';
import { WebhooksService } from './webhooks.service';

@ApiTags('Webhooks')
@Controller('webhooks')
@RequirePermissions('webhooks.manage')
export class WebhooksController {
  constructor(private readonly webhooks: WebhooksService) {}

  @Get()
  list() {
    return this.webhooks.list();
  }

  @Post()
  @ApiZodBody(createWebhookSchema)
  create(@ZBody(createWebhookSchema) body: CreateWebhookData) {
    return this.webhooks.create(body);
  }

  @Patch(':id')
  @ApiZodBody(updateWebhookSchema)
  update(@IdParam() id: string, @ZBody(updateWebhookSchema) body: UpdateWebhookData) {
    return this.webhooks.update(id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@IdParam() id: string) {
    await this.webhooks.remove(id);
  }

  @Post(':id/rotate-secret')
  @HttpCode(200)
  rotate(@IdParam() id: string) {
    return this.webhooks.rotateSecret(id);
  }

  @Post(':id/test')
  @HttpCode(200)
  test(@IdParam() id: string) {
    return this.webhooks.test(id);
  }

  @Get(':id/deliveries')
  @ApiZodQuery(webhookDeliveryQuerySchema)
  deliveries(@IdParam() id: string, @ZQuery(webhookDeliveryQuerySchema) q: WebhookDeliveryQuery) {
    return this.webhooks.deliveries(id, q);
  }
}
