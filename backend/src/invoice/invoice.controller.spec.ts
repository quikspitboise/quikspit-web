import { Test } from '@nestjs/testing';
import request from 'supertest';
import { InvoiceController } from './invoice.controller';
import { InvoiceService } from './invoice.service';
import { LoggerService } from '../common/logger.service';
import { ClerkAuthGuard } from '../auth/clerk-auth.guard';
import { AdminAllowlistGuard } from '../auth/admin-allowlist.guard';

describe('InvoiceController', () => {
  it('requires both Clerk authentication and the admin allowlist', () => {
    const guards = Reflect.getMetadata('__guards__', InvoiceController);

    expect(guards).toEqual(
      expect.arrayContaining([ClerkAuthGuard, AdminAllowlistGuard]),
    );
  });

  it('keeps the static config route ahead of the invoice ID route', async () => {
    const invoiceService = {
      getConfig: vi.fn().mockReturnValue({}),
      getInvoice: vi.fn(),
    };
    const module = await Test.createTestingModule({
      controllers: [InvoiceController],
      providers: [
        { provide: InvoiceService, useValue: invoiceService },
        { provide: LoggerService, useValue: { log: vi.fn() } },
      ],
    })
      .overrideGuard(ClerkAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(AdminAllowlistGuard)
      .useValue({ canActivate: () => true })
      .compile();
    const app = module.createNestApplication({ logger: false });

    try {
      await app.init();
      await request(app.getHttpServer()).get('/invoices/config').expect(200);

      expect(invoiceService.getConfig).toHaveBeenCalledTimes(1);
      expect(invoiceService.getInvoice).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });
});
