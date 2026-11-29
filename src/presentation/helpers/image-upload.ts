import {
  MAX_BANNER_BYTES,
  validateOptionalBannerUrl,
} from '../../application/validation/input-guards.js';
import { ValidationError } from '../../domain/errors/domain-error.js';

export interface RemoteImageAttachment {
  url: string;
  contentType?: string | null;
  size: number;
}

const BASE_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const GIF_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

export interface ImageDownloadOptions {
  label: string;
  allowGif: boolean;
}

function assertAllowedMime(contentType: string, options: ImageDownloadOptions): void {
  const mime = contentType.split(';')[0]?.trim().toLowerCase() ?? '';
  const allowed = options.allowGif ? GIF_IMAGE_TYPES : BASE_IMAGE_TYPES;
  if (!allowed.has(mime)) {
    const formatHint = options.allowGif ? 'PNG, JPG/JPEG, WEBP, atau GIF' : 'PNG, JPG/JPEG, atau WEBP';
    throw new ValidationError(`Format ${options.label} harus ${formatHint}.`);
  }
}

async function fetchBoundedImage(
  url: string,
  options: ImageDownloadOptions,
  rejectRedirects: boolean,
): Promise<Uint8Array> {
  let response: Response;
  try {
    response = await fetch(url, {
      signal: AbortSignal.timeout(10_000),
      redirect: rejectRedirects ? 'error' : 'follow',
    });
  } catch {
    throw new ValidationError(`Gagal mengunduh file ${options.label}. Pastikan URL langsung ke file gambar.`);
  }

  if (!response.ok) {
    throw new ValidationError(`Gagal mengunduh file ${options.label} (HTTP ${response.status}).`);
  }

  const headerMime = response.headers.get('content-type') ?? '';
  if (headerMime) {
    assertAllowedMime(headerMime, options);
  }

  const contentLength = Number(response.headers.get('content-length') ?? '0');
  if (Number.isFinite(contentLength) && contentLength > MAX_BANNER_BYTES) {
    throw new ValidationError(`Ukuran file ${options.label} maksimal 4 MB.`);
  }

  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_BANNER_BYTES) {
    throw new ValidationError(`Ukuran file ${options.label} harus antara 1 byte hingga 4 MB.`);
  }
  return bytes;
}

export async function downloadImageAttachment(
  attachment: RemoteImageAttachment | null,
  options: ImageDownloadOptions,
): Promise<Uint8Array | null> {
  if (!attachment) return null;
  if (attachment.contentType) {
    assertAllowedMime(attachment.contentType, options);
  }
  if (attachment.size > MAX_BANNER_BYTES) {
    throw new ValidationError(`Ukuran file ${options.label} maksimal 4 MB.`);
  }
  return fetchBoundedImage(attachment.url, options, false);
}

export async function downloadImageInput(
  attachment: RemoteImageAttachment | null,
  rawUrl: string | null,
  options: ImageDownloadOptions,
): Promise<Uint8Array | null> {
  if (attachment && rawUrl) {
    throw new ValidationError(`Pilih salah satu antara upload file atau opsi \`url\` untuk ${options.label}.`);
  }
  if (attachment) {
    return downloadImageAttachment(attachment, options);
  }

  const safeUrl = validateOptionalBannerUrl(rawUrl, options.label);
  if (!safeUrl) return null;
  return fetchBoundedImage(safeUrl, options, true);
}
