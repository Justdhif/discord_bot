import type { Pool } from 'pg';
import type {
  SocialNotifierProfile,
  SocialPlatform,
} from '../../domain/entities/social-notifier.js';
import type { SocialNotifierRepository } from '../../domain/repositories/social-notifier.repository.js';

interface SocialNotifierProfileRow {
  guild_id: string;
  platform: SocialPlatform;
  profile_url: string;
}

export class PgSocialNotifierRepository implements SocialNotifierRepository {
  constructor(private readonly pool: Pool) {}

  async getChannelId(guildId: string): Promise<string | null> {
    const { rows } = await this.pool.query<{ channel_id: string }>(
      'SELECT channel_id FROM social_notifier_configs WHERE guild_id = $1',
      [guildId],
    );
    return rows[0]?.channel_id ?? null;
  }

  async setChannelId(guildId: string, channelId: string): Promise<void> {
    await this.pool.query(
      `
        INSERT INTO social_notifier_configs (guild_id, channel_id)
        VALUES ($1, $2)
        ON CONFLICT (guild_id) DO UPDATE SET channel_id = EXCLUDED.channel_id
      `,
      [guildId, channelId],
    );
  }

  async listProfiles(guildId: string): Promise<SocialNotifierProfile[]> {
    const { rows } = await this.pool.query<SocialNotifierProfileRow>(
      'SELECT guild_id, platform, profile_url FROM social_notifier_profiles WHERE guild_id = $1 ORDER BY platform',
      [guildId],
    );
    return rows.map((row) => ({
      guildId: row.guild_id,
      platform: row.platform,
      profileUrl: row.profile_url,
    }));
  }

  async createProfile(profile: SocialNotifierProfile): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      `
        INSERT INTO social_notifier_profiles (guild_id, platform, profile_url)
        VALUES ($1, $2, $3)
        ON CONFLICT (guild_id, platform) DO NOTHING
      `,
      [profile.guildId, profile.platform, profile.profileUrl],
    );
    return rowCount === 1;
  }

  async updateProfile(profile: SocialNotifierProfile): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      `
        UPDATE social_notifier_profiles
        SET profile_url = $3
        WHERE guild_id = $1 AND platform = $2
      `,
      [profile.guildId, profile.platform, profile.profileUrl],
    );
    return rowCount === 1;
  }

  async deleteProfiles(guildId: string, platforms: SocialPlatform[]): Promise<void> {
    await this.pool.query(
      'DELETE FROM social_notifier_profiles WHERE guild_id = $1 AND platform = ANY($2::text[])',
      [guildId, platforms],
    );
  }
}
