import type { GuildConfig } from '../../domain/entities/guild-config.js';
import { ValidationError } from '../../domain/errors/domain-error.js';
import type { GuildConfigRepository } from '../../domain/repositories/guild-config.repository.js';
import type {
  CreatedStatsChannels,
  DiscordGateway,
  GuildCountsSnapshot,
} from '../../domain/services/discord-gateway.js';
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

  async getServerStatsSnapshot(guildId: string): Promise<GuildCountsSnapshot> {
    return this.gateway.getGuildCounts(guildId);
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
