import { Module } from '@nestjs/common';
import { DeliveryModule } from '../delivery/delivery.module';
import { AttachmentsController } from './attachments.controller';
import { AttachmentsService } from './attachments.service';

/** Screenshots on tickets and receipts on expenses. */
@Module({
  imports: [DeliveryModule],
  controllers: [AttachmentsController],
  providers: [AttachmentsService],
})
export class AttachmentsModule {}
