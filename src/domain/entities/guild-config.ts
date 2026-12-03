export interface GuildConfig {
  guildId: string;
  welcomeChannelId: string | null;
  welcomeBannerUrl: string | null;
  welcomeBannerData: Uint8Array | null;
  leftChannelId: string | null;
  leftBannerUrl: string | null;
  leftBannerData: Uint8Array | null;
  verifyChannelId: string | null;
  verifyRoleId: string | null;
  levelUpChannelId: string | null;
  statsCategoryId: string | null;
  statsTotalChannelId: string | null;
  statsHumansChannelId: string | null;
  statsBotsChannelId: string | null;
  embedBannerUrl: string | null;
}

export function createEmptyGuildConfig(guildId: string): GuildConfig {
  return {
    guildId,
    welcomeChannelId: null,
    welcomeBannerUrl: null,
    welcomeBannerData: null,
    leftChannelId: null,
    leftBannerUrl: null,
    leftBannerData: null,
    verifyChannelId: null,
    verifyRoleId: null,
    levelUpChannelId: null,
    statsCategoryId: null,
    statsTotalChannelId: null,
    statsHumansChannelId: null,
    statsBotsChannelId: null,
    embedBannerUrl: null,
  };
}
