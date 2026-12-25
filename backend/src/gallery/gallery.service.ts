import {
  BadRequestException,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { Repository } from 'typeorm';
import { FileValidationService } from '../common/file-validation.service';
import { LoggerService } from '../common/logger.service';
import { CloudinaryService } from '../cloudinary/cloudinary.service';
import { CreateGalleryItemDto } from './dto/create-gallery-item.dto';
import { ReorderGalleryItemsDto } from './dto/reorder-gallery-items.dto';
import { UpdateGalleryItemDto } from './dto/update-gallery-item.dto';
import { DEFAULT_GALLERY_ITEMS } from './default-gallery-items';
import { CloudinaryAssetDto } from './dto/cloudinary-asset.dto';
import {
  GalleryAssetType,
  GalleryCloudinaryAsset,
  GalleryItemEntity,
} from './entities/gallery-item.entity';

// Cross-instance mutex so concurrent cold starts cannot double-seed the
// default gallery items (released automatically at transaction end).
const GALLERY_SEED_ADVISORY_LOCK_KEY = 729510483721;

// True when the table is empty or a row has no usable category. The character
// list matches String.prototype.trim() so SQL and normalizeStringList agree.
const GALLERY_BOOTSTRAP_NEEDED_SQL = String.raw`
  SELECT NOT EXISTS (SELECT 1 FROM gallery_items)
    OR EXISTS (
      SELECT 1 FROM gallery_items
      WHERE (categories @? 'strict $[*] ? (@ like_regex "[^ \t\n\v\f\r\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]")') IS NOT TRUE
    ) AS needed`;

export interface GalleryItemDto {
  id: string;
  title: string;
  description?: string;
  altText?: string;
  categories?: string[];
  tags?: string[];
  beforeUrl?: string;
  afterUrl?: string;
  imageUrl?: string;
  createdAt: string;
}

export interface GalleryAdminItemDto extends GalleryItemDto {
  categories: string[];
  tags: string[];
  assetType: GalleryAssetType;
  displayOrder: number;
  isVisible: boolean;
  imagePublicId?: string | null;
  beforePublicId?: string | null;
  afterPublicId?: string | null;
  updatedAt: string;
  createdByUserId?: string | null;
  updatedByUserId?: string | null;
}

export type GalleryUploadFiles = {
  image?: Express.Multer.File[];
  beforeImage?: Express.Multer.File[];
  afterImage?: Express.Multer.File[];
};

@Injectable()
export class GalleryService implements OnModuleInit {
  constructor(
    @InjectRepository(GalleryItemEntity)
    private readonly galleryRepository: Repository<GalleryItemEntity>,
    private readonly cloudinaryService: CloudinaryService,
    private readonly logger: LoggerService,
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      // Every cold start waits here, so only take the seed lock and load the
      // table when one cheap query says there is work to do.
      if (!(await this.isBootstrapNeeded())) {
        return;
      }

      await this.seedDefaultsIfEmpty();
      await this.backfillMissingCategories();
    } catch (error) {
      // Bootstrap seeding is best-effort: a DB hiccup must never prevent the
      // module (and therefore public GETs) from starting.
      this.logger.error(
        'Gallery bootstrap seed/backfill failed; serving existing data',
        error instanceof Error ? error.stack : undefined,
        {
          error: error instanceof Error ? error.message : String(error),
        },
      );
    }
  }

  async list(): Promise<GalleryItemDto[]> {
    const items = await this.galleryRepository.find({
      where: {
        isVisible: true,
      },
      order: {
        displayOrder: 'ASC',
        createdAt: 'ASC',
      },
    });

    return items.map((item) => this.toPublicDto(item));
  }

  async listAdmin(): Promise<GalleryAdminItemDto[]> {
    const items = await this.galleryRepository.find({
      order: {
        displayOrder: 'ASC',
        createdAt: 'ASC',
      },
    });

    return items.map((item) => this.toAdminDto(item));
  }

  async create(
    adminUserId: string,
    dto: CreateGalleryItemDto,
  ): Promise<GalleryAdminItemDto> {
    const directUploadAssets = this.resolveDirectUploadAssets(dto.assetType, {
      imageAsset: dto.imageAsset,
      beforeAsset: dto.beforeAsset,
      afterAsset: dto.afterAsset,
    });

    const nextDisplayOrder = await this.resolveDisplayOrder(
      dto.displayOrder,
      adminUserId,
    );

    const item = this.galleryRepository.create({
      id: randomUUID(),
      title: dto.title,
      description: dto.description ?? null,
      altText: dto.altText ?? null,
      categories: this.normalizeCategories(dto.categories, dto.assetType),
      tags: this.normalizeStringList(dto.tags),
      assetType: dto.assetType,
      imagePublicId: directUploadAssets.imageAsset?.publicId ?? null,
      beforePublicId: directUploadAssets.beforeAsset?.publicId ?? null,
      afterPublicId: directUploadAssets.afterAsset?.publicId ?? null,
      imageAsset: directUploadAssets.imageAsset,
      beforeAsset: directUploadAssets.beforeAsset,
      afterAsset: directUploadAssets.afterAsset,
      isVisible: dto.isVisible ?? true,
      displayOrder: nextDisplayOrder,
      createdByUserId: adminUserId,
      updatedByUserId: adminUserId,
    });

    let savedItem: GalleryItemEntity;
    try {
      savedItem = await this.galleryRepository.save(item);
    } catch (error) {
      this.logger.error(
        'Failed to save gallery metadata',
        error instanceof Error ? error.stack : undefined,
        {
          adminUserId,
          assetType: dto.assetType,
          imagePublicId: item.imagePublicId,
          beforePublicId: item.beforePublicId,
          afterPublicId: item.afterPublicId,
          error: error instanceof Error ? error.message : String(error),
        },
      );
      throw error;
    }
    this.logger.log('Gallery item created', {
      galleryItemId: savedItem.id,
      adminUserId,
      assetType: savedItem.assetType,
    });

    return this.toAdminDto(savedItem);
  }

  async update(
    id: string,
    adminUserId: string,
    dto: UpdateGalleryItemDto,
  ): Promise<GalleryAdminItemDto> {
    const item = await this.findOneOrThrow(id);

    if (dto.title !== undefined) {
      item.title = dto.title;
    }

    if (dto.description !== undefined) {
      item.description = dto.description ?? null;
    }

    if (dto.altText !== undefined) {
      item.altText = dto.altText ?? null;
    }

    if (dto.categories !== undefined) {
      item.categories = this.normalizeCategories(
        dto.categories,
        item.assetType,
      );
    }

    if (dto.tags !== undefined) {
      item.tags = this.normalizeStringList(dto.tags);
    }

    if (dto.displayOrder !== undefined) {
      item.displayOrder = dto.displayOrder;
    }

    if (dto.isVisible !== undefined) {
      item.isVisible = dto.isVisible;
    }

    item.updatedByUserId = adminUserId;

    let savedItem: GalleryItemEntity;
    try {
      savedItem = await this.galleryRepository.save(item);
    } catch (error) {
      this.logger.error(
        'Failed to save replacement gallery metadata',
        error instanceof Error ? error.stack : undefined,
        {
          galleryItemId: id,
          adminUserId,
          assetType: item.assetType,
          imagePublicId: item.imagePublicId,
          beforePublicId: item.beforePublicId,
          afterPublicId: item.afterPublicId,
          error: error instanceof Error ? error.message : String(error),
        },
      );
      throw error;
    }
    this.logger.log('Gallery item updated', {
      galleryItemId: savedItem.id,
      adminUserId,
    });

    return this.toAdminDto(savedItem);
  }

  async replaceAssets(
    id: string,
    adminUserId: string,
    assets?: {
      imageAsset?: CloudinaryAssetDto;
      beforeAsset?: CloudinaryAssetDto;
      afterAsset?: CloudinaryAssetDto;
    },
  ): Promise<GalleryAdminItemDto> {
    const item = await this.findOneOrThrow(id);
    const directUploadAssets = this.resolveDirectUploadAssets(item.assetType, {
      imageAsset: assets?.imageAsset,
      beforeAsset: assets?.beforeAsset,
      afterAsset: assets?.afterAsset,
    });

    const previousPublicIds = this.getTrackedPublicIds(item);

    item.imagePublicId =
      directUploadAssets.imageAsset?.publicId ?? item.imagePublicId ?? null;
    item.beforePublicId =
      directUploadAssets.beforeAsset?.publicId ?? item.beforePublicId ?? null;
    item.afterPublicId =
      directUploadAssets.afterAsset?.publicId ?? item.afterPublicId ?? null;
    item.imageAsset = directUploadAssets.imageAsset ?? item.imageAsset ?? null;
    item.beforeAsset =
      directUploadAssets.beforeAsset ?? item.beforeAsset ?? null;
    item.afterAsset = directUploadAssets.afterAsset ?? item.afterAsset ?? null;
    item.updatedByUserId = adminUserId;

    const savedItem = await this.galleryRepository.save(item);

    await this.deleteTrackedPublicIds(
      previousPublicIds.filter(
        (publicId) => !this.getTrackedPublicIds(savedItem).includes(publicId),
      ),
    );

    this.logger.log('Gallery item assets replaced', {
      galleryItemId: savedItem.id,
      adminUserId,
    });

    return this.toAdminDto(savedItem);
  }

  async reorder(
    adminUserId: string,
    dto: ReorderGalleryItemsDto,
  ): Promise<GalleryAdminItemDto[]> {
    const existingItems = await this.galleryRepository.find({
      order: {
        displayOrder: 'ASC',
        createdAt: 'ASC',
      },
    });

    if (existingItems.length === 0) {
      return [];
    }

    const itemMap = new Map(existingItems.map((item) => [item.id, item]));
    const uniqueIds = Array.from(new Set(dto.ids));

    for (const id of uniqueIds) {
      if (!itemMap.has(id)) {
        throw new NotFoundException(`Gallery item ${id} was not found`);
      }
    }

    const remainingItems = existingItems.filter(
      (item) => !uniqueIds.includes(item.id),
    );
    const orderedItems = [
      ...uniqueIds.map((id) => itemMap.get(id)!),
      ...remainingItems,
    ];

    // One statement for the whole order: saving the entities would send one
    // UPDATE, and one database round trip, per moved row. Rows are locked in id
    // order so overlapping reorders queue instead of deadlocking, and compared
    // after locking so the later reorder replaces the earlier one completely.
    const rows = await this.galleryRepository.query<
      Array<{ id: string; updatedAt: Date }>
    >(
      `WITH locked AS (
         SELECT "id", "displayOrder", "updatedByUserId", "updatedAt"
         FROM "gallery_items"
         WHERE "id" = ANY($1::text[])
         ORDER BY "id"
         FOR UPDATE
       ), updated AS (
         UPDATE "gallery_items" AS item
         SET "displayOrder" = requested.position - 1,
             "updatedByUserId" = $2,
             "updatedAt" = now()
         FROM locked
         JOIN unnest($1::text[]) WITH ORDINALITY AS requested(id, position)
           ON requested.id = locked."id"
         WHERE item."id" = locked."id"
           AND (locked."displayOrder" IS DISTINCT FROM requested.position - 1
             OR locked."updatedByUserId" IS DISTINCT FROM $2)
         RETURNING item."id", item."updatedAt"
       )
       SELECT locked."id",
              COALESCE(updated."updatedAt", locked."updatedAt") AS "updatedAt"
       FROM locked
       LEFT JOIN updated ON updated."id" = locked."id"`,
      [orderedItems.map((item) => item.id), adminUserId],
    );
    const updatedAtById = new Map(rows.map((row) => [row.id, row.updatedAt]));

    orderedItems.forEach((item, index) => {
      item.displayOrder = index;
      item.updatedByUserId = adminUserId;
      item.updatedAt = updatedAtById.get(item.id) ?? item.updatedAt;
    });

    this.logger.log('Gallery items reordered', {
      adminUserId,
      reorderedCount: rows.length,
    });

    // An item deleted while the reorder ran has no row and is left out.
    return orderedItems
      .filter((item) => updatedAtById.has(item.id))
      .map((item) => this.toAdminDto(item));
  }

  async remove(id: string, adminUserId: string): Promise<void> {
    const item = await this.findOneOrThrow(id);
    const publicIds = this.getTrackedPublicIds(item);

    await this.galleryRepository.remove(item);
    await this.deleteTrackedPublicIds(publicIds);

    this.logger.log('Gallery item deleted', {
      galleryItemId: id,
      adminUserId,
    });
  }

  private async isBootstrapNeeded(): Promise<boolean> {
    const [row] = await this.galleryRepository.query<[{ needed: boolean }]>(
      GALLERY_BOOTSTRAP_NEEDED_SQL,
    );
    return row.needed;
  }

  private async seedDefaultsIfEmpty(): Promise<void> {
    await this.galleryRepository.manager.transaction(async (manager) => {
      await manager.query('SELECT pg_advisory_xact_lock($1)', [
        GALLERY_SEED_ADVISORY_LOCK_KEY,
      ]);

      const repository = manager.getRepository(GalleryItemEntity);
      const currentCount = await repository.count();
      if (currentCount > 0) {
        return;
      }

      const seededItems = DEFAULT_GALLERY_ITEMS.map((item, index) =>
        repository.create({
          ...item,
          description: item.description ?? null,
          imagePublicId: item.imagePublicId ?? null,
          beforePublicId: item.beforePublicId ?? null,
          afterPublicId: item.afterPublicId ?? null,
          imageAsset: null,
          beforeAsset: null,
          afterAsset: null,
          altText: null,
          isVisible: true,
          displayOrder: index,
          createdByUserId: null,
          updatedByUserId: null,
        }),
      );

      await repository.save(seededItems);
      this.logger.log('Seeded default gallery items', {
        count: seededItems.length,
      });
    });
  }

  private async backfillMissingCategories(): Promise<void> {
    const items = await this.galleryRepository.find();
    const itemsNeedingBackfill = items.filter(
      (item) => this.normalizeStringList(item.categories).length === 0,
    );

    if (itemsNeedingBackfill.length === 0) {
      return;
    }

    const backfilledItems = itemsNeedingBackfill.map((item) => ({
      ...item,
      categories: this.resolveStoredCategories(item),
    }));

    await this.galleryRepository.save(backfilledItems);
    this.logger.log('Backfilled gallery item categories', {
      count: backfilledItems.length,
    });
  }

  private async validateFiles(
    files: Array<Express.Multer.File | undefined>,
  ): Promise<void> {
    for (const file of files) {
      if (!file) {
        continue;
      }

      await FileValidationService.validateImageFile(file);
    }
  }

  private validateFilesForAssetType(
    assetType: GalleryAssetType,
    files: {
      imageFile?: Express.Multer.File;
      beforeImageFile?: Express.Multer.File;
      afterImageFile?: Express.Multer.File;
    },
  ): void {
    if (assetType === GalleryAssetType.SINGLE) {
      if (!files.imageFile) {
        throw new BadRequestException(
          'A single gallery item requires an image file',
        );
      }

      if (files.beforeImageFile || files.afterImageFile) {
        throw new BadRequestException(
          'Single gallery items cannot include before/after images',
        );
      }

      return;
    }

    if (!files.beforeImageFile || !files.afterImageFile) {
      throw new BadRequestException(
        'A comparison gallery item requires both before and after images',
      );
    }

    if (files.imageFile) {
      throw new BadRequestException(
        'Comparison gallery items cannot include a single image file',
      );
    }
  }

  private resolveDirectUploadAssets(
    assetType: GalleryAssetType,
    assets: {
      imageAsset?: CloudinaryAssetDto;
      beforeAsset?: CloudinaryAssetDto;
      afterAsset?: CloudinaryAssetDto;
    },
  ): {
    imageAsset: GalleryCloudinaryAsset | null;
    beforeAsset: GalleryCloudinaryAsset | null;
    afterAsset: GalleryCloudinaryAsset | null;
  } {
    if (assetType === GalleryAssetType.SINGLE) {
      if (!assets.imageAsset) {
        throw new BadRequestException(
          'A single gallery item requires Cloudinary image metadata',
        );
      }

      if (assets.beforeAsset || assets.afterAsset) {
        throw new BadRequestException(
          'Single gallery items cannot include before/after assets',
        );
      }

      return {
        imageAsset: this.normalizeCloudinaryAsset(assets.imageAsset),
        beforeAsset: null,
        afterAsset: null,
      };
    }

    if (!assets.beforeAsset || !assets.afterAsset) {
      throw new BadRequestException(
        'A comparison gallery item requires before and after Cloudinary metadata',
      );
    }

    if (assets.imageAsset) {
      throw new BadRequestException(
        'Comparison gallery items cannot include a single image asset',
      );
    }

    return {
      imageAsset: null,
      beforeAsset: this.normalizeCloudinaryAsset(assets.beforeAsset),
      afterAsset: this.normalizeCloudinaryAsset(assets.afterAsset),
    };
  }

  private normalizeCloudinaryAsset(
    asset: CloudinaryAssetDto,
  ): GalleryCloudinaryAsset {
    if (!asset.publicId.startsWith('quikspit/gallery/')) {
      throw new BadRequestException(
        'Gallery assets must be uploaded to the gallery folder',
      );
    }

    return {
      publicId: asset.publicId,
      secureUrl: asset.secureUrl,
      width: asset.width,
      height: asset.height,
      format: asset.format,
      bytes: asset.bytes,
      originalFilename: asset.originalFilename ?? null,
    };
  }

  private async resolveDisplayOrder(
    requestedOrder?: number,
    adminUserId?: string,
  ): Promise<number> {
    if (requestedOrder !== undefined) {
      return requestedOrder;
    }

    try {
      const result = await this.galleryRepository
        .createQueryBuilder('galleryItem')
        .select('MAX(galleryItem.displayOrder)', 'maxDisplayOrder')
        .getRawOne<{ maxDisplayOrder: string | number | null }>();

      const maxDisplayOrder =
        typeof result?.maxDisplayOrder === 'number'
          ? result.maxDisplayOrder
          : Number(result?.maxDisplayOrder ?? -1);

      return Number.isFinite(maxDisplayOrder) ? maxDisplayOrder + 1 : 0;
    } catch (error) {
      this.logger.error(
        'Failed to resolve next gallery display order',
        error instanceof Error ? error.stack : undefined,
        {
          adminUserId,
          error: error instanceof Error ? error.message : String(error),
        },
      );
      throw error;
    }
  }

  private async uploadAssets(
    assetType: GalleryAssetType,
    input: {
      imageFile?: Express.Multer.File;
      beforeImageFile?: Express.Multer.File;
      afterImageFile?: Express.Multer.File;
      uploadKey: string;
    },
  ): Promise<{
    imagePublicId: string | null;
    beforePublicId: string | null;
    afterPublicId: string | null;
  }> {
    const uploadedPublicIds: string[] = [];

    try {
      if (assetType === GalleryAssetType.SINGLE && input.imageFile) {
        const upload = await this.cloudinaryService.uploadBuffer(
          input.imageFile.buffer,
          {
            folder: 'quikspit/gallery',
            publicId: `${input.uploadKey}-single`,
            resourceType: 'image',
          },
        );
        uploadedPublicIds.push(upload.publicId);
        return {
          imagePublicId: upload.publicId,
          beforePublicId: null,
          afterPublicId: null,
        };
      }

      if (
        assetType === GalleryAssetType.COMPARISON &&
        input.beforeImageFile &&
        input.afterImageFile
      ) {
        const [beforeUpload, afterUpload] = await Promise.all([
          this.cloudinaryService.uploadBuffer(input.beforeImageFile.buffer, {
            folder: 'quikspit/gallery',
            publicId: `${input.uploadKey}-before`,
            resourceType: 'image',
          }),
          this.cloudinaryService.uploadBuffer(input.afterImageFile.buffer, {
            folder: 'quikspit/gallery',
            publicId: `${input.uploadKey}-after`,
            resourceType: 'image',
          }),
        ]);

        uploadedPublicIds.push(beforeUpload.publicId, afterUpload.publicId);
        return {
          imagePublicId: null,
          beforePublicId: beforeUpload.publicId,
          afterPublicId: afterUpload.publicId,
        };
      }
    } catch (error) {
      await this.deleteTrackedPublicIds(uploadedPublicIds);
      throw error;
    }

    throw new BadRequestException('Gallery assets were not provided correctly');
  }

  private buildUploadKey(title: string): string {
    const slug = title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48);

    return `${slug || 'gallery-item'}-${Date.now()}-${randomUUID().slice(0, 8)}`;
  }

  private async deleteTrackedPublicIds(publicIds: string[]): Promise<void> {
    for (const publicId of publicIds) {
      if (!publicId) {
        continue;
      }

      try {
        await this.cloudinaryService.deleteFile(publicId);
      } catch (error) {
        this.logger.warn('Unable to delete gallery asset from Cloudinary', {
          publicId,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  private getTrackedPublicIds(item: GalleryItemEntity): string[] {
    return [item.imagePublicId, item.beforePublicId, item.afterPublicId].filter(
      (value): value is string => Boolean(value),
    );
  }

  private async findOneOrThrow(id: string): Promise<GalleryItemEntity> {
    const item = await this.galleryRepository.findOne({ where: { id } });

    if (!item) {
      throw new NotFoundException(`Gallery item ${id} was not found`);
    }

    return item;
  }

  private normalizeCategories(
    categories: string[] | undefined,
    assetType: GalleryAssetType,
  ): string[] {
    const normalizedCategories = this.normalizeStringList(categories);
    if (normalizedCategories.length > 0) {
      return normalizedCategories;
    }

    return [
      assetType === GalleryAssetType.COMPARISON ? 'comparison' : 'showcase',
    ];
  }

  private inferLegacyCategories(item: GalleryItemEntity): string[] {
    const normalizedTags = new Set(this.normalizeStringList(item.tags));

    if (item.assetType === GalleryAssetType.COMPARISON) {
      return ['comparison'];
    }

    if (normalizedTags.has('exterior')) {
      return ['exterior'];
    }

    if (normalizedTags.has('interior')) {
      return ['interior'];
    }

    if (normalizedTags.has('showcase')) {
      return ['showcase'];
    }

    return ['showcase'];
  }

  private resolveStoredCategories(item: GalleryItemEntity): string[] {
    const normalizedCategories = this.normalizeStringList(item.categories);
    if (normalizedCategories.length > 0) {
      return normalizedCategories;
    }

    return this.inferLegacyCategories(item);
  }

  private normalizeStringList(values: string[] | undefined): string[] {
    return Array.from(
      new Set((values ?? []).map((value) => value.trim()).filter(Boolean)),
    );
  }

  private toPublicDto(item: GalleryItemEntity): GalleryItemDto {
    return {
      id: item.id,
      title: item.title,
      description: item.description ?? undefined,
      altText: item.altText ?? undefined,
      categories: this.resolveStoredCategories(item),
      tags: item.tags ?? [],
      imageUrl: item.imagePublicId ?? item.imageAsset?.secureUrl ?? undefined,
      beforeUrl:
        item.beforePublicId ?? item.beforeAsset?.secureUrl ?? undefined,
      afterUrl: item.afterPublicId ?? item.afterAsset?.secureUrl ?? undefined,
      createdAt: item.createdAt.toISOString(),
    };
  }

  private toAdminDto(item: GalleryItemEntity): GalleryAdminItemDto {
    return {
      ...this.toPublicDto(item),
      categories: this.resolveStoredCategories(item),
      tags: item.tags ?? [],
      assetType: item.assetType,
      displayOrder: item.displayOrder,
      isVisible: item.isVisible,
      imagePublicId: item.imagePublicId,
      beforePublicId: item.beforePublicId,
      afterPublicId: item.afterPublicId,
      updatedAt: item.updatedAt.toISOString(),
      createdByUserId: item.createdByUserId,
      updatedByUserId: item.updatedByUserId,
    };
  }
}
