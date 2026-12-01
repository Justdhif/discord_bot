import type { DownloaderPlatform } from '../../domain/entities/downloader.js';
import { ValidationError } from '../../domain/errors/domain-error.js';
import { requireNonEmptyText } from './input-guards.js';

export interface ValidatedDownloaderInput {
  platform: DownloaderPlatform;
  canonicalUrl: string;
}

const URL_LIKE_PREFIX_REGEX = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;
const SPOTIFY_TRACK_URI_REGEX = /^spotify:track:([A-Za-z0-9]{22})$/i;
const SPOTIFY_TRACK_PATH_REGEX =
  /^\/(?:intl-[a-z]{2}(?:-[a-z]{2})?\/)?track\/([A-Za-z0-9]{22})\/?$/i;
const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
]);
const YOUTUBE_VIDEO_ID_REGEX = /^[A-Za-z0-9_-]{11}$/;
const YOUTUBE_PATH_ID_REGEX = /^\/(?:shorts|embed|live|v)\/([A-Za-z0-9_-]{11})\/?$/i;
const TIKTOK_HOSTS = new Set([
  'tiktok.com',
  'www.tiktok.com',
  'm.tiktok.com',
  'vt.tiktok.com',
  'vm.tiktok.com',
  'lite.tiktok.com',
  'tt.site',
  'www.tt.site',
]);
const TIKTOK_PATH_REGEX =
  /^\/(?:@[^/]+\/(?:video|photo)\/\d+|(?:t|v)\/[A-Za-z0-9_-]+|[A-Za-z0-9_-]{5,32})\/?$/i;
const INSTAGRAM_HOSTS = new Set([
  'instagram.com',
  'www.instagram.com',
  'm.instagram.com',
  'instagr.am',
  'www.instagr.am',
]);
const INSTAGRAM_PATH_REGEX =
  /^\/(?:[A-Za-z0-9._]+\/)?(p|reel|reels|tv)\/([A-Za-z0-9_-]+)\/?$/i;

function extractYouTubeVideoId(parsed: URL): string | null {
  const host = parsed.hostname.toLowerCase();
  if (host === 'youtu.be') {
    const id = parsed.pathname.replace(/^\/+|\/+$/g, '');
    return YOUTUBE_VIDEO_ID_REGEX.test(id) ? id : null;
  }
  if (parsed.pathname === '/watch') {
    const id = parsed.searchParams.get('v') ?? '';
    return YOUTUBE_VIDEO_ID_REGEX.test(id) ? id : null;
  }
  const pathMatch = parsed.pathname.match(YOUTUBE_PATH_ID_REGEX);
  const id = pathMatch?.[1] ?? '';
  return YOUTUBE_VIDEO_ID_REGEX.test(id) ? id : null;
}

export function parseDownloaderUrl(rawInput: string): ValidatedDownloaderInput {
  const trimmed = requireNonEmptyText(rawInput, 'Link media / judul lagu', 2048);

  if (trimmed.toLowerCase().startsWith('spotify:')) {
    const match = trimmed.match(SPOTIFY_TRACK_URI_REGEX);
    if (!match?.[1]) {
      throw new ValidationError('Hanya link lagu Spotify (`spotify:track:<id>`) yang didukung.');
    }
    return { platform: 'spotify', canonicalUrl: `https://open.spotify.com/track/${match[1]}` };
  }

  if (!URL_LIKE_PREFIX_REGEX.test(trimmed)) {
    return {
      platform: 'query',
      canonicalUrl: requireNonEmptyText(trimmed, 'Judul lagu / artis', 200),
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ValidationError('Format URL tidak valid.');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new ValidationError('URL harus menggunakan protokol `https://`.');
  }

  const host = parsed.hostname.toLowerCase();

  if (host === 'open.spotify.com') {
    const match = parsed.pathname.match(SPOTIFY_TRACK_PATH_REGEX);
    if (!match?.[1]) {
      throw new ValidationError(
        'Hanya mendukung link lagu Spotify (`open.spotify.com/track/<id>`), bukan playlist/album.',
      );
    }
    return { platform: 'spotify', canonicalUrl: `https://open.spotify.com/track/${match[1]}` };
  }

  if (YOUTUBE_HOSTS.has(host)) {
    const videoId = extractYouTubeVideoId(parsed);
    if (!videoId) {
      throw new ValidationError(
        'Hanya mendukung link video YouTube (`youtube.com/watch?v=...` atau `youtu.be/...`).',
      );
    }
    return { platform: 'youtube', canonicalUrl: `https://www.youtube.com/watch?v=${videoId}` };
  }

  if (TIKTOK_HOSTS.has(host)) {
    if (!TIKTOK_PATH_REGEX.test(parsed.pathname)) {
      throw new ValidationError('Format link TikTok tidak valid (gunakan link video/foto/shortlink TikTok).');
    }
    const normalizedHost = host === 'tt.site' || host === 'www.tt.site' ? 'vt.tiktok.com' : host;
    const normalizedPath =
      host === 'tt.site' || host === 'www.tt.site'
        ? parsed.pathname.replace(/^\/t\//i, '/')
        : parsed.pathname;
    return { platform: 'tiktok', canonicalUrl: `https://${normalizedHost}${normalizedPath}` };
  }

  if (INSTAGRAM_HOSTS.has(host)) {
    const match = parsed.pathname.match(INSTAGRAM_PATH_REGEX);
    if (!match?.[1] || !match?.[2]) {
      throw new ValidationError('Hanya mendukung link Instagram Post (`/p/`), Reel (`/reel/`), atau TV (`/tv/`).');
    }
    return {
      platform: 'instagram',
      canonicalUrl: `https://www.instagram.com/${match[1].toLowerCase()}/${match[2]}/`,
    };
  }

  throw new ValidationError(
    'Platform tidak didukung. Gunakan link **Spotify Track**, **YouTube**, **TikTok**, **Instagram**, atau ketik **judul lagu + artis**.',
  );
}
