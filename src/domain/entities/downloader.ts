export type DownloaderPlatform = 'spotify' | 'tiktok' | 'instagram';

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

export interface DownloadedMediaResult {
  platform: DownloaderPlatform;
  canonicalUrl: string;
  provider: string;
  title: string;
  artist: string | null;
  album: string | null;
  thumbnail: string | null;
  mediaKind: 'audio' | 'video' | 'image' | 'media';
  downloads: DownloaderLinkItem[];
  attachedFile: {
    name: string;
    data: Uint8Array;
    contentType: string;
  } | null;
}
