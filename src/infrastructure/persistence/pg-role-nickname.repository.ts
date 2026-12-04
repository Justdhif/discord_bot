import type { Pool } from 'pg';
import type {
  NicknameTagPosition,
  RoleNicknameRule,
} from '../../domain/entities/role-nickname.js';
import type { RoleNicknameRepository } from '../../domain/repositories/role-nickname.repository.js';

interface RoleNicknameRow {
  guild_id: string;
  role_id: string;
  tag: string;
  position: NicknameTagPosition;
}

export class PgRoleNicknameRepository implements RoleNicknameRepository {
  constructor(private readonly pool: Pool) {}

  async listByGuild(guildId: string): Promise<RoleNicknameRule[]> {
    const { rows } = await this.pool.query<RoleNicknameRow>(
      'SELECT guild_id, role_id, tag, position FROM role_nickname_rules WHERE guild_id = $1 ORDER BY role_id ASC',
      [guildId],
    );
    return rows.map((row) => ({
      guildId: row.guild_id,
      roleId: row.role_id,
      tag: row.tag,
      position: row.position,
    }));
  }

  async upsert(rule: RoleNicknameRule): Promise<void> {
    await this.pool.query(
      `
        INSERT INTO role_nickname_rules (guild_id, role_id, tag, position)
        VALUES ($1, $2, $3, $4)
        ON CONFLICT (guild_id, role_id) DO UPDATE SET
          tag = EXCLUDED.tag,
          position = EXCLUDED.position
      `,
      [rule.guildId, rule.roleId, rule.tag, rule.position],
    );
  }

  async remove(guildId: string, roleId: string): Promise<boolean> {
    const result = await this.pool.query(
      'DELETE FROM role_nickname_rules WHERE guild_id = $1 AND role_id = $2',
      [guildId, roleId],
    );
    return (result.rowCount ?? 0) > 0;
  }
}
