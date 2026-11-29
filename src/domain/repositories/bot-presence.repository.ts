import type { BotPresenceConfig } from '../entities/bot-profile.js';

export interface BotPresenceRepository {
  findPresence(): Promise<BotPresenceConfig | null>;
  savePresence(config: BotPresenceConfig): Promise<BotPresenceConfig>;
}
