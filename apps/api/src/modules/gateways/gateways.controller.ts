import {
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Req,
  type RawBodyRequest,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import {
  paymentOrderListQuerySchema,
  razorpayVerifySchema,
  type PayLinkDto,
  type PaymentOrderListQuery,
  type RazorpayVerifyInput,
} from '@splec/shared';
import type { Request } from 'express';
import {
  Public,
  RequireAnyPermission,
  RequirePermissions,
  requireAuth,
} from '../../core/auth/auth.decorators';
import { ApiZodBody, ApiZodQuery, IdParam, ZBody, ZQuery } from '../../core/validation/zod';
import { PayLinksService } from './pay-links.service';
import { RazorpayPaymentsService } from './razorpay-payments.service';
import { RazorpayWebhooksService } from './razorpay-webhooks.service';

@ApiTags('Payment gateways')
@Controller('gateways/razorpay')
export class RazorpayGatewayController {
  constructor(private readonly razorpay: RazorpayPaymentsService) {}

  @Get()
  @RequirePermissions('integrations.view')
  @ApiOperation({
    summary:
      'Razorpay connection status (mode, masked key id, webhook URL, last webhook, counts) — never secrets',
  })
  status() {
    return this.razorpay.status();
  }

  @Get('orders')
  @RequirePermissions('payments.view')
  @ApiZodQuery(paymentOrderListQuerySchema)
  orders(@ZQuery(paymentOrderListQuerySchema) q: PaymentOrderListQuery) {
    return this.razorpay.listOrders(q);
  }

  @Post('orders/:id/refresh')
  @HttpCode(200)
  @RequirePermissions('payments.record')
  @ApiOperation({
    summary: 'Reconcile: fetch the order from Razorpay and record any captured payment that was missed',
  })
  refresh(@IdParam() id: string) {
    return this.razorpay.refreshOrder(id);
  }
}

@ApiTags('Payment links')
@Controller('invoices')
export class PayLinksController {
  constructor(
    private readonly payLinks: PayLinksService,
    private readonly razorpay: RazorpayPaymentsService,
  ) {}

  @Post(':id/pay-link')
  @RequirePermissions('invoices.view')
  @RequireAnyPermission('payments.record', 'invoices.issue')
  @ApiOperation({ summary: 'Create a public payment link (/pay/:token) for an issued, unpaid invoice' })
  async create(@IdParam() id: string): Promise<PayLinkDto> {
    const tenantId = requireAuth().tenantId!;
    const { url, expiresAt } = await this.payLinks.getOrCreateInvoicePayLink(tenantId, id);
    const { online, onlineUnavailableReason } = await this.razorpay.onlineForInvoice(tenantId, id);
    return {
      url,
      expiresAt,
      online: online ? { provider: online.provider, mode: online.mode } : null,
      onlineUnavailableReason,
    };
  }

  @Delete(':id/pay-links')
  @HttpCode(204)
  @RequirePermissions('invoices.view')
  @RequireAnyPermission('payments.record', 'invoices.issue')
  @ApiOperation({ summary: 'Revoke every payment link of the invoice' })
  async revoke(@IdParam() id: string): Promise<void> {
    await this.payLinks.revokeInvoicePayLinks(requireAuth().tenantId!, id);
  }
}

/** Public invoice payment page API — no account needed; the unguessable link token is the credential. */
@ApiTags('Public · Pay invoice')
@Public()
@Controller('public/pay')
export class PublicPayController {
  constructor(private readonly razorpay: RazorpayPaymentsService) {}

  @Get(':token')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Public: invoice summary and online payment availability for a pay link' })
  get(@Param('token') token: string) {
    return this.razorpay.publicInvoice(token);
  }

  @Post(':token/order')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Public: create (or reuse) a Razorpay order for the balance due' })
  order(@Param('token') token: string) {
    return this.razorpay.createOrder(token);
  }

  @Post(':token/verify')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary:
      'Public: verify the Checkout signature, confirm with Razorpay and record the payment (idempotent)',
  })
  @ApiZodBody(razorpayVerifySchema)
  verify(@Param('token') token: string, @ZBody(razorpayVerifySchema) body: RazorpayVerifyInput) {
    return this.razorpay.verify(token, body);
  }
}

/** Razorpay → Elqyra webhooks. Signature-verified; invalid signatures are rate limited separately. */
@ApiTags('Payment gateways')
@Public()
@SkipThrottle()
@Controller('webhooks/razorpay')
export class RazorpayWebhookController {
  constructor(private readonly webhooks: RazorpayWebhooksService) {}

  @Post(':connectionId')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Razorpay webhook receiver (X-Razorpay-Signature verified; events payment.captured, order.paid, payment.failed)',
  })
  receive(@Param('connectionId') connectionId: string, @Req() req: RawBodyRequest<Request>) {
    return this.webhooks.receive(connectionId, req.headers, req.rawBody, req.ip);
  }
}
