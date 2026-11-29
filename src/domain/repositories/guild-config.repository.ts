import type { GuildConfig } from '../entities/guild-config.js';

export interface GuildConfigRepository {
  getByGuildId(guildId: string): Promise<GuildConfig>;
  upsert(config: GuildConfig): Promise<void>;
}
