import { Injectable, Logger, BadRequestException } from '@nestjs/common';
import {
  v2 as cloudinary,
  UploadApiResponse,
  UploadApiErrorResponse,
} from 'cloudinary';

export interface CloudinaryUploadOptions {
  folder?: string;
  publicId?: string;
  resourceType?: 'image' | 'video' | 'raw' | 'auto';
  /** Give up after this long without network activity. The SDK default is 60 s. */
  timeoutMs?: number;
}

export interface CloudinaryUploadResult {
  publicId: string;
  url: string;
  secureUrl: string;
  format: string;
  width: number;
  height: number;
  bytes: number;
  resourceType: string;
}

@Injectable()
export class CloudinaryService {
  private readonly logger = new Logger(CloudinaryService.name);

  /**
   * Upload a file buffer to Cloudinary
   */
  async uploadBuffer(
    buffer: Buffer,
    options: CloudinaryUploadOptions = {},
  ): Promise<CloudinaryUploadResult> {
    const {
      folder = 'quikspit/uploads',
      publicId,
      resourceType = 'auto',
      timeoutMs,
    } = options;

    return new Promise((resolve, reject) => {
      const uploadOptions: Record<string, unknown> = {
        folder,
        resource_type: resourceType,
      };

      if (publicId) {
        uploadOptions.public_id = publicId;
      }

      if (timeoutMs) {
        uploadOptions.timeout = timeoutMs;
      }

      const uploadStream = cloudinary.uploader.upload_stream(
        uploadOptions,
        (
          error: UploadApiErrorResponse | undefined,
          result: UploadApiResponse | undefined,
        ) => {
          if (error) {
            this.logger.error(`Cloudinary upload failed: ${error.message}`);
            reject(new BadRequestException(`Upload failed: ${error.message}`));
            return;
          }

          if (!result) {
            reject(
              new BadRequestException('Upload failed: No result returned'),
            );
            return;
          }

          this.logger.log(`Uploaded to Cloudinary: ${result.public_id}`);
          resolve({
            publicId: result.public_id,
            url: result.url,
            secureUrl: result.secure_url,
            format: result.format,
            width: result.width,
            height: result.height,
            bytes: result.bytes,
            resourceType: result.resource_type,
          });
        },
      );

      uploadStream.end(buffer);
    });
  }

  /**
   * Delete a file from Cloudinary by public ID
   */
  async deleteFile(
    publicId: string,
    resourceType: 'image' | 'video' | 'raw' = 'image',
  ): Promise<boolean> {
    try {
      const result = await cloudinary.uploader.destroy(publicId, {
        resource_type: resourceType,
      });

      if (result.result === 'ok') {
        this.logger.log(`Deleted from Cloudinary: ${publicId}`);
        return true;
      }

      this.logger.warn(`Failed to delete from Cloudinary: ${publicId}`);
      return false;
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : 'Unknown error';
      this.logger.error(`Cloudinary delete failed: ${errorMessage}`);
      throw new BadRequestException(`Delete failed: ${errorMessage}`);
    }
  }
}
