import {
  DEFAULT_DISCORD_ATTACHMENT_BYTES,
  type DownloadedMediaResult,
  type DownloaderAuthorProfile,
  type DownloaderLinkItem,
  type DownloaderPlatform,
  type DownloaderStats,
} from '../../domain/entities/downloader.js';
import { ValidationError } from '../../domain/errors/domain-error.js';
import type { DownloaderClient } from '../../domain/services/downloader-client.js';
import { type AudioCompressor, compressMp3WithFfmpeg } from './mp3-compressor.js';

const MAX_COMPRESSIBLE_SOURCE_BYTES = 25 * 1024 * 1024;

interface ApiLyricsPayload {
  plainLyrics?: string;
  lines?: Array<{ text?: string }>;
}

interface ApiSocialData {
  title?: string;
  caption?: string;
  artist?: string;
  author?: string;
  authorProfile?: DownloaderAuthorProfile;
  album?: string;
  thumbnail?: string;
  type?: 'audio' | 'video' | 'image' | 'media';
  duration?: number;
  sourceUrl?: string;
  stats?: DownloaderStats;
  previews?: {
    thumbnail?: string;
    photos?: string[];
    videos?: Array<{ url: string; quality: string; thumbnail?: string }>;
    audios?: string[];
    mediaCount?: number;
  };
  primaryDownload?: DownloaderLinkItem;
  downloads?: DownloaderLinkItem[];
  audio?: {
    url?: string;
    type?: string;
    quality?: string;
    mimeType?: string;
    duration?: number;
    streamPath?: string;
  };
  lyrics?: ApiLyricsPayload;
}

interface ApiResponseEnvelope {
  success?: boolean;
  provider?: string;
  inputType?: string;
  error?: { code?: string; message?: string };
  data?: ApiSocialData;
}

export interface ApiDownloaderClientOptions {
  baseUrl?: string | null;
  apiKey?: string | null;
  fetchFn?: typeof fetch;
  compressAudioFn?: AudioCompressor;
}

function sanitizeFileBase(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return cleaned || 'media';
}

function inferExtension(
  contentType: string,
  itemType: string,
  platform: DownloaderPlatform,
): string {
  const lowerCt = contentType.toLowerCase();
  if (lowerCt.includes('mpeg') || lowerCt.includes('mp3')) return 'mp3';
  if (lowerCt.includes('audio/mp4') || lowerCt.includes('m4a')) return 'm4a';
  if (lowerCt.includes('mp4')) return 'mp4';
  if (lowerCt.includes('ogg')) return 'ogg';
  if (lowerCt.includes('webm')) return itemType.includes('audio') ? 'webm' : 'mp4';
  if (lowerCt.includes('png')) return 'png';
  if (lowerCt.includes('jpeg') || lowerCt.includes('jpg')) return 'jpg';
  if (lowerCt.includes('webp')) return 'webp';
  if (
    itemType === 'audio' ||
    itemType === 'mp3' ||
    platform === 'spotify' ||
    platform === 'youtube' ||
    platform === 'query'
  ) {
    return 'mp3';
  }
  if (itemType === 'photo' || itemType === 'image') return 'jpg';
  return 'mp4';
}

function extractLyricsText(lyrics?: ApiLyricsPayload): string | null {
  if (!lyrics) return null;
  if (lyrics.plainLyrics?.trim()) return lyrics.plainLyrics.trim();
  if (Array.isArray(lyrics.lines) && lyrics.lines.length > 0) {
    const joined = lyrics.lines
      .map((line) => line.text?.trim() ?? '')
      .filter(Boolean)
      .join('\n')
      .trim();
    return joined || null;
  }
  return null;
}

export class ApiDownloaderClient implements DownloaderClient {
  private readonly baseUrl: string;
  private readonly apiKey: string | null;
  private readonly fetchFn: typeof fetch;
  private readonly compressAudioFn: AudioCompressor;

  constructor(options: ApiDownloaderClientOptions = {}) {
    this.baseUrl = (options.baseUrl?.trim() || 'https://api-downloader.netlify.app').replace(/\/$/, '');
    this.apiKey = options.apiKey?.trim() || null;
    this.fetchFn = options.fetchFn ?? fetch;
    this.compressAudioFn = options.compressAudioFn ?? compressMp3WithFfmpeg;
  }

  async extractAndFetch(
    platform: DownloaderPlatform,
    canonicalUrl: string,
    maxBytes = DEFAULT_DISCORD_ATTACHMENT_BYTES,
  ): Promise<DownloadedMediaResult> {
    const isPlayEndpoint = platform === 'spotify' || platform === 'youtube' || platform === 'query';
    const endpoint = isPlayEndpoint
      ? `${this.baseUrl}/api/play?q=${encodeURIComponent(canonicalUrl)}`
      : `${this.baseUrl}/api/${platform}/download?url=${encodeURIComponent(canonicalUrl)}`;

    const body = await this.fetchApiJson(endpoint);
    const raw = body.data!;
    const downloads = (raw.downloads ?? []).filter((d) => Boolean(d.url));
    if (downloads.length === 0 && raw.audio?.url) {
      downloads.push({
        url: raw.audio.url,
        type: raw.audio.type || 'audio',
        quality: raw.audio.quality || '320kbps',
      });
    }
    if (downloads.length === 0 && raw.primaryDownload?.url) {
      downloads.push(raw.primaryDownload);
    }
    if (downloads.length === 0) {
      throw new ValidationError('API downloader tidak mengembalikan tautan media yang dapat diunduh.');
    }

    const title = raw.title?.trim() || raw.caption?.trim().slice(0, 80) || `${platform} media`;
    const artist =
      raw.artist?.trim() ||
      raw.authorProfile?.name?.trim() ||
      raw.author?.trim() ||
      null;
    const fileLabel = artist ? `${artist}-${title}` : title;

    const mediaTarget =
      downloads.find((d) => !/cover|photo|image/i.test(d.type)) ??
      raw.primaryDownload ??
      downloads[0]!;

    const candidateUrls = [
      raw.audio?.url ?? mediaTarget.url,
      ...(raw.audio?.streamPath ? [`${this.baseUrl}${raw.audio.streamPath}`] : []),
    ].filter((u): u is string => Boolean(u));

    const durationSec = raw.duration ?? raw.audio?.duration ?? null;
    const attachedFile = await this.tryDownloadFromCandidates(
      candidateUrls,
      raw.audio?.type || mediaTarget.type,
      platform,
      fileLabel,
      maxBytes,
      durationSec,
    );

    if (
      !attachedFile &&
      raw.audio?.streamPath &&
      !downloads.some((d) => /^https?:\/\//i.test(d.url) && d.url.length <= 512)
    ) {
      downloads.unshift({
        url: `${this.baseUrl}${raw.audio.streamPath}`,
        type: raw.audio.type || 'audio',
        quality: raw.audio.quality || 'stream',
      });
    }

    const detectedPlatform: DownloaderPlatform =
      platform === 'query' && body.inputType === 'spotify' ? 'spotify' : platform;

    return {
      platform: detectedPlatform,
      canonicalUrl: raw.sourceUrl ?? canonicalUrl,
      provider: body.provider || 'api-downloader',
      title,
      caption: raw.caption?.trim() || null,
      artist,
      authorProfile: raw.authorProfile ?? null,
      album: raw.album?.trim() || null,
      thumbnail:
        raw.thumbnail ??
        raw.previews?.thumbnail ??
        mediaTarget.thumbnail ??
        raw.previews?.photos?.[0] ??
        null,
      mediaKind: raw.type ?? (isPlayEndpoint ? 'audio' : 'media'),
      durationSec: raw.duration ?? raw.audio?.duration ?? null,
      stats: raw.stats ?? null,
      mediaCount: raw.previews?.mediaCount ?? downloads.length,
      lyrics: extractLyricsText(raw.lyrics),
      downloads,
      attachedFile,
    };
  }

  private async fetchApiJson(endpoint: string): Promise<ApiResponseEnvelope> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (this.apiKey) {
      headers['x-api-key'] = this.apiKey;
    }

    let response: Response;
    try {
      response = await this.fetchFn(endpoint, {
        headers,
        signal: AbortSignal.timeout(22_000),
      });
    } catch {
      throw new ValidationError(
        `Tidak dapat terhubung ke API downloader (\`${this.baseUrl}\`). Pastikan API aktif/terdeploy.`,
      );
    }

    const body = (await response.json().catch(() => null)) as ApiResponseEnvelope | null;
    if (!response.ok || !body?.success || !body.data) {
      const apiMsg = body?.error?.message?.trim();
      if (response.status === 404 && !apiMsg) {
        throw new ValidationError(
          `Endpoint API downloader (\`${this.baseUrl}\`) mengembalikan 404 — pastikan project \`spotify_api\` sudah terdeploy.`,
        );
      }
      throw new ValidationError(apiMsg || `Gagal memproses permintaan downloader (HTTP ${response.status}).`);
    }

    return body;
  }

  private async tryDownloadFromCandidates(
    urls: readonly string[],
    itemType: string,
    platform: DownloaderPlatform,
    fileLabel: string,
    maxBytes: number,
    durationSec: number | null,
  ): Promise<{ name: string; data: Uint8Array; contentType: string } | null> {
    for (const mediaUrl of [...new Set(urls)]) {
      const downloaded = await this.tryDownloadMediaBytes(
        mediaUrl,
        itemType,
        platform,
        fileLabel,
        maxBytes,
        durationSec,
      );
      if (downloaded) return downloaded;
    }
    return null;
  }

  private async readStreamWithinLimit(
    body: ReadableStream<Uint8Array>,
    maxBytes: number,
  ): Promise<Buffer | null> {
    const reader = body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;

        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => undefined);
          return null;
        }
        chunks.push(value);
      }
      if (totalBytes === 0) return null;
      return Buffer.concat(chunks, totalBytes);
    } catch {
      await reader.cancel().catch(() => undefined);
      return null;
    }
  }

  private async tryDownloadMediaBytes(
    mediaUrl: string,
    itemType: string,
    platform: DownloaderPlatform,
    fileLabel: string,
    maxBytes: number,
    durationSec: number | null,
  ): Promise<{ name: string; data: Uint8Array; contentType: string } | null> {
    if (!/^https?:\/\//i.test(mediaUrl)) return null;

    const headers: Record<string, string> = {};
    if (this.apiKey && mediaUrl.startsWith(this.baseUrl)) {
      headers['x-api-key'] = this.apiKey;
    }

    const isCompressibleAudio =
      platform === 'spotify' || platform === 'youtube' || itemType.toLowerCase().includes('audio');
    const fetchCapBytes = isCompressibleAudio
      ? Math.max(maxBytes, MAX_COMPRESSIBLE_SOURCE_BYTES)
      : maxBytes;

    try {
      const res = await this.fetchFn(mediaUrl, {
        headers,
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) return null;

      const contentType = res.headers.get('content-type') || '';
      if (/text\/html|application\/json/i.test(contentType)) return null;

      const declaredLength = Number(res.headers.get('content-length') ?? '0');
      if (Number.isFinite(declaredLength) && declaredLength > fetchCapBytes) {
        await res.body?.cancel().catch(() => undefined);
        return null;
      }

      if (!res.body) return null;
      const bytes = await this.readStreamWithinLimit(res.body, fetchCapBytes);
      if (!bytes) return null;

      let finalBytes = bytes;
      if (finalBytes.byteLength > maxBytes) {
        if (!isCompressibleAudio) return null;
        const compressed = await this.compressAudioFn({
          input: finalBytes,
          maxBytes,
          durationSec,
        });
        if (!compressed || compressed.data.byteLength > maxBytes) return null;
        finalBytes = compressed.data;
      }

      const ext = inferExtension(contentType, itemType, platform);
      return {
        name: `${sanitizeFileBase(fileLabel)}.${ext}`,
        data: finalBytes,
        contentType: contentType || (ext === 'mp3' ? 'audio/mpeg' : 'video/mp4'),
      };
    } catch {
      return null;
    }
  }
}
