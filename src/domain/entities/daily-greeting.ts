export type GreetingSlot = 'morning' | 'night';

export interface DailyGreetingConfig {
  guildId: string;
  enabled: boolean;
  channelId: string | null;
  morningTime: string;
  nightTime: string;
  timezone: string;
  lastMorningDate: string | null;
  lastNightDate: string | null;
}
