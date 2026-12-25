import type { GalleryAdminItem } from '@/lib/gallery';
import { assertUploadSize, shrinkPhoto, uploadFileToCloudinary, type CloudinaryAssetPayload, type UploadSignatureResponse } from '@/lib/cloudinary-upload';
import { describeApiError } from '@/lib/content/validation';

const MUTATION_TIMEOUT_MS = 20_000;

export function sortItems(items: GalleryAdminItem[]): GalleryAdminItem[] {
  return [...items].sort((left, right) => left.displayOrder - right.displayOrder);
}

/** JSON request to the admin gallery proxy, cancellable and time-limited. */
export async function galleryRequest<T>(path: string, init: RequestInit, signal?: AbortSignal): Promise<T> {
  const controller = new AbortController();
  let timedOut = false;
  const timeoutId = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, MUTATION_TIMEOUT_MS);
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });

  try {
    const response = await fetch(`/api/admin/gallery${path}`, {
      ...init,
      cache: 'no-store',
      signal: controller.signal,
      headers: init.body ? { 'Content-Type': 'application/json' } : undefined,
    });
    const body = await response.json().catch(() => null);
    if (!response.ok) throw new Error(describeApiError(body, 'The gallery could not be updated.'));
    return body as T;
  } catch (error) {
    if (timedOut) throw new Error('The request timed out.');
    if (signal?.aborted) throw new Error('Cancelled.');
    throw error;
  } finally {
    window.clearTimeout(timeoutId);
    signal?.removeEventListener('abort', abort);
  }
}

/** Photos already on Cloudinary, so a retry sends only the missing ones. */
const uploaded = new WeakMap<File, CloudinaryAssetPayload>();

/**
 * Upload one or two photos to Cloudinary with a single signature, reporting
 * combined progress from 0 to 100.
 */
export async function uploadPhotos(
  files: File[],
  onProgress: (progress: number) => void,
  signal: AbortSignal,
): Promise<CloudinaryAssetPayload[]> {
  const signature = await galleryRequest<UploadSignatureResponse>('/upload-signature', { method: 'POST' }, signal);
  // Cancelling need not wait for a photo that is still being shrunk.
  const cancelled = new Promise<never>((_, reject) => {
    signal.addEventListener('abort', () => reject(new Error('Upload cancelled.')), { once: true });
  });
  cancelled.catch(() => {});
  const assets: CloudinaryAssetPayload[] = [];
  for (const [index, file] of files.entries()) {
    const report = (progress: number) => onProgress(Math.round((index * 100 + progress) / files.length));
    let asset = uploaded.get(file);
    if (asset) {
      report(100);
    } else {
      const photo = await Promise.race([shrinkPhoto(file), cancelled]);
      assertUploadSize(photo, `“${file.name}”`);
      asset = await uploadFileToCloudinary(photo, signature, report, { signal });
      uploaded.set(file, asset);
    }
    assets.push(asset);
  }
  return assets;
}

/**
 * Upload the photos and add them to the gallery as one item.
 *
 * Deleting an item deletes its photos from Cloudinary, so two items must never
 * share one. The server can save the item even when its answer is lost, so
 * photos that were sent to it are not reused by a later attempt. `items` is
 * the refreshed list, or null when only that last step failed.
 */
export async function createItem(
  files: File[],
  toBody: (assets: CloudinaryAssetPayload[]) => object,
  onProgress: (progress: number) => void,
  signal: AbortSignal,
): Promise<{ item: GalleryAdminItem; items: GalleryAdminItem[] | null }> {
  const assets = await uploadPhotos(files, onProgress, signal);
  for (const file of files) uploaded.delete(file);
  let created: GalleryAdminItem | undefined;
  let failure: unknown;
  try {
    const body = JSON.stringify(toBody(assets));
    created = (await galleryRequest<{ item: GalleryAdminItem }>('', { method: 'POST', body }, signal)).item;
  } catch (error) {
    if (signal.aborted) throw error;
    failure = error;
  }
  // Refresh the list, which also shows whether an item was saved without an answer.
  const items = await galleryRequest<{ items: GalleryAdminItem[] }>('', { method: 'GET' }, signal).then((body) => body.items, () => null);
  const item = created ?? items?.find((entry) => [entry.imagePublicId, entry.beforePublicId].includes(assets[0].publicId));
  if (!item) throw failure;
  return { item, items };
}
