import { Controller, Get, HttpCode, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { changePlanSchema, type ChangePlanInput } from '@splec/shared';
import { AllowNoTenant, RequireAnyPermission, RequirePermissions } from '../../../core/auth/auth.decorators';
import { ApiZodBody, ZBody } from '../../../core/validation/zod';
import { SubscriptionService } from './subscription.service';

@ApiTags('Subscription')
@Controller()
export class SubscriptionController {
  constructor(private readonly subscription: SubscriptionService) {}

  /** Public plan list (any signed-in user — also shown before a company is selected). */
  @Get('plans')
  @AllowNoTenant()
  plans() {
    return this.subscription.plans();
  }

  @Get('subscription')
  @RequirePermissions('subscription.view')
  get() {
    return this.subscription.get();
  }

  /** The company's file storage in detail; for directors on the Subscription and Documents pages. */
  @Get('subscription/storage')
  @RequireAnyPermission('subscription.view', 'documents.view')
  storage() {
    return this.subscription.storage();
  }

  @Post('subscription/change-plan')
  @HttpCode(200)
  @RequirePermissions('subscription.manage')
  @ApiZodBody(changePlanSchema)
  changePlan(@ZBody(changePlanSchema) body: Required<ChangePlanInput>) {
    return this.subscription.changePlan(body);
  }
}
