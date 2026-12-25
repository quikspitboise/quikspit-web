import {
  Controller,
  Post,
  Get,
  Body,
  Param,
  HttpCode,
  HttpStatus,
  BadRequestException,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { InvoiceService, type InvoiceDetails } from './invoice.service';
import {
  CreateInvoiceDto,
  SendInvoiceDto,
  SendInvoiceRequestDto,
} from './dto/create-invoice.dto';
import { LoggerService } from '../common/logger.service';
import { AdminAllowlistGuard } from '../auth/admin-allowlist.guard';
import { ClerkAuthGuard } from '../auth/clerk-auth.guard';

@Controller('invoices')
@UseGuards(ClerkAuthGuard, AdminAllowlistGuard)
export class InvoiceController {
  constructor(
    private readonly invoiceService: InvoiceService,
    private readonly logger: LoggerService,
  ) {}

  /**
   * Create a new invoice
   *
   * By default, creates a draft invoice. Set createAsDraft: false to send immediately.
   */
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post()
  @HttpCode(HttpStatus.CREATED)
  async createInvoice(@Body() dto: CreateInvoiceDto) {
    this.logger.log('Creating invoice', {
      customerName: dto.customerName,
      lineItemCount: dto.lineItems?.length || 0,
      createAsDraft: dto.createAsDraft,
    });

    const result = await this.invoiceService.createInvoice(dto);

    return {
      success: true,
      message:
        dto.createAsDraft !== false
          ? 'Draft invoice created successfully'
          : result.emailSent || result.smsSent
            ? 'Invoice created and sent successfully'
            : 'Invoice created but not delivered. Send it again by its ID.',
      data: result,
    };
  }

  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post(':id/send')
  @HttpCode(HttpStatus.OK)
  async sendInvoice(
    @Param('id') invoiceId: string,
    @Body() body: SendInvoiceRequestDto,
  ) {
    this.logger.log('Sending invoice', { invoiceId });

    const dto: SendInvoiceDto = {
      invoiceId,
      ...body,
    };

    const result = await this.invoiceService.sendInvoice(dto);

    return {
      success: true,
      message:
        result.emailSent || result.smsSent
          ? 'Invoice sent successfully'
          : 'Invoice finalized but not delivered. Send it again to retry.',
      data: result,
    };
  }

  @Get('config')
  getConfig() {
    return {
      success: true,
      data: this.invoiceService.getConfig(),
    };
  }

  @Get(':id')
  async getInvoice(
    @Param('id') invoiceId: string,
  ): Promise<{ success: boolean; data: InvoiceDetails }> {
    this.logger.log('Retrieving invoice', { invoiceId });

    const invoice = await this.invoiceService.getInvoice(invoiceId);

    if (!invoice) {
      throw new BadRequestException('Invoice not found');
    }

    return {
      success: true,
      data: {
        id: invoice.id,
        number: invoice.number,
        status: invoice.status,
        total: (invoice.total || 0) / 100,
        amountDue: (invoice.amount_due || 0) / 100,
        amountPaid: (invoice.amount_paid || 0) / 100,
        hostedInvoiceUrl: invoice.hosted_invoice_url,
        pdfUrl: invoice.invoice_pdf,
        created: invoice.created,
        dueDate: invoice.due_date,
      },
    };
  }
}
