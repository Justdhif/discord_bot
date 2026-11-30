import type { Pool } from 'pg';
import type {
  DailyGreetingConfig,
  GreetingSlot,
} from '../../domain/entities/daily-greeting.js';
import type { DailyGreetingRepository } from '../../domain/repositories/daily-greeting.repository.js';

interface DailyGreetingRow {
  guild_id: string;
  enabled: boolean;
  channel_id: string | null;
  morning_time: string;
  night_time: string;
  timezone: string;
  last_morning_date: string | null;
  last_night_date: string | null;
}

function mapRow(row: DailyGreetingRow): DailyGreetingConfig {
  return {
    guildId: row.guild_id,
    enabled: row.enabled,
    channelId: row.channel_id,
    morningTime: row.morning_time,
    nightTime: row.night_time,
    timezone: row.timezone,
    lastMorningDate: row.last_morning_date,
    lastNightDate: row.last_night_date,
  };
}

export class PgDailyGreetingRepository implements DailyGreetingRepository {
  constructor(private readonly pool: Pool) {}

  async getByGuildId(guildId: string): Promise<DailyGreetingConfig | null> {
    const { rows } = await this.pool.query<DailyGreetingRow>(
      'SELECT * FROM daily_greeting_configs WHERE guild_id = $1',
      [guildId],
    );
    return rows[0] ? mapRow(rows[0]) : null;
  }

  async upsert(config: DailyGreetingConfig): Promise<void> {
    await this.pool.query(
      `
        INSERT INTO daily_greeting_configs (
          guild_id, enabled, channel_id, morning_time, night_time, timezone,
          last_morning_date, last_night_date
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        ON CONFLICT (guild_id) DO UPDATE SET
          enabled = EXCLUDED.enabled,
          channel_id = EXCLUDED.channel_id,
          morning_time = EXCLUDED.morning_time,
          night_time = EXCLUDED.night_time,
          timezone = EXCLUDED.timezone,
          last_morning_date = EXCLUDED.last_morning_date,
          last_night_date = EXCLUDED.last_night_date
      `,
      [
        config.guildId,
        config.enabled,
        config.channelId,
        config.morningTime,
        config.nightTime,
        config.timezone,
        config.lastMorningDate,
        config.lastNightDate,
      ],
    );
  }

  async listEnabled(): Promise<DailyGreetingConfig[]> {
    const { rows } = await this.pool.query<DailyGreetingRow>(
      'SELECT * FROM daily_greeting_configs WHERE enabled = true AND channel_id IS NOT NULL',
    );
    return rows.map(mapRow);
  }

  async tryClaimSend(guildId: string, slot: GreetingSlot, dateKey: string): Promise<boolean> {
    const col = slot === 'morning' ? 'last_morning_date' : 'last_night_date';
    const { rowCount } = await this.pool.query(
      `
        UPDATE daily_greeting_configs
        SET ${col} = $2
        WHERE guild_id = $1
          AND enabled = true
          AND (${col} IS NULL OR ${col} <> $2)
      `,
      [guildId, dateKey],
    );
    return (rowCount ?? 0) > 0;
  }
}
