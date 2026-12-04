import type { RoleNicknameRule } from '../entities/role-nickname.js';

export interface RoleNicknameRepository {
  listByGuild(guildId: string): Promise<RoleNicknameRule[]>;
  upsert(rule: RoleNicknameRule): Promise<void>;
  remove(guildId: string, roleId: string): Promise<boolean>;
}
