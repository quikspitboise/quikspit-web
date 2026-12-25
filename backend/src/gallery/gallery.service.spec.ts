import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { UpdateGalleryItemDto } from './dto/update-gallery-item.dto';
import { GalleryService } from './gallery.service';
import { GalleryAssetType } from './entities/gallery-item.entity';

describe('GalleryService', () => {
  const repositoryMock = {
    count: vi.fn(),
    create: vi.fn((entity) => entity),
    createQueryBuilder: vi.fn(),
    find: vi.fn(),
    findOne: vi.fn(),
    save: vi.fn(),
    remove: vi.fn(),
  };

  const cloudinaryMock = {
    deleteFile: vi.fn(),
  };

  const loggerMock = {
    error: vi.fn(),
    log: vi.fn(),
  };

  let service: GalleryService;

  beforeEach(() => {
    vi.clearAllMocks();
    repositoryMock.count.mockResolvedValue(1);
    service = new GalleryService(
      repositoryMock as any,
      cloudinaryMock as any,
      loggerMock as any,
    );
  });

  it('creates a single-image gallery item and persists the uploaded Cloudinary asset', async () => {
    repositoryMock.createQueryBuilder.mockReturnValue({
      select: vi.fn().mockReturnThis(),
      getRawOne: vi.fn().mockResolvedValue({ maxDisplayOrder: 2 }),
    });
    repositoryMock.save.mockImplementation(async (entity) => ({
      ...entity,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    }));

    const item = await service.create('user_owner', {
      title: 'Wheel detail',
      description: 'Freshly cleaned wheels',
      categories: ['exterior', 'showcase'],
      tags: ['wheels', 'detail'],
      assetType: GalleryAssetType.SINGLE,
      imageAsset: {
        publicId: 'quikspit/gallery/new-item-single',
        secureUrl: 'https://res.cloudinary.com/demo/image/upload/new-item.jpg',
        width: 1200,
        height: 800,
        format: 'jpg',
        bytes: 1024,
      },
    });

    expect(repositoryMock.save).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Wheel detail',
        createdByUserId: 'user_owner',
        imagePublicId: 'quikspit/gallery/new-item-single',
      }),
    );
    expect(item.imageUrl).toBe('quikspit/gallery/new-item-single');
  });

  it('deletes tracked Cloudinary assets before removing the gallery item record', async () => {
    repositoryMock.findOne.mockResolvedValue({
      id: 'detail-1',
      title: 'Exterior Detail',
      description: 'Full exterior restoration',
      categories: ['comparison', 'exterior'],
      tags: ['exterior'],
      assetType: GalleryAssetType.COMPARISON,
      imagePublicId: null,
      beforePublicId: 'quikspit/gallery/before',
      afterPublicId: 'quikspit/gallery/after',
      displayOrder: 0,
      createdByUserId: null,
      updatedByUserId: null,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    });
    cloudinaryMock.deleteFile.mockResolvedValue(true);

    await service.remove('detail-1', 'user_owner');

    expect(cloudinaryMock.deleteFile).toHaveBeenNthCalledWith(
      1,
      'quikspit/gallery/before',
    );
    expect(cloudinaryMock.deleteFile).toHaveBeenNthCalledWith(
      2,
      'quikspit/gallery/after',
    );
    expect(repositoryMock.remove).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'detail-1' }),
    );
  });

  it.each([
    [{ description: '', altText: ' ' }, null, null],
    [{ description: null, altText: null }, null, null],
    [{ title: 'Renamed' }, 'Old description', 'Old alt text'],
  ])(
    'clears emptied text and keeps omitted text (%j)',
    async (body, description, altText) => {
      repositoryMock.findOne.mockResolvedValue({
        id: 'detail-1',
        title: 'Exterior Detail',
        description: 'Old description',
        altText: 'Old alt text',
        categories: ['exterior'],
        tags: [],
        assetType: GalleryAssetType.SINGLE,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      });
      repositoryMock.save.mockImplementation(async (entity) => entity);

      await service.update(
        'detail-1',
        'user_owner',
        plainToInstance(UpdateGalleryItemDto, body, {
          enableImplicitConversion: true,
        }),
      );

      expect(repositoryMock.save).toHaveBeenCalledWith(
        expect.objectContaining({ description, altText }),
      );
    },
  );

  it('falls back to legacy single categories for existing items with empty categories', async () => {
    repositoryMock.find.mockResolvedValue([
      {
        id: 'external-1',
        title: 'Professional Detailing Results',
        description: null,
        categories: [],
        tags: ['exterior'],
        assetType: GalleryAssetType.SINGLE,
        imagePublicId: 'IMG_5095_molq77',
        beforePublicId: null,
        afterPublicId: null,
        displayOrder: 0,
        createdByUserId: null,
        updatedByUserId: null,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      },
    ]);

    const items = await service.listAdmin();

    expect(items[0]?.categories).toEqual(['exterior']);
  });
});
