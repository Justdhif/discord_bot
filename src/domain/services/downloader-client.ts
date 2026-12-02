import type {
  DownloadedMediaResult,
  DownloaderPlatform,
} from '../entities/downloader.js';

export interface DownloaderClient {
  extractAndFetch(
    platform: DownloaderPlatform,
    canonicalUrl: string,
    maxBytes?: number,
  ): Promise<DownloadedMediaResult>;
}
