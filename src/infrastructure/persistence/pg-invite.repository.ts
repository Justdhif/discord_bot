import type { Pool } from 'pg';
import {
  computeNetInvites,
  type InviteStats,
  type MemberInviteAttribution,
} from '../../domain/entities/invite-record.js';
import type { InviteRepository } from '../../domain/repositories/invite.repository.js';

interface InviterStatsRow {
  guild_id: string;
  inviter_id: string;
  regular: number;
  left_count: number;
}

interface MemberInviteRow {
  guild_id: string;
  member_id: string;
  inviter_id: string;
  invite_code: string | null;
  joined_at: string | number;
}

export class PgInviteRepository implements InviteRepository {
  constructor(private readonly pool: Pool) {}

  async recordJoin(attribution: MemberInviteAttribution): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `
          INSERT INTO member_invites (guild_id, member_id, inviter_id, invite_code, joined_at)
          VALUES ($1, $2, $3, $4, $5)
          ON CONFLICT (guild_id, member_id) DO UPDATE SET
            inviter_id = EXCLUDED.inviter_id,
            invite_code = EXCLUDED.invite_code,
            joined_at = EXCLUDED.joined_at
        `,
        [
          attribution.guildId,
          attribution.memberId,
          attribution.inviterId,
          attribution.inviteCode,
          attribution.joinedAt,
        ],
      );

      await client.query(
        `
          INSERT INTO inviter_stats (guild_id, inviter_id, regular, left_count)
          VALUES ($1, $2, 1, 0)
          ON CONFLICT (guild_id, inviter_id) DO UPDATE SET
            regular = inviter_stats.regular + 1
        `,
        [attribution.guildId, attribution.inviterId],
      );

      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async recordLeave(guildId: string, memberId: string): Promise<MemberInviteAttribution | null> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query<MemberInviteRow>(
        'DELETE FROM member_invites WHERE guild_id = $1 AND member_id = $2 RETURNING *',
        [guildId, memberId],
      );

      const deleted = rows[0];
      if (!deleted) {
        await client.query('COMMIT');
        return null;
      }

      await client.query(
        `
          INSERT INTO inviter_stats (guild_id, inviter_id, regular, left_count)
          VALUES ($1, $2, 0, 1)
          ON CONFLICT (guild_id, inviter_id) DO UPDATE SET
            left_count = inviter_stats.left_count + 1
        `,
        [guildId, deleted.inviter_id],
      );

      await client.query('COMMIT');
      return {
        guildId: deleted.guild_id,
        memberId: deleted.member_id,
        inviterId: deleted.inviter_id,
        inviteCode: deleted.invite_code,
        joinedAt: Number(deleted.joined_at),
      };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async getInviterStats(guildId: string, inviterId: string): Promise<InviteStats> {
    const { rows } = await this.pool.query<InviterStatsRow>(
      'SELECT * FROM inviter_stats WHERE guild_id = $1 AND inviter_id = $2',
      [guildId, inviterId],
    );

    const row = rows[0];
    const regular = row ? Number(row.regular) : 0;
    const left = row ? Number(row.left_count) : 0;

    return {
      guildId,
      inviterId,
      regular,
      left,
      total: computeNetInvites(regular, left),
    };
  }

  async getTopInviters(guildId: string, limit: number): Promise<InviteStats[]> {
    const { rows } = await this.pool.query<InviterStatsRow>(
      `
        SELECT guild_id, inviter_id, regular, left_count
        FROM inviter_stats
        WHERE guild_id = $1
        ORDER BY (regular - left_count) DESC, regular DESC
        LIMIT $2
      `,
      [guildId, limit],
    );

    return rows.map((row) => {
      const regular = Number(row.regular);
      const left = Number(row.left_count);
      return {
        guildId: row.guild_id,
        inviterId: row.inviter_id,
        regular,
        left,
        total: computeNetInvites(regular, left),
      };
    });
  }
}
