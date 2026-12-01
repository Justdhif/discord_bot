import type { DownloaderConfig } from '../entities/downloader.js';

export interface DownloaderRepository {
  getConfigByGuildId(guildId: string): Promise<DownloaderConfig | null>;
  upsertConfig(config: DownloaderConfig): Promise<void>;
}
