import {
  GalleryAssetType,
  GalleryItemEntity,
} from '../src/gallery/entities/gallery-item.entity';
import { getTargetOptions, upsertGalleryItem } from '../scripts/gallery-seed';
import { createPostgresTestContext } from './postgres-helper';

describe('production gallery seed', () => {
  let context: Awaited<ReturnType<typeof createPostgresTestContext>>;
  const savedAt = new Date('2026-01-01T00:00:00.000Z');
  const asset = {
    publicId: 'quikspit/gallery/new',
    secureUrl: 'https://res.cloudinary.com/demo/image/upload/new.jpg',
    width: 1200,
    height: 800,
    format: 'jpg',
    bytes: 1024,
  };
  const item: GalleryItemEntity = {
    id: 'hidden-1',
    title: 'Hidden item',
    description: null,
    altText: 'A red car',
    categories: ['exterior'],
    tags: ['wash', 'wax'],
    assetType: GalleryAssetType.SINGLE,
    imagePublicId: asset.publicId,
    beforePublicId: null,
    afterPublicId: null,
    imageAsset: asset,
    beforeAsset: null,
    afterAsset: null,
    isVisible: false,
    displayOrder: 3,
    createdByUserId: 'owner',
    updatedByUserId: 'owner',
    createdAt: savedAt,
    updatedAt: savedAt,
  };
  const items = () => context.dataSource.getRepository(GalleryItemEntity);

  beforeAll(async () => {
    context = await createPostgresTestContext();
  });

  beforeEach(async () => {
    await items().clear();
  });

  afterAll(async () => {
    await context?.close();
  });

  it('copies a new item unchanged', async () => {
    await upsertGalleryItem(context.dataSource, item);
    expect(await items().findOneByOrFail({ id: item.id })).toEqual(item);
  });

  it('updates an existing item but keeps its visibility and alt text', async () => {
    await items().insert({
      ...item,
      title: 'Old title',
      altText: 'Edited in production',
      tags: [],
      imageAsset: { ...asset, publicId: 'quikspit/gallery/old' },
      isVisible: true,
    });
    await upsertGalleryItem(context.dataSource, item);
    expect(await items().findOneByOrFail({ id: item.id })).toEqual({
      ...item,
      altText: 'Edited in production',
      isVisible: true,
    });
  });

  it('verifies the production certificate', () => {
    expect(
      getTargetOptions({
        TARGET_HOST: 'db.example',
        TARGET_USERNAME: 'owner',
        TARGET_PASSWORD: 'password',
        TARGET_DATABASE: 'quikspit',
      }),
    ).toMatchObject({ ssl: { rejectUnauthorized: true } });
  });
});
