import {
  computeTaggedNickname,
  type NicknameTagPosition,
  type RoleNicknameRule,
} from '../../domain/entities/role-nickname.js';
import { NotFoundError, ValidationError } from '../../domain/errors/domain-error.js';
import type { RoleNicknameRepository } from '../../domain/repositories/role-nickname.repository.js';
import type { DiscordGateway } from '../../domain/services/discord-gateway.js';
import { sanitizeSingleEmoji } from '../validation/channel-naming.js';
import { requireNonEmptyText } from '../validation/input-guards.js';

export type RoleNicknameTagSource = 'role_icon' | 'custom';

export interface SetRoleNicknameInput {
  guildId: string;
  roleId: string;
  position: NicknameTagPosition;
  source?: RoleNicknameTagSource;
  tag?: string | null;
}

export class ManageRoleNicknamesUseCase {
  constructor(
    private readonly repo: RoleNicknameRepository,
    private readonly gateway: DiscordGateway,
  ) {}

  async setRule(input: SetRoleNicknameInput): Promise<RoleNicknameRule> {
    if (input.position !== 'prefix' && input.position !== 'suffix') {
      throw new ValidationError('Posisi tag harus `prefix` (depan) atau `suffix` (belakang).');
    }

    let tag: string;
    if (input.source === 'role_icon') {
      const roles = await this.gateway.getGuildRoles(input.guildId);
      const targetRole = roles.find((r) => r.id === input.roleId);
      if (!targetRole) {
        throw new NotFoundError('Role tidak ditemukan di server.');
      }
      const extracted =
        sanitizeSingleEmoji(targetRole.unicodeEmoji) ?? sanitizeSingleEmoji(targetRole.name);
      if (!extracted) {
        throw new ValidationError(
          'Role ini belum memiliki unicode emoji di ikon atau namanya. Pilih mode `Custom Emoji / Teks` lalu isi opsi `tag`.',
        );
      }
      tag = extracted;
    } else {
      tag = requireNonEmptyText(input.tag ?? '', 'Tag nickname', 16);
    }

    const rule: RoleNicknameRule = {
      guildId: input.guildId,
      roleId: input.roleId,
      tag,
      position: input.position,
    };
    await this.repo.upsert(rule);
    return rule;
  }

  async removeRule(guildId: string, roleId: string): Promise<void> {
    const removed = await this.repo.remove(guildId, roleId);
    if (!removed) {
      throw new NotFoundError('Role tersebut belum memiliki aturan tag nickname.');
    }
  }

  async listRules(guildId: string): Promise<RoleNicknameRule[]> {
    return this.repo.listByGuild(guildId);
  }

  async syncMember(guildId: string, userId: string): Promise<boolean> {
    const rules = await this.repo.listByGuild(guildId);
    if (rules.length === 0) return false;

    return this.gateway.syncMemberNickname(
      guildId,
      userId,
      (currentDisplayName, memberRoleIds, rolePositions) =>
        computeTaggedNickname({
          currentDisplayName,
          memberRoleIds,
          rules,
          rolePositions,
        }),
    );
  }
}
