import { DataSource, type DataSourceOptions } from 'typeorm';
import { GalleryItemEntity } from '../src/gallery/entities/gallery-item.entity';

export function getTargetOptions(
  env: NodeJS.ProcessEnv,
): DataSourceOptions | null {
  if (
    !env.TARGET_HOST ||
    !env.TARGET_USERNAME ||
    !env.TARGET_PASSWORD ||
    !env.TARGET_DATABASE
  ) {
    return null;
  }

  return {
    type: 'postgres',
    host: env.TARGET_HOST,
    port: parseInt(env.TARGET_PORT || '5432', 10),
    username: env.TARGET_USERNAME,
    password: env.TARGET_PASSWORD,
    database: env.TARGET_DATABASE,
    entities: [GalleryItemEntity],
    ssl: { rejectUnauthorized: true },
  };
}

export async function upsertGalleryItem(
  target: DataSource,
  item: GalleryItemEntity,
): Promise<void> {
  await target
    .createQueryBuilder()
    .insert()
    .into(GalleryItemEntity)
    .values({ ...item })
    .orUpdate(
      // Rows that already exist keep the target's visibility and alt text.
      [
        'title',
        'description',
        'categories',
        'tags',
        'assetType',
        'imagePublicId',
        'beforePublicId',
        'afterPublicId',
        'imageAsset',
        'beforeAsset',
        'afterAsset',
        'displayOrder',
        'createdByUserId',
        'updatedByUserId',
        'updatedAt',
      ],
      ['id'],
    )
    .execute();
}
