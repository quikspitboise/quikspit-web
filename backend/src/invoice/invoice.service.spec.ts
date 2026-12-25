import { InvoiceService } from './invoice.service';

describe('InvoiceService', () => {
  const loggerMock = {
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  };
  const smsServiceMock = {
    sendInvoiceLink: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.STRIPE_SECRET_KEY = 'sk_test_local';
  });

  afterEach(() => {
    delete process.env.STRIPE_SECRET_KEY;
  });

  it('surfaces finalization failures instead of reporting a successful send', async () => {
    const service = new InvoiceService(
      loggerMock as any,
      smsServiceMock as any,
    );
    const finalizeInvoiceMock = vi
      .fn()
      .mockRejectedValue(new Error('Stripe finalization failed'));
    const sendInvoiceMock = vi.fn();

    (service as any).stripe = {
      invoices: {
        retrieve: vi.fn().mockResolvedValue({
          id: 'in_local',
          status: 'draft',
          customer: 'cus_local',
        }),
        finalizeInvoice: finalizeInvoiceMock,
        sendInvoice: sendInvoiceMock,
      },
    };

    await expect(
      service.sendInvoice({ invoiceId: 'in_local' }),
    ).rejects.toThrow('Stripe finalization failed');
    expect(finalizeInvoiceMock).toHaveBeenCalledWith('in_local');
    expect(sendInvoiceMock).not.toHaveBeenCalled();
  });

  it('delivers an already finalized invoice when the first email failed', async () => {
    const service = new InvoiceService(
      loggerMock as any,
      smsServiceMock as any,
    );
    let status = 'draft';
    const finalizeInvoiceMock = vi.fn(async () => {
      if (status !== 'draft') throw new Error('Invoice is not a draft');
      status = 'open';
    });

    (service as any).stripe = {
      invoices: {
        retrieve: vi.fn(async () => ({
          id: 'in_local',
          status,
          customer: 'cus_local',
        })),
        finalizeInvoice: finalizeInvoiceMock,
        sendInvoice: vi
          .fn()
          .mockRejectedValueOnce(new Error('Stripe is unavailable'))
          .mockResolvedValue({}),
      },
    };

    await expect(
      service.sendInvoice({ invoiceId: 'in_local' }),
    ).resolves.toMatchObject({ status: 'open', emailSent: false });
    await expect(
      service.sendInvoice({ invoiceId: 'in_local' }),
    ).resolves.toMatchObject({ status: 'open', emailSent: true });
    expect(finalizeInvoiceMock).toHaveBeenCalledTimes(1);
  });

  it.each(['paid', 'void', 'uncollectible'])(
    'refuses to send a %s invoice',
    async (status) => {
      const service = new InvoiceService(
        loggerMock as any,
        smsServiceMock as any,
      );
      const sendInvoiceMock = vi.fn();

      (service as any).stripe = {
        invoices: {
          retrieve: vi.fn().mockResolvedValue({
            id: 'in_local',
            status,
            customer: 'cus_local',
          }),
          finalizeInvoice: vi.fn(),
          sendInvoice: sendInvoiceMock,
        },
      };

      await expect(
        service.sendInvoice({ invoiceId: 'in_local' }),
      ).rejects.toThrow(`Invoice is ${status} and can no longer be sent`);
      expect(sendInvoiceMock).not.toHaveBeenCalled();
    },
  );

  it('puts the line items and deposit credit on the created invoice', async () => {
    const service = new InvoiceService(
      loggerMock as any,
      smsServiceMock as any,
    );
    const pendingAmounts: number[] = [];
    let total = 0;

    (service as any).stripe = {
      customers: { create: vi.fn().mockResolvedValue({ id: 'cus_local' }) },
      invoiceItems: {
        create: vi.fn(async ({ amount }) => pendingAmounts.push(amount)),
      },
      invoices: {
        create: vi.fn(async ({ pending_invoice_items_behavior }) => {
          if (pending_invoice_items_behavior === 'include') {
            total = pendingAmounts.reduce((sum, amount) => sum + amount, 0);
          }
          return { id: 'in_local', status: 'draft' };
        }),
        retrieve: vi.fn(async () => ({
          id: 'in_local',
          status: 'draft',
          total,
        })),
      },
    };

    await expect(
      service.createInvoice({
        customerName: 'Customer',
        customerEmail: 'customer@example.com',
        lineItems: [
          { description: 'Gold Package', amount: 240 },
          { description: 'Pet Hair Removal', amount: 35 },
        ],
        depositAmount: 50,
      }),
    ).resolves.toMatchObject({ total: 225 });
  });
});
