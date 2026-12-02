export type DownloaderPlatform = 'spotify' | 'youtube' | 'tiktok' | 'instagram' | 'query';

export const DEFAULT_DISCORD_ATTACHMENT_BYTES = 10 * 1024 * 1024 - 128 * 1024;
export const NETLIFY_STREAM_ATTACHMENT_BYTES = 20 * 1024 * 1024 - 128 * 1024;

export function resolveGuildAttachmentLimitBytes(premiumTier?: number | null): number {
  if (typeof premiumTier === 'number' && premiumTier >= 2) {
    return NETLIFY_STREAM_ATTACHMENT_BYTES;
  }
  return DEFAULT_DISCORD_ATTACHMENT_BYTES;
}

export type DownloaderChannelScope = 'spotify' | 'tiktok' | 'instagram';

export interface DownloaderConfig {
  guildId: string;
  categoryId: string | null;
  channelId: string;
  panelMessageId: string;
  spotifyChannelId?: string | null;
  tiktokChannelId?: string | null;
  instagramChannelId?: string | null;
}

export interface DownloaderMessageSnapshot {
  content: string | null;
  embeds: unknown[];
  components: unknown[];
  attachments: Array<{
    id: string;
    filename: string;
    description?: string | null;
  }>;
}

export interface DownloaderLinkItem {
  url: string;
  type: string;
  quality: string;
  thumbnail?: string;
}

export interface DownloaderAuthorProfile {
  name?: string;
  username?: string;
  avatar?: string;
}

export interface DownloaderStats {
  likes?: number;
  views?: number;
  comments?: number;
  shares?: number;
  saves?: number;
}

export interface DownloadedMediaResult {
  platform: DownloaderPlatform;
  canonicalUrl: string;
  provider: string;
  title: string;
  caption: string | null;
  artist: string | null;
  authorProfile: DownloaderAuthorProfile | null;
  album: string | null;
  thumbnail: string | null;
  mediaKind: 'audio' | 'video' | 'image' | 'media';
  durationSec: number | null;
  stats: DownloaderStats | null;
  mediaCount: number;
  lyrics: string | null;
  downloads: DownloaderLinkItem[];
  attachedFile: {
    name: string;
    data: Uint8Array;
    contentType: string;
  } | null;
}
