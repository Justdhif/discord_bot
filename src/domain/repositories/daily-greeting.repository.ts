import type {
  DailyGreetingConfig,
  GreetingSlot,
} from '../entities/daily-greeting.js';

export interface DailyGreetingRepository {
  getByGuildId(guildId: string): Promise<DailyGreetingConfig | null>;
  upsert(config: DailyGreetingConfig): Promise<void>;
  listEnabled(): Promise<DailyGreetingConfig[]>;
  tryClaimSend(guildId: string, slot: GreetingSlot, dateKey: string): Promise<boolean>;
}
