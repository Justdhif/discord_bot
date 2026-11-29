import type { Pool } from 'pg';
import type { MemberLevelRecord } from '../../domain/entities/member-level.js';
import type { LevelingRepository } from '../../domain/repositories/leveling.repository.js';

interface MemberLevelRow {
  guild_id: string;
  user_id: string;
  xp: number;
  level: number;
  last_message_at: string | number;
}

export class PgLevelingRepository implements LevelingRepository {
  constructor(private readonly pool: Pool) {}

  async getMember(guildId: string, userId: string): Promise<MemberLevelRecord | null> {
    const { rows } = await this.pool.query<MemberLevelRow>(
      'SELECT * FROM member_levels WHERE guild_id = $1 AND user_id = $2',
      [guildId, userId],
    );
    return rows[0] ? this.mapRow(rows[0]) : null;
  }

  async saveMember(record: MemberLevelRecord): Promise<void> {
    await this.pool.query(
      `
        INSERT INTO member_levels (guild_id, user_id, xp, level, last_message_at)
        VALUES ($1, $2, $3, $4, $5)
        ON CONFLICT (guild_id, user_id) DO UPDATE SET
          xp = EXCLUDED.xp,
          level = EXCLUDED.level,
          last_message_at = EXCLUDED.last_message_at
      `,
      [record.guildId, record.userId, record.xp, record.level, record.lastMessageAt],
    );
  }

  async getLeaderboard(guildId: string, limit: number): Promise<MemberLevelRecord[]> {
    const { rows } = await this.pool.query<MemberLevelRow>(
      `
        SELECT * FROM member_levels
        WHERE guild_id = $1
        ORDER BY xp DESC, user_id ASC
        LIMIT $2
      `,
      [guildId, limit],
    );
    return rows.map((row) => this.mapRow(row));
  }

  async getMemberRank(guildId: string, userId: string): Promise<number | null> {
    const target = await this.getMember(guildId, userId);
    if (!target) return null;

    const { rows } = await this.pool.query<{ rank: string }>(
      `
        SELECT COUNT(*) + 1 AS rank
        FROM member_levels
        WHERE guild_id = $1
          AND (xp > $2 OR (xp = $2 AND user_id < $3))
      `,
      [guildId, target.xp, userId],
    );

    return rows[0] ? Number(rows[0].rank) : null;
  }

  private mapRow(row: MemberLevelRow): MemberLevelRecord {
    return {
      guildId: row.guild_id,
      userId: row.user_id,
      xp: Number(row.xp),
      level: Number(row.level),
      lastMessageAt: Number(row.last_message_at),
    };
  }
}
