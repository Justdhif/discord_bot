import type {
  DownloaderConfig,
  DownloaderMessageSnapshot,
} from '../entities/downloader.js';

export interface DownloaderRepository {
  getConfigByGuildId(guildId: string): Promise<DownloaderConfig | null>;
  upsertConfig(config: DownloaderConfig): Promise<void>;
  saveMessageSnapshot(messageId: string, snapshot: DownloaderMessageSnapshot): Promise<void>;
  getMessageSnapshot(messageId: string): Promise<DownloaderMessageSnapshot | null>;
}
