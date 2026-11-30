import { execFile } from 'node:child_process';
import {
  mkdtemp,
  readdir,
  readFile,
  rm,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { parseSpotifyTrackUrl } from '../../application/validation/music-query.js';
import { ValidationError } from '../../domain/errors/domain-error.js';
import type {
  MusicResolverService,
  ResolvedSongTrack,
} from '../../domain/services/music-provider.js';

const execFileAsync = promisify(execFile);
const MAX_DISCORD_AUDIO_BYTES = Math.floor(9.5 * 1024 * 1024);

interface ItunesSearchResult {
  results?: Array<{
    trackName?: string;
    artistName?: string;
    collectionName?: string;
    artworkUrl100?: string;
    trackTimeMillis?: number;
    previewUrl?: string;
  }>;
}

interface LrclibTrack {
  plainLyrics?: string | null;
}

export interface SongResolverOptions {
  enableLocalYtDlp?: boolean;
  fetchFn?: typeof fetch;
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim();
}

function extractMetaTag(html: string, property: string): string | null {
  const escaped = property.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(
    `<meta[^>]+property=["']${escaped}["'][^>]+content=["']([^"']+)["']`,
    'i',
  );
  const reversePattern = new RegExp(
    `<meta[^>]+content=["']([^"']+)["'][^>]+property=["']${escaped}["']`,
    'i',
  );
  const raw = html.match(pattern)?.[1] ?? html.match(reversePattern)?.[1] ?? null;
  return raw ? decodeHtmlEntities(raw) : null;
}

function sanitizeFileSlug(raw: string): string {
  const slug = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return slug || 'track';
}

export class SongResolver implements MusicResolverService {
  private readonly enableLocalYtDlp: boolean;
  private readonly fetchFn: typeof fetch;

  constructor(options: SongResolverOptions = {}) {
    this.enableLocalYtDlp = options.enableLocalYtDlp ?? true;
    this.fetchFn = options.fetchFn ?? fetch;
  }

  async resolveSong(params: {
    query: string;
    artist: string | null;
  }): Promise<ResolvedSongTrack> {
    const isSpotifyLink = /^https?:\/\//i.test(params.query);
    let title = params.query;
    let artist = params.artist ?? '';
    let album: string | null = null;
    let coverUrl: string | null = null;
    let spotifyUrl: string | null = null;
    let durationSec: number | null = null;
    let previewUrl: string | null = null;

    if (isSpotifyLink) {
      const spotifyMeta = await this.resolveSpotifyMetadata(params.query);
      title = spotifyMeta.title;
      artist = params.artist ?? spotifyMeta.artist;
      album = spotifyMeta.album;
      coverUrl = spotifyMeta.coverUrl;
      spotifyUrl = spotifyMeta.spotifyUrl;
    }

    const itunesTerm = [artist, title].filter(Boolean).join(' ');
    const itunes = await this.fetchItunesMetadata(itunesTerm).catch(() => null);
    if (itunes) {
      if (!isSpotifyLink) {
        title = itunes.title;
        if (!artist) artist = itunes.artist;
        album = itunes.album;
        coverUrl = itunes.coverUrl;
      } else {
        if (!artist) artist = itunes.artist;
        if (!album) album = itunes.album;
        if (!coverUrl) coverUrl = itunes.coverUrl;
      }
      durationSec = itunes.durationSec;
      previewUrl = itunes.previewUrl;
    }

    const lyrics = await this.fetchLyrics(title, artist).catch(() => null);
    const searchQuery = [artist, title, 'official audio'].filter(Boolean).join(' ');
    const baseName = sanitizeFileSlug(artist ? `${artist}-${title}` : title);

    if (this.enableLocalYtDlp) {
      try {
        const mp3 = await this.downloadMp3ViaYtDlp(searchQuery);
        return {
          title,
          artist: artist || 'Unknown Artist',
          album,
          coverUrl,
          spotifyUrl,
          durationSec: mp3.durationSec ?? durationSec,
          lyrics,
          audioBuffer: mp3.bytes,
          audioFileName: `${baseName}.mp3`,
          audioContentType: 'audio/mpeg',
          audioNote: null,
        };
      } catch (error) {
        if (error instanceof ValidationError) throw error;
        const code = (error as NodeJS.ErrnoException | null)?.code;
        if (code !== 'ENOENT') {
          throw new ValidationError(
            `Gagal mengunduh audio lagu: ${error instanceof Error ? error.message : 'proses download gagal'}.`,
          );
        }
      }
    }

    if (previewUrl) {
      const previewBytes = await this.fetchAudioBytes(previewUrl).catch(() => null);
      if (previewBytes) {
        return {
          title,
          artist: artist || 'Unknown Artist',
          album,
          coverUrl,
          spotifyUrl,
          durationSec,
          lyrics,
          audioBuffer: previewBytes,
          audioFileName: `${baseName}-preview.m4a`,
          audioContentType: 'audio/mp4',
          audioNote: 'Preview audio 30 detik (mode Serverless Netlify) · Jalankan Gateway `npm start` untuk MP3 penuh.',
        };
      }
    }

    return {
      title,
      artist: artist || 'Unknown Artist',
      album,
      coverUrl,
      spotifyUrl,
      durationSec,
      lyrics,
      audioBuffer: null,
      audioFileName: null,
      audioContentType: null,
      audioNote: 'File MP3 penuh hanya tersedia saat bot dijalankan lewat Gateway (`npm start`).',
    };
  }

  private async resolveSpotifyMetadata(rawUrl: string): Promise<{
    title: string;
    artist: string;
    album: string | null;
    coverUrl: string | null;
    spotifyUrl: string;
  }> {
    let targetUrl = rawUrl;
    if (/^https?:\/\/spotify\.link\//i.test(rawUrl)) {
      const redirectRes = await this.fetchFn(rawUrl, {
        method: 'GET',
        redirect: 'follow',
        signal: AbortSignal.timeout(8_000),
      });
      targetUrl = redirectRes.url;
      if (!parseSpotifyTrackUrl(targetUrl)) {
        throw new ValidationError(
          'Hanya mendukung link **lagu** Spotify (`open.spotify.com/track/...`), bukan playlist atau album.',
        );
      }
    }

    const trackId = parseSpotifyTrackUrl(targetUrl);
    if (!trackId) {
      throw new ValidationError('Link Spotify tidak valid.');
    }
    const cleanUrl = `https://open.spotify.com/track/${trackId}`;

    const [pageRes, oembedRes] = await Promise.all([
      this.fetchFn(cleanUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)',
          'Accept-Language': 'en-US,en;q=0.9',
        },
        signal: AbortSignal.timeout(8_000),
      }).catch(() => null),
      this.fetchFn(`https://open.spotify.com/oembed?url=${encodeURIComponent(cleanUrl)}`, {
        signal: AbortSignal.timeout(6_000),
      }).catch(() => null),
    ]);

    const html = pageRes?.ok ? await pageRes.text() : '';
    const oembed = oembedRes?.ok
      ? ((await oembedRes.json().catch(() => null)) as {
          title?: string;
          thumbnail_url?: string;
        } | null)
      : null;

    const title = extractMetaTag(html, 'og:title') ?? oembed?.title?.trim() ?? null;
    if (!title) {
      throw new ValidationError('Gagal mengambil metadata dari link Spotify tersebut.');
    }

    const description = extractMetaTag(html, 'og:description') ?? '';
    const descParts = description.split(' · ').map((part) => part.trim()).filter(Boolean);
    const artist = descParts[0] ?? '';
    const album =
      descParts.length >= 3 && !/^(song|single|album|ep)$/i.test(descParts[1] ?? '')
        ? (descParts[1] ?? null)
        : null;
    const coverUrl = extractMetaTag(html, 'og:image') ?? oembed?.thumbnail_url ?? null;

    return { title, artist, album, coverUrl, spotifyUrl: cleanUrl };
  }

  private async fetchItunesMetadata(term: string): Promise<{
    title: string;
    artist: string;
    album: string | null;
    coverUrl: string | null;
    durationSec: number | null;
    previewUrl: string | null;
  } | null> {
    if (!term.trim()) return null;
    const res = await this.fetchFn(
      `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&media=music&limit=1`,
      { signal: AbortSignal.timeout(6_000) },
    );
    if (!res.ok) return null;
    const json = (await res.json()) as ItunesSearchResult;
    const item = json.results?.[0];
    if (!item?.trackName) return null;

    return {
      title: item.trackName,
      artist: item.artistName ?? '',
      album: item.collectionName ?? null,
      coverUrl: item.artworkUrl100?.replace('100x100bb', '600x600bb') ?? null,
      durationSec: item.trackTimeMillis ? Math.round(item.trackTimeMillis / 1000) : null,
      previewUrl: item.previewUrl ?? null,
    };
  }

  private async fetchLyrics(title: string, artist: string): Promise<string | null> {
    if (artist.trim()) {
      const exactRes = await this.fetchFn(
        `https://lrclib.net/api/get?track_name=${encodeURIComponent(title)}&artist_name=${encodeURIComponent(artist)}`,
        { signal: AbortSignal.timeout(6_000) },
      ).catch(() => null);
      if (exactRes?.ok) {
        const data = (await exactRes.json().catch(() => null)) as LrclibTrack | null;
        if (data?.plainLyrics?.trim()) return data.plainLyrics.trim();
      }
    }

    const q = [artist, title].filter(Boolean).join(' ');
    const searchRes = await this.fetchFn(
      `https://lrclib.net/api/search?q=${encodeURIComponent(q)}`,
      { signal: AbortSignal.timeout(6_000) },
    ).catch(() => null);
    if (!searchRes?.ok) return null;
    const list = (await searchRes.json().catch(() => [])) as LrclibTrack[];
    const found = Array.isArray(list) ? list.find((entry) => entry.plainLyrics?.trim()) : undefined;
    return found?.plainLyrics?.trim() ?? null;
  }

  private async fetchAudioBytes(url: string): Promise<Uint8Array | null> {
    const res = await this.fetchFn(url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_DISCORD_AUDIO_BYTES) return null;
    return bytes;
  }

  private async downloadMp3ViaYtDlp(searchQuery: string): Promise<{
    bytes: Uint8Array;
    durationSec: number | null;
  }> {
    const tempDir = await mkdtemp(join(tmpdir(), 'dcbot-music-'));
    const ytDlpBin = process.env.YTDLP_PATH?.trim() || 'yt-dlp';
    const ffmpegBin = process.env.FFMPEG_PATH?.trim() || 'ffmpeg';

    try {
      const { stdout } = await execFileAsync(
        ytDlpBin,
        [
          '--no-playlist',
          '--no-warnings',
          '--js-runtimes',
          'node',
          '-x',
          '--audio-format',
          'mp3',
          '--audio-quality',
          '128K',
          '--max-filesize',
          '25m',
          '--print',
          'after_move:%(duration)s',
          '-o',
          join(tempDir, 'track.%(ext)s'),
          `ytsearch1:${searchQuery}`,
        ],
        { timeout: 60_000, maxBuffer: 2 * 1024 * 1024 },
      );

      const files = await readdir(tempDir);
      const mp3File = files.find((name) => name.toLowerCase().endsWith('.mp3'));
      if (!mp3File) {
        throw new ValidationError('Audio lagu tidak ditemukan atau gagal dikonversi ke MP3.');
      }

      const fullPath = join(tempDir, mp3File);
      let bytes = new Uint8Array(await readFile(fullPath));

      if (bytes.byteLength > MAX_DISCORD_AUDIO_BYTES) {
        const compressedPath = join(tempDir, 'track-compact.mp3');
        await execFileAsync(
          ffmpegBin,
          ['-y', '-i', fullPath, '-b:a', '64k', '-ac', '1', compressedPath],
          { timeout: 30_000 },
        );
        bytes = new Uint8Array(await readFile(compressedPath));
      }

      if (bytes.byteLength > MAX_DISCORD_AUDIO_BYTES) {
        throw new ValidationError(
          'Ukuran file audio melebihi batas upload Discord (10 MB). Coba lagu yang lebih pendek.',
        );
      }

      const parsedDuration = Number(stdout.trim().split('\n').pop()?.trim());
      return {
        bytes,
        durationSec: Number.isFinite(parsedDuration) && parsedDuration > 0
          ? Math.round(parsedDuration)
          : null,
      };
    } finally {
      await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}
