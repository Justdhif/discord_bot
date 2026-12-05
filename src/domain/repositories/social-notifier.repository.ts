import type {
  SocialNotifierProfile,
  SocialPlatform,
} from '../entities/social-notifier.js';

export interface SocialNotifierRepository {
  getChannelId(guildId: string): Promise<string | null>;
  setChannelId(guildId: string, channelId: string): Promise<void>;
  listProfiles(guildId: string): Promise<SocialNotifierProfile[]>;
  createProfile(profile: SocialNotifierProfile): Promise<boolean>;
  updateProfile(profile: SocialNotifierProfile): Promise<boolean>;
  deleteProfiles(guildId: string, platforms: SocialPlatform[]): Promise<void>;
}
