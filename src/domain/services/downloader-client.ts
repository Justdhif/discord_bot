import type {
  DownloadedMediaResult,
  DownloaderPlatform,
  DownloaderSearchTrack,
} from '../entities/downloader.js';

export interface DownloaderClient {
  searchTracks(query: string, limit?: number): Promise<DownloaderSearchTrack[]>;
  extractAndFetch(
    platform: DownloaderPlatform,
    canonicalUrl: string,
  ): Promise<DownloadedMediaResult>;
}
