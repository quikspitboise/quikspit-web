import { SmsService } from './sms.service';

describe('SmsService', () => {
  beforeEach(() => {
    vi.stubEnv('TWILIO_ACCOUNT_SID', 'AC00000000000000000000000000000000');
    vi.stubEnv('TWILIO_AUTH_TOKEN', 'local-token');
    vi.stubEnv('TWILIO_PHONE_NUMBER', '+12025550100');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('sends invoice links through Twilio when it is configured', async () => {
    const logger = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const service = new SmsService(logger as any);
    expect(logger.error).not.toHaveBeenCalled();
    // An invoice request must finish before Vercel stops the function at 30 s.
    expect((service as any).twilioClient.httpClient.defaultTimeout).toBe(
      10_000,
    );

    const create = vi
      .spyOn((service as any).twilioClient.messages, 'create')
      .mockResolvedValue({ sid: 'SM1' });

    await expect(
      service.sendInvoiceLink('+12025550123', 'https://invoice.example/1'),
    ).resolves.toBe('SM1');
    expect(create).toHaveBeenCalledWith({
      to: '+12025550123',
      from: '+12025550100',
      body: expect.stringContaining('https://invoice.example/1'),
    });
  });
});
