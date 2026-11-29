import type { Pool } from 'pg';
import type {
  SelfRoleItem,
  SelfRolePanel,
  SelfRolePanelMode,
} from '../../domain/entities/self-role-panel.js';
import type { SelfRoleRepository } from '../../domain/repositories/self-role.repository.js';

interface SelfRolePanelRow {
  message_id: string;
  guild_id: string;
  channel_id: string;
  title: string;
  description: string | null;
  mode: string;
  roles_json: string;
}

export class PgSelfRoleRepository implements SelfRoleRepository {
  constructor(private readonly pool: Pool) {}

  async savePanel(panel: SelfRolePanel): Promise<void> {
    await this.pool.query(
      `
        INSERT INTO self_role_panels (
          message_id, guild_id, channel_id, title, description, mode, roles_json
        ) VALUES ($1, $2, $3, $4, $5, $6, $7)
        ON CONFLICT (message_id) DO UPDATE SET
          title = EXCLUDED.title,
          description = EXCLUDED.description,
          mode = EXCLUDED.mode,
          roles_json = EXCLUDED.roles_json
      `,
      [
        panel.messageId,
        panel.guildId,
        panel.channelId,
        panel.title,
        panel.description,
        panel.mode,
        JSON.stringify(panel.roles),
      ],
    );
  }

  async getPanelByMessageId(messageId: string): Promise<SelfRolePanel | null> {
    const { rows } = await this.pool.query<SelfRolePanelRow>(
      'SELECT * FROM self_role_panels WHERE message_id = $1',
      [messageId],
    );

    const row = rows[0];
    if (!row) return null;

    return {
      guildId: row.guild_id,
      channelId: row.channel_id,
      messageId: row.message_id,
      title: row.title,
      description: row.description,
      mode: row.mode as SelfRolePanelMode,
      roles: JSON.parse(row.roles_json) as SelfRoleItem[],
    };
  }
}
