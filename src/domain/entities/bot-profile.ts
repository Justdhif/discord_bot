export type BotPresenceStatus = 'online' | 'idle' | 'dnd' | 'invisible';

export type BotActivityKind = 'playing' | 'listening' | 'watching' | 'competing' | 'custom';

export interface BotPresenceConfig {
  status: BotPresenceStatus;
  activityType: BotActivityKind | null;
  activityText: string | null;
}

export interface BotPresenceUpdateResult {
  config: BotPresenceConfig;
  applied: boolean;
}
