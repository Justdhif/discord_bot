import type { Pool } from 'pg';
import type {
  TempVoiceConfig,
  TempVoiceRoom,
} from '../../domain/entities/temp-voice.js';
import type { TempVoiceRepository } from '../../domain/repositories/temp-voice.repository.js';

interface TempVoiceConfigRow {
  guild_id: string;
  hub_channel_id: string;
  category_id: string | null;
  interface_channel_id: string;
  interface_message_id: string;
}

interface TempVoiceRoomRow {
  channel_id: string;
  guild_id: string;
  owner_id: string;
}

export class PgTempVoiceRepository implements TempVoiceRepository {
  constructor(private readonly pool: Pool) {}

  async getConfigByGuildId(guildId: string): Promise<TempVoiceConfig | null> {
    const { rows } = await this.pool.query<TempVoiceConfigRow>(
      'SELECT * FROM temp_voice_configs WHERE guild_id = $1',
      [guildId],
    );
    const row = rows[0];
    if (!row) return null;

    return {
      guildId: row.guild_id,
      hubChannelId: row.hub_channel_id,
      categoryId: row.category_id,
      interfaceChannelId: row.interface_channel_id,
      interfaceMessageId: row.interface_message_id,
    };
  }

  async upsertConfig(config: TempVoiceConfig): Promise<void> {
    await this.pool.query(
      `
        INSERT INTO temp_voice_configs (
          guild_id,
          hub_channel_id,
          category_id,
          interface_channel_id,
          interface_message_id
        ) VALUES ($1, $2, $3, $4, $5)
        ON CONFLICT (guild_id) DO UPDATE SET
          hub_channel_id = EXCLUDED.hub_channel_id,
          category_id = EXCLUDED.category_id,
          interface_channel_id = EXCLUDED.interface_channel_id,
          interface_message_id = EXCLUDED.interface_message_id
      `,
      [
        config.guildId,
        config.hubChannelId,
        config.categoryId,
        config.interfaceChannelId,
        config.interfaceMessageId,
      ],
    );
  }

  async getRoomByChannelId(channelId: string): Promise<TempVoiceRoom | null> {
    const { rows } = await this.pool.query<TempVoiceRoomRow>(
      'SELECT * FROM temp_voice_rooms WHERE channel_id = $1',
      [channelId],
    );
    const row = rows[0];
    if (!row) return null;

    return {
      channelId: row.channel_id,
      guildId: row.guild_id,
      ownerId: row.owner_id,
    };
  }

  async createRoom(room: TempVoiceRoom): Promise<void> {
    await this.pool.query(
      `
        INSERT INTO temp_voice_rooms (channel_id, guild_id, owner_id)
        VALUES ($1, $2, $3)
        ON CONFLICT (channel_id) DO UPDATE SET
          guild_id = EXCLUDED.guild_id,
          owner_id = EXCLUDED.owner_id
      `,
      [room.channelId, room.guildId, room.ownerId],
    );
  }

  async updateRoomOwner(channelId: string, ownerId: string): Promise<void> {
    await this.pool.query(
      'UPDATE temp_voice_rooms SET owner_id = $2 WHERE channel_id = $1',
      [channelId, ownerId],
    );
  }

  async deleteRoom(channelId: string): Promise<void> {
    await this.pool.query('DELETE FROM temp_voice_rooms WHERE channel_id = $1', [channelId]);
  }
}
