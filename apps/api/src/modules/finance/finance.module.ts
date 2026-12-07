import { Module } from '@nestjs/common';
import { ExpensesService } from './expenses.service';
import { ExpensesController, FinanceController, InvoicesController, PaymentsController } from './finance.controller';
import { FinanceSummaryService } from './finance-summary.service';
import { InvoicesService } from './invoices.service';
import { OverdueSweepService } from './overdue-sweep.service';
import { PaymentsService } from './payments.service';

/** Finance: GST invoices, manual payments & receipts, expenses with approvals, financial summary. */
@Module({
  controllers: [InvoicesController, PaymentsController, ExpensesController, FinanceController],
  providers: [InvoicesService, PaymentsService, ExpensesService, FinanceSummaryService, OverdueSweepService],
  exports: [InvoicesService, PaymentsService, ExpensesService, FinanceSummaryService, OverdueSweepService],
})
export class FinanceModule {}
