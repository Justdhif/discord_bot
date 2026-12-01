export type DownloaderPlatform = 'spotify' | 'youtube' | 'tiktok' | 'instagram' | 'query';

export interface DownloaderConfig {
  guildId: string;
  categoryId: string | null;
  channelId: string;
  panelMessageId: string;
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
