import type {
  DownloadedMediaResult,
  DownloaderConfig,
} from '../../domain/entities/downloader.js';
import { ValidationError } from '../../domain/errors/domain-error.js';
import type { DownloaderRepository } from '../../domain/repositories/downloader.repository.js';
import type { DiscordGateway } from '../../domain/services/discord-gateway.js';
import type { DownloaderClient } from '../../domain/services/downloader-client.js';
import {
  formatFixedCategoryName,
  formatFixedChannelName,
} from '../validation/channel-naming.js';
import { parseDownloaderUrl } from '../validation/downloader-url.js';

export interface SetupDownloaderInput {
  guildId: string;
  parentId: string | null;
  channelName: string | null;
}

export class ManageDownloaderUseCase {
  constructor(
    private readonly repo: DownloaderRepository,
    private readonly gateway: DiscordGateway,
    private readonly client: DownloaderClient,
  ) {}

  async getConfig(guildId: string): Promise<DownloaderConfig | null> {
    return this.repo.getConfigByGuildId(guildId);
  }

  async saveConfig(config: DownloaderConfig): Promise<void> {
    await this.repo.upsertConfig(config);
  }

  async setupChannels(input: SetupDownloaderInput): Promise<{
    categoryId: string;
    channelId: string;
    channelName: string;
  }> {
    let categoryId = input.parentId;
    if (!categoryId) {
      const cat = await this.gateway.createChannel({
        guildId: input.guildId,
        name: formatFixedCategoryName('MEDIA DOWNLOADER'),
        kind: 'category',
        parentId: null,
        topic: null,
        overwrites: [],
      });
      categoryId = cat.channelId;
    }

    const formattedChannelName = formatFixedChannelName(
      input.channelName?.trim() || 'media downloader',
      '📥',
      'text',
    );
    const channel = await this.gateway.createChannel({
      guildId: input.guildId,
      name: formattedChannelName,
      kind: 'text',
      parentId: categoryId,
      topic: 'Gunakan `/download` atau klik tombol Download Link untuk mengunduh Spotify, TikTok & Instagram.',
      overwrites: [],
    });

    return {
      categoryId,
      channelId: channel.channelId,
      channelName: channel.name,
    };
  }

  async download(params: {
    guildId: string;
    channelId: string | null;
    url: string;
  }): Promise<DownloadedMediaResult> {
    const config = await this.repo.getConfigByGuildId(params.guildId);
    if (config && params.channelId && config.channelId !== params.channelId) {
      throw new ValidationError(
        `Gunakan fitur downloader di channel khusus <#${config.channelId}>.`,
      );
    }

    const validated = parseDownloaderUrl(params.url);
    return this.client.extractAndFetch(validated.platform, validated.canonicalUrl);
  }
}
