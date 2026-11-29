import type { GuildConfig } from '../../domain/entities/guild-config.js';
import type { GuildConfigRepository } from '../../domain/repositories/guild-config.repository.js';
import type { InviteRepository } from '../../domain/repositories/invite.repository.js';
import type { BannerRenderer } from '../../domain/services/banner-renderer.js';
import type { DiscordGateway } from '../../domain/services/discord-gateway.js';

export interface MemberJoinInput {
  guildId: string;
  guildName: string;
  memberCount: number;
  memberId: string;
  username: string;
  displayName: string;
  avatarUrl: string;
  isBot: boolean;
  inviterId: string | null;
  inviteCode: string | null;
  joinedAtMs: number;
}

export interface MemberLeaveInput {
  guildId: string;
  guildName: string;
  memberCount: number;
  memberId: string;
  username: string;
  displayName: string;
  avatarUrl: string;
  isBot: boolean;
}

export interface MemberJoinResult {
  welcomeChannelId: string | null;
  bannerPng: Uint8Array | null;
  inviterId: string | null;
  inviteCode: string | null;
  inviterTotalInvites: number | null;
}

export interface MemberLeaveResult {
  leftChannelId: string | null;
  bannerPng: Uint8Array | null;
  inviterId: string | null;
}

export class HandleMemberEventsUseCase {
  constructor(
    private readonly configRepo: GuildConfigRepository,
    private readonly inviteRepo: InviteRepository,
    private readonly gateway: DiscordGateway,
    private readonly bannerRenderer: BannerRenderer,
  ) {}

  async handleJoin(input: MemberJoinInput): Promise<MemberJoinResult> {
    const config = await this.configRepo.getByGuildId(input.guildId);
    let inviterTotalInvites: number | null = null;

    if (!input.isBot && input.inviterId) {
      await this.inviteRepo.recordJoin({
        guildId: input.guildId,
        memberId: input.memberId,
        inviterId: input.inviterId,
        inviteCode: input.inviteCode,
        joinedAt: input.joinedAtMs,
      });
      const stats = await this.inviteRepo.getInviterStats(input.guildId, input.inviterId);
      inviterTotalInvites = stats.total;
    }

    await this.syncStatsChannels(config);

    let bannerPng: Uint8Array | null = null;
    if (config.welcomeChannelId) {
      bannerPng = await this.bannerRenderer
        .renderMemberBanner({
          kind: 'welcome',
          username: input.username,
          displayName: input.displayName,
          avatarUrl: input.avatarUrl,
          guildName: input.guildName,
          memberCount: input.memberCount,
          customBackgroundUrl: config.welcomeBannerUrl,
          customBackgroundBytes: config.welcomeBannerData,
        })
        .catch(() => null);
    }

    return {
      welcomeChannelId: config.welcomeChannelId,
      bannerPng,
      inviterId: input.inviterId,
      inviteCode: input.inviteCode,
      inviterTotalInvites,
    };
  }

  async handleLeave(input: MemberLeaveInput): Promise<MemberLeaveResult> {
    const config = await this.configRepo.getByGuildId(input.guildId);
    let inviterId: string | null = null;

    if (!input.isBot) {
      const attribution = await this.inviteRepo.recordLeave(input.guildId, input.memberId);
      inviterId = attribution?.inviterId ?? null;
    }

    await this.syncStatsChannels(config);

    let bannerPng: Uint8Array | null = null;
    if (config.leftChannelId) {
      bannerPng = await this.bannerRenderer
        .renderMemberBanner({
          kind: 'left',
          username: input.username,
          displayName: input.displayName,
          avatarUrl: input.avatarUrl,
          guildName: input.guildName,
          memberCount: input.memberCount,
          customBackgroundUrl: config.leftBannerUrl,
          customBackgroundBytes: config.leftBannerData,
        })
        .catch(() => null);
    }

    return {
      leftChannelId: config.leftChannelId,
      bannerPng,
      inviterId,
    };
  }

  private async syncStatsChannels(config: GuildConfig): Promise<void> {
    if (
      !config.statsTotalChannelId &&
      !config.statsHumansChannelId &&
      !config.statsBotsChannelId
    ) {
      return;
    }

    const counts = await this.gateway.getGuildCounts(config.guildId);
    const updates: Array<[string | null, string]> = [
      [config.statsTotalChannelId, `◈ Members: ${counts.totalMembers}`],
      [config.statsHumansChannelId, `◈ Humans: ${counts.humans}`],
      [config.statsBotsChannelId, `◈ Bots: ${counts.bots}`],
    ];

    for (const [channelId, label] of updates) {
      if (!channelId) continue;
      await this.gateway.updateStatsChannelName(config.guildId, channelId, label);
    }
  }
}
