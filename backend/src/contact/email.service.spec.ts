import type { MockedFunction } from 'vitest';
import * as nodemailer from 'nodemailer';
import { ConfigService } from '@nestjs/config';
import { EmailService } from './email.service';

vi.mock('nodemailer', () => ({
  createTransport: vi.fn(),
}));

describe('EmailService', () => {
  const createTransportMock = nodemailer.createTransport as MockedFunction<
    typeof nodemailer.createTransport
  >;
  const sendMailMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    createTransportMock.mockReturnValue({ sendMail: sendMailMock } as any);
    sendMailMock.mockResolvedValue({ messageId: 'message-1' });
  });

  it('attaches the validated in-memory buffer instead of a persistent local path', async () => {
    const configService = {
      get: vi.fn(
        (key: string) =>
          ({
            SMTP_HOST: 'smtp.example.com',
            SMTP_USER: 'mailer@example.com',
            SMTP_PASS: 'password',
            ADMIN_EMAILS: 'admin@example.com',
          })[key],
      ),
    } as unknown as ConfigService;
    const service = new EmailService(configService);
    const buffer = Buffer.from('image bytes');

    await service.sendContactNotification(
      {
        name: 'Customer\nInjected Header',
        email: 'customer@example.com',
        message: 'Please call me',
      },
      {
        originalname: '../vehicle\nphoto.jpg',
        buffer,
        mimetype: 'image/jpeg',
      } as Express.Multer.File,
    );

    expect(sendMailMock).toHaveBeenCalledWith(
      expect.objectContaining({
        subject: 'New Contact Form Submission from Customer Injected Header',
        attachments: [
          expect.objectContaining({
            filename: 'vehicle_photo.jpg',
            content: buffer,
            contentType: 'image/jpeg',
          }),
        ],
      }),
    );
    expect(sendMailMock.mock.calls[0][0].attachments[0]).not.toHaveProperty(
      'path',
    );
  });

  it.each([
    [undefined, 587, false],
    ['2525', 2525, false],
    ['465', 465, true],
  ])('uses implicit TLS only on port 465 (%s)', (smtpPort, port, secure) => {
    new EmailService({
      get: (key: string) => (key === 'SMTP_PORT' ? smtpPort : undefined),
    } as unknown as ConfigService);

    expect(createTransportMock).toHaveBeenCalledWith(
      expect.objectContaining({ port, secure }),
    );
  });
});
