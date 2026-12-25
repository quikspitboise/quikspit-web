export type CloudinaryAssetPayload = {
  publicId: string
  secureUrl: string
  width: number
  height: number
  format: string
  bytes: number
  originalFilename?: string
}

export type UploadSignatureResponse = {
  cloudName: string
  apiKey: string
  signature: string
  params: Record<string, string | number | boolean>
}

type CloudinaryUploadResponse = {
  public_id?: string
  secure_url?: string
  width?: number
  height?: number
  format?: string
  bytes?: number
  original_filename?: string
  error?: { message?: string }
}

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024
export const ACCEPTED_IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
])
export const ACCEPTED_IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif']
export const IMAGE_ACCEPT = [
  ...Array.from(ACCEPTED_IMAGE_TYPES),
  ...ACCEPTED_IMAGE_EXTENSIONS.map((extension) => `.${extension}`),
].join(',')

/** Formats shrinkPhoto can make smaller. PNG and WebP may be transparent, so they are sent as they are. */
const SHRINKABLE_TYPE = /^image\/(jpeg|heic|heif)$/

export function assertUploadSize(file: File, label: string): void {
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error(`${label} must be 10 MB or smaller.`)
  }
}

export function assertImageFile(file: File | null, label: string): File {
  if (!file || file.size === 0) {
    throw new Error(`${label} is required.`)
  }

  // Photos that can shrink are checked again after shrinking.
  if (!SHRINKABLE_TYPE.test(file.type)) assertUploadSize(file, label)

  const extension = file.name.split('.').pop()?.toLowerCase() ?? ''
  const hasAcceptedType = file.type ? ACCEPTED_IMAGE_TYPES.has(file.type) : false
  const hasAcceptedExtension = ACCEPTED_IMAGE_EXTENSIONS.includes(extension)

  if (!hasAcceptedType && !hasAcceptedExtension) {
    throw new Error(`${label} must be a HEIC, JPEG, PNG, or WebP image.`)
  }

  return file
}

function createAbortError(message: string) {
  const error = new Error(message)
  error.name = 'AbortError'
  return error
}

function createTimeoutError(message: string) {
  const error = new Error(message)
  error.name = 'TimeoutError'
  return error
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0
}

function parseUploadPayload(
  payload: CloudinaryUploadResponse,
  file: File,
): CloudinaryAssetPayload {
  if (!payload.public_id || !payload.secure_url) {
    throw new Error('Cloudinary did not return required image metadata.')
  }

  let secureUrl: URL
  try {
    secureUrl = new URL(payload.secure_url)
  } catch {
    throw new Error('Cloudinary returned an invalid image URL.')
  }

  if (
    secureUrl.protocol !== 'https:' ||
    !isPositiveInteger(payload.width) ||
    !isPositiveInteger(payload.height) ||
    !payload.format ||
    !isPositiveInteger(payload.bytes)
  ) {
    throw new Error('Cloudinary returned incomplete image metadata.')
  }

  return {
    publicId: payload.public_id,
    secureUrl: secureUrl.toString(),
    width: payload.width,
    height: payload.height,
    format: payload.format,
    bytes: payload.bytes,
    originalFilename: payload.original_filename ?? file.name,
  }
}

/** Longest side kept. The widest rendition the gallery lightbox asks for is 3840 pixels. */
const MAX_PHOTO_EDGE = 3840
/** Photos this small already upload quickly, so they keep every original byte. */
const SMALL_PHOTO_BYTES = 1024 * 1024

/**
 * Shrink a large camera photo before upload. Returns the original file when it
 * may be transparent (PNG, WebP), cannot be decoded here (HEIC outside Safari),
 * would not get smaller, or the device runs out of memory.
 */
export async function shrinkPhoto(file: File): Promise<File> {
  if (file.size <= SMALL_PHOTO_BYTES || !SHRINKABLE_TYPE.test(file.type)) return file

  let bitmap: ImageBitmap | undefined
  const canvas = document.createElement('canvas')
  try {
    // Turns the pixels upright, as the new file has no EXIF rotation. Browsers
    // that cannot do this reject the option, which keeps the original.
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
    const scale = Math.min(1, MAX_PHOTO_EDGE / Math.max(bitmap.width, bitmap.height))
    canvas.width = Math.round(bitmap.width * scale)
    canvas.height = Math.round(bitmap.height * scale)
    // Phones shoot in Display P3; the default sRGB canvas would dull strong reds.
    const context = canvas.getContext('2d', { colorSpace: 'display-p3' })
    if (!context) return file
    context.imageSmoothingQuality = 'high'
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    // A canvas that ran out of memory can stay blank without an error.
    if (context.getImageData(canvas.width >> 1, canvas.height >> 1, 1, 1).data[3] !== 255) return file
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85))
    if (!blob || blob.size >= file.size) return file
    return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' })
  } catch {
    return file
  } finally {
    // Free the memory now: a second photo usually follows.
    bitmap?.close()
    canvas.width = canvas.height = 0
  }
}

/**
 * How long an upload may go without progress before it counts as hung. It is
 * not a limit on the whole upload, so slow links can finish. The browser
 * reports bytes once the system has queued them, in steps of up to a few
 * megabytes, so a healthy slow link can be silent for most of a minute.
 */
const STALL_TIMEOUT_MS = 90_000

export function uploadFileToCloudinary(
  file: File,
  signaturePayload: UploadSignatureResponse,
  onProgress: (progress: number) => void,
  options: { signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<CloudinaryAssetPayload> {
  return new Promise((resolve, reject) => {
    const formData = new FormData()
    formData.set('file', file)
    formData.set('api_key', signaturePayload.apiKey)
    formData.set('signature', signaturePayload.signature)

    Object.entries(signaturePayload.params).forEach(([key, value]) => {
      formData.set(key, String(value))
    })

    const request = new XMLHttpRequest()
    const timeoutMs = options.timeoutMs ?? STALL_TIMEOUT_MS
    let settled = false
    let timedOut = false
    let timeoutId: number | undefined

    const cleanup = () => {
      if (timeoutId !== undefined) window.clearTimeout(timeoutId)
      options.signal?.removeEventListener('abort', handleAbort)
      request.upload.onprogress = null
      request.onload = null
      request.onerror = null
      request.ontimeout = null
      request.onabort = null
    }

    const finish = (error?: Error, payload?: CloudinaryAssetPayload) => {
      if (settled) return
      settled = true
      cleanup()
      if (error) reject(error)
      else if (payload) resolve(payload)
      else reject(new Error('Cloudinary upload failed.'))
    }

    const handleAbort = () => {
      request.abort()
      finish(createAbortError('Upload cancelled.'))
    }

    const armTimeout = () => {
      if (timeoutId !== undefined) window.clearTimeout(timeoutId)
      timeoutId = window.setTimeout(() => {
        timedOut = true
        request.abort()
        finish(createTimeoutError('Cloudinary upload timed out.'))
      }, timeoutMs)
    }

    request.open(
      'POST',
      `https://api.cloudinary.com/v1_1/${signaturePayload.cloudName}/image/upload`,
    )

    request.upload.onprogress = (event) => {
      armTimeout()
      if (event.lengthComputable) {
        onProgress(Math.round((event.loaded / event.total) * 100))
      }
    }

    request.onload = () => {
      let payload: CloudinaryUploadResponse

      try {
        payload = JSON.parse(request.responseText || '{}') as CloudinaryUploadResponse
      } catch {
        finish(new Error('Cloudinary returned an unreadable response.'))
        return
      }

      if (request.status < 200 || request.status >= 300) {
        finish(new Error(payload.error?.message || 'Cloudinary upload failed.'))
        return
      }

      try {
        finish(undefined, parseUploadPayload(payload, file))
      } catch (error) {
        finish(error instanceof Error ? error : new Error('Cloudinary returned invalid image metadata.'))
      }
    }

    request.onerror = () => finish(new Error('Cloudinary upload failed.'))
    request.ontimeout = () => finish(createTimeoutError('Cloudinary upload timed out.'))
    request.onabort = () => {
      if (!settled) finish(timedOut ? createTimeoutError('Cloudinary upload timed out.') : createAbortError('Upload cancelled.'))
    }

    if (options.signal?.aborted) {
      handleAbort()
      return
    }

    options.signal?.addEventListener('abort', handleAbort, { once: true })
    armTimeout()

    request.send(formData)
  })
}
