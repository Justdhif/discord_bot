import type { GuildConfig } from '../../domain/entities/guild-config.js';
import { ValidationError } from '../../domain/errors/domain-error.js';
import type { GuildConfigRepository } from '../../domain/repositories/guild-config.repository.js';
import type {
  CreatedCustomStatsResult,
  CreatedStatsChannels,
  DiscordGateway,
  GuildCountsSnapshot,
  ServerStatMetric,
} from '../../domain/services/discord-gateway.js';
import { formatLowerMiddleDotWords } from '../validation/channel-naming.js';
import {
  buildStatChannelDisplayName,
  parseStatsCounterChannelName,
} from '../validation/server-stats-metrics.js';
import {
  MAX_BANNER_BYTES,
  validateOptionalBannerUrl,
} from '../validation/input-guards.js';

export interface BannerUpdateInput {
  guildId: string;
  channelId: string | null;
  bannerUrl?: string | null;
  bannerData?: Uint8Array | null;
  clearBanner?: boolean;
}

export class ConfigureGuildUseCase {
  constructor(
    private readonly configRepo: GuildConfigRepository,
    private readonly gateway: DiscordGateway,
  ) {}

  async getConfig(guildId: string): Promise<GuildConfig> {
    return this.configRepo.getByGuildId(guildId);
  }

  async setWelcomeConfig(input: BannerUpdateInput): Promise<GuildConfig> {
    const config = await this.configRepo.getByGuildId(input.guildId);
    const nextBanner = this.resolveBannerPatch(
      config.welcomeBannerUrl,
      config.welcomeBannerData,
      input,
    );

    const updated: GuildConfig = {
      ...config,
      welcomeChannelId: input.channelId,
      welcomeBannerUrl: nextBanner.url,
      welcomeBannerData: nextBanner.data,
    };
    await this.configRepo.upsert(updated);
    return updated;
  }

  async setLeftConfig(input: BannerUpdateInput): Promise<GuildConfig> {
    const config = await this.configRepo.getByGuildId(input.guildId);
    const nextBanner = this.resolveBannerPatch(
      config.leftBannerUrl,
      config.leftBannerData,
      input,
    );

    const updated: GuildConfig = {
      ...config,
      leftChannelId: input.channelId,
      leftBannerUrl: nextBanner.url,
      leftBannerData: nextBanner.data,
    };
    await this.configRepo.upsert(updated);
    return updated;
  }

  async setLevelUpChannel(guildId: string, channelId: string | null): Promise<GuildConfig> {
    const config = await this.configRepo.getByGuildId(guildId);
    const updated: GuildConfig = { ...config, levelUpChannelId: channelId };
    await this.configRepo.upsert(updated);
    return updated;
  }

  async setEmbedBannerUrl(guildId: string, bannerUrl: string | null): Promise<GuildConfig> {
    const validatedUrl =
      bannerUrl === null ? null : validateOptionalBannerUrl(bannerUrl, 'banner embed');
    const config = await this.configRepo.getByGuildId(guildId);
    const updated: GuildConfig = { ...config, embedBannerUrl: validatedUrl };
    await this.configRepo.upsert(updated);
    return updated;
  }

  async updateEmbedBanner(input: {
    guildId: string;
    url?: string | null;
    attachment?: { url: string; contentType?: string | null } | null;
    reset?: boolean | null;
  }): Promise<GuildConfig> {
    if (input.reset) return this.setEmbedBannerUrl(input.guildId, null);
    if (input.attachment) {
      if (input.attachment.contentType && !input.attachment.contentType.startsWith('image/')) {
        throw new ValidationError('File banner harus berupa gambar atau GIF (`image/*`).');
      }
      return this.setEmbedBannerUrl(input.guildId, input.attachment.url);
    }
    if (input.url && input.url.trim().length > 0) {
      return this.setEmbedBannerUrl(input.guildId, input.url);
    }
    throw new ValidationError(
      'Isi opsi `url`, lampirkan `file` GIF/gambar, atau aktifkan `reset: True`.',
    );
  }

  async setVerifyConfig(
    guildId: string,
    channelId: string,
    roleId: string,
  ): Promise<{ config: GuildConfig; roleName: string }> {
    const role = await this.gateway.ensureManageableRole(guildId, roleId);
    const config = await this.configRepo.getByGuildId(guildId);
    const updated: GuildConfig = {
      ...config,
      verifyChannelId: channelId,
      verifyRoleId: role.roleId,
    };
    await this.configRepo.upsert(updated);
    return { config: updated, roleName: role.name };
  }

  async setupServerStats(
    guildId: string,
  ): Promise<{ config: GuildConfig; channels: CreatedStatsChannels; counts: GuildCountsSnapshot }> {
    const counts = await this.gateway.getGuildCounts(guildId);
    const channels = await this.gateway.createStatsChannels(guildId, counts);
    const config = await this.configRepo.getByGuildId(guildId);
    const updated: GuildConfig = {
      ...config,
      statsCategoryId: channels.categoryId,
      statsTotalChannelId: channels.totalChannelId,
      statsHumansChannelId: channels.humansChannelId,
      statsBotsChannelId: channels.botsChannelId,
    };
    await this.configRepo.upsert(updated);
    return { config: updated, channels, counts };
  }

  async setupCustomServerStats(
    guildId: string,
    metrics: ServerStatMetric[],
    targetRoleId: string | null,
  ): Promise<CreatedCustomStatsResult> {
    if (metrics.length === 0) {
      throw new ValidationError('Pilih minimal 1 metrik stats sebelum membuat channel.');
    }
    if (metrics.includes('role_members') && !targetRoleId) {
      throw new ValidationError(
        'Pilih role khusus pada menu Role Select untuk memakai metrik **Role Holders**.',
      );
    }

    const counts = await this.gateway.getGuildCounts(guildId, targetRoleId);
    const result = await this.gateway.createCustomStatsChannels(
      { guildId, metrics, targetRoleId },
      counts,
    );

    const byMetric = new Map(result.channels.map((ch) => [ch.metric, ch.channelId]));
    const config = await this.configRepo.getByGuildId(guildId);
    await this.configRepo.upsert({
      ...config,
      statsCategoryId: result.categoryId,
      statsTotalChannelId: byMetric.get('total_members') ?? config.statsTotalChannelId,
      statsHumansChannelId: byMetric.get('humans') ?? config.statsHumansChannelId,
      statsBotsChannelId: byMetric.get('bots') ?? config.statsBotsChannelId,
    });

    return result;
  }

  async getServerStatsSnapshot(
    guildId: string,
    targetRoleId: string | null = null,
  ): Promise<GuildCountsSnapshot> {
    return this.gateway.getGuildCounts(guildId, targetRoleId);
  }

  async updateServerStats(
    guildId: string,
  ): Promise<{ checkedChannels: number; updatedChannels: number }> {
    const config = await this.configRepo.getByGuildId(guildId);
    if (!config.statsCategoryId) {
      throw new ValidationError('Belum ada counter stats. Jalankan `/setup-stats` terlebih dahulu.');
    }

    const structure = await this.gateway.getGuildStructureContext(config.guildId);
    const counters = (structure.channels ?? [])
      .filter((channel) => channel.parentId === config.statsCategoryId)
      .map((channel) => ({
        channel,
        parsed: parseStatsCounterChannelName(channel.name),
      }))
      .filter(
        (item): item is typeof item & { parsed: NonNullable<typeof item.parsed> } =>
          item.parsed !== null,
      );
    if (counters.length === 0) {
      throw new ValidationError('Tidak menemukan counter stats di category yang dikonfigurasi.');
    }

    const roleCounters = counters.filter((item) => item.parsed.metric === 'role_members');
    const [baseCounts, roles] = await Promise.all([
      this.gateway.getGuildCounts(config.guildId),
      roleCounters.length > 0 ? this.gateway.getGuildRoles(config.guildId) : Promise.resolve([]),
    ]);
    const roleCounts = new Map<string, GuildCountsSnapshot>();
    let updatedChannels = 0;

    for (const { channel, parsed } of counters) {
      let counts = baseCounts;
      if (parsed.metric === 'role_members') {
        const roleLabel = parsed.roleLabel ?? '';
        const matchingRoles = roles.filter(
          (item) => formatLowerMiddleDotWords(item.name, 'role') === roleLabel,
        );
        if (matchingRoles.length !== 1) {
          throw new ValidationError(
            `Role untuk counter \`${roleLabel}\` tidak ditemukan atau namanya duplikat. Ubah nama role lalu jalankan ulang \`/setup-stats\`.`,
          );
        }
        const role = matchingRoles[0]!;

        const cachedCounts = roleCounts.get(role.id);
        counts = cachedCounts ?? (await this.gateway.getGuildCounts(config.guildId, role.id));
        roleCounts.set(role.id, counts);
      }

      const name = buildStatChannelDisplayName(parsed.metric, counts);
      if (name === channel.name) continue;
      await this.gateway.editChannel({ guildId: config.guildId, channelId: channel.id, name });
      updatedChannels += 1;
    }

    return { checkedChannels: counters.length, updatedChannels };
  }

  private resolveBannerPatch(
    currentUrl: string | null,
    currentData: Uint8Array | null,
    input: BannerUpdateInput,
  ): { url: string | null; data: Uint8Array | null } {
    if (input.clearBanner) {
      return { url: null, data: null };
    }
    if (input.bannerData) {
      if (input.bannerData.byteLength > MAX_BANNER_BYTES) {
        throw new ValidationError('Ukuran file banner maksimal 4 MB.');
      }
      return { url: null, data: input.bannerData };
    }
    const validatedUrl = validateOptionalBannerUrl(input.bannerUrl);
    if (validatedUrl) {
      return { url: validatedUrl, data: null };
    }
    return { url: currentUrl, data: currentData };
  }
}
