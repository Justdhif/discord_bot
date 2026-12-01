import type {
  DownloadedMediaResult,
  DownloaderChannelScope,
  DownloaderConfig,
  DownloaderPlatform,
  DownloaderSearchTrack,
} from '../../domain/entities/downloader.js';

export type DownloaderResolveResult =
  | { kind: 'media'; media: DownloadedMediaResult }
  | { kind: 'search'; query: string; tracks: DownloaderSearchTrack[] };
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
}

export interface SetupDownloaderChannelsResult {
  categoryId: string;
  channelId: string;
  channelName: string;
  spotifyChannelId: string;
  tiktokChannelId: string;
  instagramChannelId: string;
}

interface ScopeRule {
  commandLabel: string;
  allowedPlatforms: readonly DownloaderPlatform[];
  mismatchError: string;
}

const SCOPE_RULES: Record<DownloaderChannelScope, ScopeRule> = {
  spotify: {
    commandLabel: '`/play`',
    allowedPlatforms: ['spotify', 'youtube', 'query'],
    mismatchError: 'Channel Spotify hanya mendukung link **Spotify**, **YouTube**, atau **judul lagu + artis**.',
  },
  tiktok: {
    commandLabel: '`/tiktok`',
    allowedPlatforms: ['tiktok'],
    mismatchError: 'Channel TikTok hanya mendukung link **TikTok** yang valid.',
  },
  instagram: {
    commandLabel: '`/instagram`',
    allowedPlatforms: ['instagram'],
    mismatchError: 'Channel Instagram hanya mendukung link **Instagram** (`/p/`, `/reel/`, `/tv/`).',
  },
};

function resolveConfiguredChannelForScope(
  config: DownloaderConfig,
  scope: DownloaderChannelScope,
): string | null {
  if (scope === 'spotify') return config.spotifyChannelId ?? config.channelId ?? null;
  if (scope === 'tiktok') return config.tiktokChannelId ?? null;
  return config.instagramChannelId ?? null;
}

function resolveScopeFromChannel(
  config: DownloaderConfig,
  channelId: string,
): DownloaderChannelScope | null {
  if (config.spotifyChannelId === channelId) return 'spotify';
  if (config.tiktokChannelId === channelId) return 'tiktok';
  if (config.instagramChannelId === channelId) return 'instagram';
  return null;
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

  async setupChannels(input: SetupDownloaderInput): Promise<SetupDownloaderChannelsResult> {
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

    const [spotify, tiktok, instagram] = await Promise.all([
      this.gateway.createChannel({
        guildId: input.guildId,
        name: formatFixedChannelName('spotify', '🎵', 'text'),
        kind: 'text',
        parentId: categoryId,
        topic: 'Gunakan `/play` atau tombol di bawah untuk unduh audio + lirik (Spotify, YouTube, atau judul lagu).',
        overwrites: [],
      }),
      this.gateway.createChannel({
        guildId: input.guildId,
        name: formatFixedChannelName('tiktok', '🎬', 'text'),
        kind: 'text',
        parentId: categoryId,
        topic: 'Gunakan `/tiktok` atau tombol di bawah untuk unduh video/foto TikTok beserta statistiknya.',
        overwrites: [],
      }),
      this.gateway.createChannel({
        guildId: input.guildId,
        name: formatFixedChannelName('instagram', '📸', 'text'),
        kind: 'text',
        parentId: categoryId,
        topic: 'Gunakan `/instagram` atau tombol di bawah untuk unduh Post/Reel/TV Instagram.',
        overwrites: [],
      }),
    ]);

    return {
      categoryId,
      channelId: spotify.channelId,
      channelName: spotify.name,
      spotifyChannelId: spotify.channelId,
      tiktokChannelId: tiktok.channelId,
      instagramChannelId: instagram.channelId,
    };
  }

  private async validateInput(params: {
    guildId: string;
    channelId: string | null;
    url: string;
    scope?: DownloaderChannelScope;
  }): Promise<{ platform: DownloaderPlatform; canonicalUrl: string }> {
    const config = await this.repo.getConfigByGuildId(params.guildId);
    let activeScope: DownloaderChannelScope | null = params.scope ?? null;

    if (config && params.channelId) {
      const hasMultiChannels = Boolean(
        config.spotifyChannelId || config.tiktokChannelId || config.instagramChannelId,
      );

      if (activeScope) {
        const expectedChannelId = resolveConfiguredChannelForScope(config, activeScope);
        if (expectedChannelId && expectedChannelId !== params.channelId) {
          throw new ValidationError(
            `Gunakan ${SCOPE_RULES[activeScope].commandLabel} khusus di channel <#${expectedChannelId}>.`,
          );
        }
      } else if (hasMultiChannels) {
        activeScope = resolveScopeFromChannel(config, params.channelId);
        if (!activeScope) {
          const mentions = [config.spotifyChannelId, config.tiktokChannelId, config.instagramChannelId]
            .filter((id): id is string => Boolean(id))
            .map((id) => `<#${id}>`)
            .join(', ');
          throw new ValidationError(`Gunakan fitur downloader di channel khusus: ${mentions}.`);
        }
      } else if (config.channelId !== params.channelId) {
        throw new ValidationError(
          `Gunakan fitur downloader di channel khusus <#${config.channelId}>.`,
        );
      }
    }

    const validated = parseDownloaderUrl(params.url);
    if (activeScope) {
      const rule = SCOPE_RULES[activeScope];
      if (!rule.allowedPlatforms.includes(validated.platform)) {
        throw new ValidationError(rule.mismatchError);
      }
    }

    return validated;
  }

  async resolveOrSearch(params: {
    guildId: string;
    channelId: string | null;
    url: string;
    scope?: DownloaderChannelScope;
  }): Promise<DownloaderResolveResult> {
    const validated = await this.validateInput(params);
    if (validated.platform === 'query') {
      const tracks = await this.client.searchTracks(validated.canonicalUrl, 5);
      if (tracks.length === 0) {
        throw new ValidationError(
          `Lagu \`${validated.canonicalUrl}\` tidak ditemukan. Periksa ejaan judul/artis atau gunakan link Spotify Track langsung.`,
        );
      }
      return { kind: 'search', query: validated.canonicalUrl, tracks };
    }

    const media = await this.client.extractAndFetch(validated.platform, validated.canonicalUrl);
    return { kind: 'media', media };
  }

  async download(params: {
    guildId: string;
    channelId: string | null;
    url: string;
    scope?: DownloaderChannelScope;
  }): Promise<DownloadedMediaResult> {
    const validated = await this.validateInput(params);
    return this.client.extractAndFetch(validated.platform, validated.canonicalUrl);
  }
}
