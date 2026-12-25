import { Test, TestingModule } from '@nestjs/testing';
import { ContactController } from './contact.controller';
import { ContactService } from './contact.service';
import { LoggerService } from '../common/logger.service';

describe('ContactController', () => {
  let controller: ContactController;

  const contactServiceMock = {
    saveContactForm: vi.fn(),
    sendContactEmail: vi.fn(),
  };

  const loggerMock = {
    log: vi.fn(),
    error: vi.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [ContactController],
      providers: [
        { provide: ContactService, useValue: contactServiceMock },
        { provide: LoggerService, useValue: loggerMock },
      ],
    }).compile();

    controller = module.get<ContactController>(ContactController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('sends the email without waiting for the photo upload', async () => {
    let finishUpload!: (record: object) => void;
    contactServiceMock.saveContactForm.mockReturnValue(
      new Promise((resolve) => {
        finishUpload = resolve;
      }),
    );
    contactServiceMock.sendContactEmail.mockResolvedValue(undefined);
    const contact = { name: 'A', email: 'a@example.com', message: 'Hello' };

    const response = controller.submitContactForm(contact);
    await vi.waitFor(() =>
      expect(contactServiceMock.sendContactEmail).toHaveBeenCalled(),
    );
    finishUpload({ id: '1' });
    await expect(response).resolves.toMatchObject({ data: { id: '1' } });
  });
});
