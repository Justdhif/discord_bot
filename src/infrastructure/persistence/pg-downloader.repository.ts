import type { Pool } from 'pg';
import type { DownloaderConfig } from '../../domain/entities/downloader.js';
import type { DownloaderRepository } from '../../domain/repositories/downloader.repository.js';

interface DownloaderConfigRow {
  guild_id: string;
  category_id: string | null;
  channel_id: string;
  panel_message_id: string;
  spotify_channel_id: string | null;
  tiktok_channel_id: string | null;
  instagram_channel_id: string | null;
}

export class PgDownloaderRepository implements DownloaderRepository {
  constructor(private readonly pool: Pool) {}

  async getConfigByGuildId(guildId: string): Promise<DownloaderConfig | null> {
    const { rows } = await this.pool.query<DownloaderConfigRow>(
      'SELECT * FROM downloader_configs WHERE guild_id = $1',
      [guildId],
    );
    const row = rows[0];
    if (!row) return null;
    return {
      guildId: row.guild_id,
      categoryId: row.category_id,
      channelId: row.channel_id,
      panelMessageId: row.panel_message_id,
      spotifyChannelId: row.spotify_channel_id,
      tiktokChannelId: row.tiktok_channel_id,
      instagramChannelId: row.instagram_channel_id,
    };
  }

  async upsertConfig(config: DownloaderConfig): Promise<void> {
    await this.pool.query(
      `
        INSERT INTO downloader_configs (
          guild_id,
          category_id,
          channel_id,
          panel_message_id,
          spotify_channel_id,
          tiktok_channel_id,
          instagram_channel_id
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        ON CONFLICT (guild_id) DO UPDATE SET
          category_id = EXCLUDED.category_id,
          channel_id = EXCLUDED.channel_id,
          panel_message_id = EXCLUDED.panel_message_id,
          spotify_channel_id = EXCLUDED.spotify_channel_id,
          tiktok_channel_id = EXCLUDED.tiktok_channel_id,
          instagram_channel_id = EXCLUDED.instagram_channel_id
      `,
      [
        config.guildId,
        config.categoryId,
        config.channelId,
        config.panelMessageId,
        config.spotifyChannelId ?? null,
        config.tiktokChannelId ?? null,
        config.instagramChannelId ?? null,
      ],
    );
  }
}
