import { Controller, Delete, Get, HttpCode, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  createExpenseSchema,
  createInvoiceSchema,
  expenseListQuerySchema,
  financeSummaryQuerySchema,
  invoiceListQuerySchema,
  paymentListQuerySchema,
  recordPaymentSchema,
  refundSchema,
  rejectExpenseSchema,
  updateExpenseSchema,
  updateInvoiceSchema,
  type CreateExpenseInput,
  type CreateInvoiceInput,
  type ExpenseListQuery,
  type FinanceSummaryQuery,
  type InvoiceListQuery,
  type PaymentListQuery,
  type RecordPaymentInput,
  type RefundInput,
  type RejectExpenseInput,
  type UpdateExpenseInput,
  type UpdateInvoiceInput,
} from '@splec/shared';
import { RequirePermissions } from '../../core/auth/auth.decorators';
import { ApiZodBody, ApiZodQuery, IdParam, ZBody, ZQuery } from '../../core/validation/zod';
import { ExpensesService } from './expenses.service';
import { FinanceSummaryService } from './finance-summary.service';
import { InvoicesService } from './invoices.service';
import { PaymentsService } from './payments.service';

@ApiTags('Finance · Invoices')
@Controller('invoices')
export class InvoicesController {
  constructor(private readonly invoices: InvoicesService) {}

  @Get()
  @RequirePermissions('invoices.view')
  @ApiZodQuery(invoiceListQuerySchema)
  list(@ZQuery(invoiceListQuerySchema) q: InvoiceListQuery) {
    return this.invoices.list(q);
  }

  @Get('stats')
  @RequirePermissions('invoices.view')
  stats() {
    return this.invoices.stats();
  }

  @Get('next-number')
  @RequirePermissions('invoices.view')
  nextNumber() {
    return this.invoices.nextNumber();
  }

  @Post()
  @RequirePermissions('invoices.create')
  @ApiZodBody(createInvoiceSchema)
  create(@ZBody(createInvoiceSchema) body: CreateInvoiceInput) {
    return this.invoices.create(body);
  }

  @Get(':id')
  @RequirePermissions('invoices.view')
  get(@IdParam() id: string) {
    return this.invoices.get(id);
  }

  @Patch(':id')
  @RequirePermissions('invoices.update')
  @ApiZodBody(updateInvoiceSchema)
  update(@IdParam() id: string, @ZBody(updateInvoiceSchema) body: UpdateInvoiceInput) {
    return this.invoices.update(id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('invoices.delete')
  remove(@IdParam() id: string) {
    return this.invoices.remove(id);
  }

  @Post(':id/issue')
  @HttpCode(200)
  @RequirePermissions('invoices.issue')
  issue(@IdParam() id: string) {
    return this.invoices.issue(id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @RequirePermissions('invoices.issue')
  cancel(@IdParam() id: string) {
    return this.invoices.cancel(id);
  }
}

@ApiTags('Finance · Payments')
@Controller('payments')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Get()
  @RequirePermissions('payments.view')
  @ApiZodQuery(paymentListQuerySchema)
  list(@ZQuery(paymentListQuerySchema) q: PaymentListQuery) {
    return this.payments.list(q);
  }

  @Post()
  @RequirePermissions('payments.record')
  @ApiZodBody(recordPaymentSchema)
  record(@ZBody(recordPaymentSchema) body: RecordPaymentInput) {
    return this.payments.record(body);
  }

  @Post(':id/refund')
  @HttpCode(200)
  @RequirePermissions('payments.refund')
  @ApiZodBody(refundSchema)
  refund(@IdParam() id: string, @ZBody(refundSchema) body: RefundInput) {
    return this.payments.refund(id, body);
  }
}

@ApiTags('Finance · Expenses')
@Controller('expenses')
export class ExpensesController {
  constructor(private readonly expenses: ExpensesService) {}

  @Get()
  @RequirePermissions('expenses.view')
  @ApiZodQuery(expenseListQuerySchema)
  list(@ZQuery(expenseListQuerySchema) q: ExpenseListQuery) {
    return this.expenses.list(q);
  }

  @Get('summary')
  @RequirePermissions('expenses.view')
  @ApiZodQuery(expenseListQuerySchema)
  summary(@ZQuery(expenseListQuerySchema) q: ExpenseListQuery) {
    return this.expenses.summary(q);
  }

  @Get(':id')
  @RequirePermissions('expenses.view')
  get(@IdParam() id: string) {
    return this.expenses.get(id);
  }

  @Post()
  @RequirePermissions('expenses.create')
  @ApiZodBody(createExpenseSchema)
  create(@ZBody(createExpenseSchema) body: CreateExpenseInput) {
    return this.expenses.create(body);
  }

  @Patch(':id')
  @RequirePermissions('expenses.update')
  @ApiZodBody(updateExpenseSchema)
  update(@IdParam() id: string, @ZBody(updateExpenseSchema) body: UpdateExpenseInput) {
    return this.expenses.update(id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('expenses.delete')
  remove(@IdParam() id: string) {
    return this.expenses.remove(id);
  }

  @Post(':id/approve')
  @HttpCode(200)
  @RequirePermissions('expenses.approve')
  approve(@IdParam() id: string) {
    return this.expenses.approve(id);
  }

  @Post(':id/reject')
  @HttpCode(200)
  @RequirePermissions('expenses.approve')
  @ApiZodBody(rejectExpenseSchema)
  reject(@IdParam() id: string, @ZBody(rejectExpenseSchema) body: RejectExpenseInput) {
    return this.expenses.reject(id, body);
  }

  @Post(':id/mark-paid')
  @HttpCode(200)
  @RequirePermissions('expenses.approve')
  markPaid(@IdParam() id: string) {
    return this.expenses.markPaid(id);
  }
}

@ApiTags('Finance · Reports')
@Controller('finance')
export class FinanceController {
  constructor(private readonly summary: FinanceSummaryService) {}

  @Get('summary')
  @RequirePermissions('finance.reports')
  @ApiZodQuery(financeSummaryQuerySchema)
  get(@ZQuery(financeSummaryQuerySchema) q: FinanceSummaryQuery) {
    return this.summary.summary(q);
  }
}
