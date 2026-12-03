import type { Pool } from 'pg';
import {
  createEmptyGuildConfig,
  type GuildConfig,
} from '../../domain/entities/guild-config.js';
import type { GuildConfigRepository } from '../../domain/repositories/guild-config.repository.js';

interface GuildConfigRow {
  guild_id: string;
  welcome_channel_id: string | null;
  welcome_banner_url: string | null;
  welcome_banner_data: Buffer | null;
  left_channel_id: string | null;
  left_banner_url: string | null;
  left_banner_data: Buffer | null;
  verify_channel_id: string | null;
  verify_role_id: string | null;
  level_up_channel_id: string | null;
  stats_category_id: string | null;
  stats_total_channel_id: string | null;
  stats_humans_channel_id: string | null;
  stats_bots_channel_id: string | null;
  embed_banner_url: string | null;
}

export class PgGuildConfigRepository implements GuildConfigRepository {
  constructor(private readonly pool: Pool) {}

  async getByGuildId(guildId: string): Promise<GuildConfig> {
    const { rows } = await this.pool.query<GuildConfigRow>(
      'SELECT * FROM guild_configs WHERE guild_id = $1',
      [guildId],
    );

    const row = rows[0];
    if (!row) return createEmptyGuildConfig(guildId);

    return {
      guildId: row.guild_id,
      welcomeChannelId: row.welcome_channel_id,
      welcomeBannerUrl: row.welcome_banner_url,
      welcomeBannerData: row.welcome_banner_data ? new Uint8Array(row.welcome_banner_data) : null,
      leftChannelId: row.left_channel_id,
      leftBannerUrl: row.left_banner_url,
      leftBannerData: row.left_banner_data ? new Uint8Array(row.left_banner_data) : null,
      verifyChannelId: row.verify_channel_id,
      verifyRoleId: row.verify_role_id,
      levelUpChannelId: row.level_up_channel_id,
      statsCategoryId: row.stats_category_id,
      statsTotalChannelId: row.stats_total_channel_id,
      statsHumansChannelId: row.stats_humans_channel_id,
      statsBotsChannelId: row.stats_bots_channel_id,
      embedBannerUrl: row.embed_banner_url,
    };
  }

  async upsert(config: GuildConfig): Promise<void> {
    await this.pool.query(
      `
        INSERT INTO guild_configs (
          guild_id,
          welcome_channel_id,
          welcome_banner_url,
          welcome_banner_data,
          left_channel_id,
          left_banner_url,
          left_banner_data,
          verify_channel_id,
          verify_role_id,
          level_up_channel_id,
          stats_category_id,
          stats_total_channel_id,
          stats_humans_channel_id,
          stats_bots_channel_id,
          embed_banner_url
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
        ON CONFLICT (guild_id) DO UPDATE SET
          welcome_channel_id = EXCLUDED.welcome_channel_id,
          welcome_banner_url = EXCLUDED.welcome_banner_url,
          welcome_banner_data = EXCLUDED.welcome_banner_data,
          left_channel_id = EXCLUDED.left_channel_id,
          left_banner_url = EXCLUDED.left_banner_url,
          left_banner_data = EXCLUDED.left_banner_data,
          verify_channel_id = EXCLUDED.verify_channel_id,
          verify_role_id = EXCLUDED.verify_role_id,
          level_up_channel_id = EXCLUDED.level_up_channel_id,
          stats_category_id = EXCLUDED.stats_category_id,
          stats_total_channel_id = EXCLUDED.stats_total_channel_id,
          stats_humans_channel_id = EXCLUDED.stats_humans_channel_id,
          stats_bots_channel_id = EXCLUDED.stats_bots_channel_id,
          embed_banner_url = EXCLUDED.embed_banner_url
      `,
      [
        config.guildId,
        config.welcomeChannelId,
        config.welcomeBannerUrl,
        config.welcomeBannerData ? Buffer.from(config.welcomeBannerData) : null,
        config.leftChannelId,
        config.leftBannerUrl,
        config.leftBannerData ? Buffer.from(config.leftBannerData) : null,
        config.verifyChannelId,
        config.verifyRoleId,
        config.levelUpChannelId,
        config.statsCategoryId,
        config.statsTotalChannelId,
        config.statsHumansChannelId,
        config.statsBotsChannelId,
        config.embedBannerUrl,
      ],
    );
  }
}
