import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { InvoiceController } from './invoice.controller';
import { InvoiceService } from './invoice.service';
import { SmsService } from '../common/sms.service';

@Module({
  imports: [AuthModule],
  controllers: [InvoiceController],
  providers: [InvoiceService, SmsService],
  exports: [InvoiceService, SmsService],
})
export class InvoiceModule {}
