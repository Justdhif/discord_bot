import type { Pool } from 'pg';
import type {
  BotActivityKind,
  BotPresenceConfig,
  BotPresenceStatus,
} from '../../domain/entities/bot-profile.js';
import type { BotPresenceRepository } from '../../domain/repositories/bot-presence.repository.js';

interface BotSettingsRow {
  id: string;
  presence_status: BotPresenceStatus;
  activity_type: BotActivityKind | null;
  activity_text: string | null;
}

const DEFAULT_SETTINGS_ID = 'default';

export class PgBotPresenceRepository implements BotPresenceRepository {
  constructor(private readonly pool: Pool) {}

  async findPresence(): Promise<BotPresenceConfig | null> {
    const { rows } = await this.pool.query<BotSettingsRow>(
      'SELECT id, presence_status, activity_type, activity_text FROM bot_settings WHERE id = $1',
      [DEFAULT_SETTINGS_ID],
    );

    const row = rows[0];
    if (!row) return null;

    return {
      status: row.presence_status,
      activityType: row.activity_type,
      activityText: row.activity_text,
    };
  }

  async savePresence(config: BotPresenceConfig): Promise<BotPresenceConfig> {
    await this.pool.query(
      `
        INSERT INTO bot_settings (id, presence_status, activity_type, activity_text)
        VALUES ($1, $2, $3, $4)
        ON CONFLICT (id) DO UPDATE SET
          presence_status = EXCLUDED.presence_status,
          activity_type = EXCLUDED.activity_type,
          activity_text = EXCLUDED.activity_text
      `,
      [DEFAULT_SETTINGS_ID, config.status, config.activityType, config.activityText],
    );

    return config;
  }
}
