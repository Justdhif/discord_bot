import {
  computeTaggedNickname,
  type NicknameTagPosition,
  type RoleNicknameRule,
} from '../../domain/entities/role-nickname.js';
import { NotFoundError, ValidationError } from '../../domain/errors/domain-error.js';
import type { RoleNicknameRepository } from '../../domain/repositories/role-nickname.repository.js';
import type { DiscordGateway } from '../../domain/services/discord-gateway.js';
import { requireNonEmptyText } from '../validation/input-guards.js';

export interface SetRoleNicknameInput {
  guildId: string;
  roleId: string;
  tag: string;
  position: NicknameTagPosition;
}

export class ManageRoleNicknamesUseCase {
  constructor(
    private readonly repo: RoleNicknameRepository,
    private readonly gateway: DiscordGateway,
  ) {}

  async setRule(input: SetRoleNicknameInput): Promise<RoleNicknameRule> {
    const tag = requireNonEmptyText(input.tag, 'Tag nickname', 16);
    if (input.position !== 'prefix' && input.position !== 'suffix') {
      throw new ValidationError('Posisi tag harus `prefix` (depan) atau `suffix` (belakang).');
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
