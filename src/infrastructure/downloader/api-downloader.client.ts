import type {
  DownloadedMediaResult,
  DownloaderLinkItem,
  DownloaderPlatform,
} from '../../domain/entities/downloader.js';
import { ValidationError } from '../../domain/errors/domain-error.js';
import type { DownloaderClient } from '../../domain/services/downloader-client.js';

const MAX_DISCORD_MEDIA_BYTES = Math.floor(9.5 * 1024 * 1024);

interface ApiDownloadResponse {
  success?: boolean;
  provider?: string;
  error?: { code?: string; message?: string };
  data?: {
    title?: string;
    artist?: string;
    author?: string;
    album?: string;
    thumbnail?: string;
    type?: 'audio' | 'video' | 'image' | 'media';
    primaryDownload?: DownloaderLinkItem;
    downloads?: DownloaderLinkItem[];
  };
}

export interface ApiDownloaderClientOptions {
  baseUrl?: string | null;
  apiKey?: string | null;
  fetchFn?: typeof fetch;
}

function sanitizeFileBase(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return cleaned || 'media';
}

function inferExtension(contentType: string, itemType: string, fallbackPlatform: DownloaderPlatform): string {
  const lowerCt = contentType.toLowerCase();
  if (lowerCt.includes('mpeg') || lowerCt.includes('mp3')) return 'mp3';
  if (lowerCt.includes('mp4') && !lowerCt.includes('audio')) return 'mp4';
  if (lowerCt.includes('audio/mp4') || lowerCt.includes('m4a')) return 'm4a';
  if (lowerCt.includes('ogg')) return 'ogg';
  if (lowerCt.includes('webm')) return itemType.includes('audio') ? 'webm' : 'mp4';
  if (lowerCt.includes('png')) return 'png';
  if (lowerCt.includes('jpeg') || lowerCt.includes('jpg')) return 'jpg';
  if (lowerCt.includes('webp')) return 'webp';
  if (itemType === 'audio' || itemType === 'mp3' || fallbackPlatform === 'spotify') return 'mp3';
  if (itemType === 'photo' || itemType === 'image') return 'jpg';
  return 'mp4';
}

export class ApiDownloaderClient implements DownloaderClient {
  private readonly baseUrl: string;
  private readonly apiKey: string | null;
  private readonly fetchFn: typeof fetch;

  constructor(options: ApiDownloaderClientOptions = {}) {
    this.baseUrl = (options.baseUrl?.trim() || 'https://api-downloader.netlify.app').replace(/\/$/, '');
    this.apiKey = options.apiKey?.trim() || null;
    this.fetchFn = options.fetchFn ?? fetch;
  }

  async extractAndFetch(
    platform: DownloaderPlatform,
    canonicalUrl: string,
  ): Promise<DownloadedMediaResult> {
    const endpoint = `${this.baseUrl}/api/${platform}/download?url=${encodeURIComponent(canonicalUrl)}`;
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (this.apiKey) {
      headers['x-api-key'] = this.apiKey;
    }

    let response: Response;
    try {
      response = await this.fetchFn(endpoint, {
        headers,
        signal: AbortSignal.timeout(25_000),
      });
    } catch {
      throw new ValidationError(
        `Tidak dapat terhubung ke API downloader (\`${this.baseUrl}\`). Pastikan API aktif/terdeploy.`,
      );
    }

    const body = (await response.json().catch(() => null)) as ApiDownloadResponse | null;
    if (!response.ok || !body?.success || !body.data) {
      const apiMsg = body?.error?.message?.trim();
      if (response.status === 404 && !apiMsg) {
        throw new ValidationError(
          `Endpoint API downloader (\`${this.baseUrl}\`) mengembalikan 404 — pastikan project \`spotify_api\` sudah terdeploy.`,
        );
      }
      throw new ValidationError(apiMsg || `Gagal memproses link dari API downloader (HTTP ${response.status}).`);
    }

    const raw = body.data;
    const downloads = (raw.downloads ?? []).filter((d) => Boolean(d.url));
    if (downloads.length === 0 && raw.primaryDownload?.url) {
      downloads.push(raw.primaryDownload);
    }
    if (downloads.length === 0) {
      throw new ValidationError('API downloader tidak mengembalikan tautan media yang dapat diunduh.');
    }

    const mediaTarget =
      downloads.find((d) => !/cover|photo|image/i.test(d.type)) ??
      raw.primaryDownload ??
      downloads[0]!;

    const title = raw.title?.trim() || `${platform} media`;
    const artist = raw.artist?.trim() || raw.author?.trim() || null;
    const attachedFile = await this.tryDownloadMediaBytes(
      mediaTarget.url,
      mediaTarget.type,
      platform,
      artist ? `${artist}-${title}` : title,
    );

    return {
      platform,
      canonicalUrl,
      provider: body.provider || 'api-downloader',
      title,
      artist,
      album: raw.album?.trim() || null,
      thumbnail: raw.thumbnail ?? mediaTarget.thumbnail ?? null,
      mediaKind: raw.type ?? 'media',
      downloads,
      attachedFile,
    };
  }

  private async tryDownloadMediaBytes(
    mediaUrl: string,
    itemType: string,
    platform: DownloaderPlatform,
    fileLabel: string,
  ): Promise<{ name: string; data: Uint8Array; contentType: string } | null> {
    if (!/^https?:\/\//i.test(mediaUrl)) return null;

    try {
      const res = await this.fetchFn(mediaUrl, { signal: AbortSignal.timeout(20_000) });
      if (!res.ok) return null;

      const contentType = res.headers.get('content-type') || '';
      if (/text\/html|application\/json/i.test(contentType)) return null;

      const declaredLength = Number(res.headers.get('content-length') ?? '0');
      if (Number.isFinite(declaredLength) && declaredLength > MAX_DISCORD_MEDIA_BYTES) {
        return null;
      }

      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.byteLength === 0 || bytes.byteLength > MAX_DISCORD_MEDIA_BYTES) {
        return null;
      }

      const ext = inferExtension(contentType, itemType, platform);
      return {
        name: `${sanitizeFileBase(fileLabel)}.${ext}`,
        data: bytes,
        contentType: contentType || (ext === 'mp3' ? 'audio/mpeg' : 'video/mp4'),
      };
    } catch {
      return null;
    }
  }
}
