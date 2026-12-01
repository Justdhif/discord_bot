import type { Pool } from 'pg';
import type { DownloaderConfig } from '../../domain/entities/downloader.js';
import type { DownloaderRepository } from '../../domain/repositories/downloader.repository.js';

interface DownloaderConfigRow {
  guild_id: string;
  category_id: string | null;
  channel_id: string;
  panel_message_id: string;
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
    };
  }

  async upsertConfig(config: DownloaderConfig): Promise<void> {
    await this.pool.query(
      `
        INSERT INTO downloader_configs (guild_id, category_id, channel_id, panel_message_id)
        VALUES ($1, $2, $3, $4)
        ON CONFLICT (guild_id) DO UPDATE SET
          category_id = EXCLUDED.category_id,
          channel_id = EXCLUDED.channel_id,
          panel_message_id = EXCLUDED.panel_message_id
      `,
      [config.guildId, config.categoryId, config.channelId, config.panelMessageId],
    );
  }
}
