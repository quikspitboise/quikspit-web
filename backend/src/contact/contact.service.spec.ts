import { ContactService } from './contact.service';

describe('ContactService', () => {
  it('uploads contact photos next to the other site uploads', async () => {
    const uploadBuffer = vi.fn().mockResolvedValue({
      publicId: 'quikspit/uploads/contact-1',
      secureUrl: 'https://res.cloudinary.com/demo/contact-1.jpg',
    });
    const service = new ContactService(
      {} as any,
      { log: vi.fn(), warn: vi.fn() } as any,
      { uploadBuffer } as any,
    );

    await service.saveContactForm(
      { name: 'A', email: 'a@example.com', message: 'Hello' },
      { buffer: Buffer.from('photo') } as Express.Multer.File,
    );

    expect(uploadBuffer).toHaveBeenCalledWith(
      expect.any(Buffer),
      expect.objectContaining({ folder: 'quikspit/uploads' }),
    );
  });
});
