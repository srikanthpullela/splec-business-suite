import { Controller, Get, Header, HttpCode, Param, Post } from '@nestjs/common';
import { ApiOperation, ApiProduces, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { respondQuotationSchema, type RespondQuotationInput } from '@splec/shared';
import { Public } from '../../core/auth/auth.decorators';
import { ApiZodBody, ZBody } from '../../core/validation/zod';
import { pdfResponse } from './pdf-response';
import { QuotationsService } from './quotations.service';

const PUBLIC_LIMIT = { default: { limit: 20, ttl: 60_000 } };

/** Client-facing quotation approval via a share link — no account needed. */
@ApiTags('Public · Quotations')
@Controller('public/quotes')
export class PublicQuotesController {
  constructor(private readonly quotations: QuotationsService) {}

  @Public()
  @Throttle(PUBLIC_LIMIT)
  @Get(':token')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Public: the quotation behind a share link, with company branding' })
  view(@Param('token') token: string) {
    return this.quotations.publicView(token);
  }

  @Public()
  @Throttle(PUBLIC_LIMIT)
  @Get(':token/pdf')
  @ApiProduces('application/pdf')
  @Header('Cache-Control', 'private, no-store')
  async pdf(@Param('token') token: string) {
    return pdfResponse(await this.quotations.publicPdf(token));
  }

  @Public()
  @Throttle(PUBLIC_LIMIT)
  @Post(':token/respond')
  @HttpCode(200)
  @ApiOperation({ summary: 'Public: accept or decline the quotation (typed full name required)' })
  @ApiZodBody(respondQuotationSchema)
  respond(@Param('token') token: string, @ZBody(respondQuotationSchema) body: RespondQuotationInput) {
    return this.quotations.publicRespond(token, body);
  }
}
