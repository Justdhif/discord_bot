export const SOCIAL_PLATFORMS = [
  { value: 'instagram', label: 'Instagram' },
  { value: 'tiktok', label: 'TikTok' },
  { value: 'youtube', label: 'YouTube' },
  { value: 'facebook', label: 'Facebook' },
  { value: 'x', label: 'X' },
  { value: 'twitch', label: 'Twitch' },
] as const;

export type SocialPlatform = (typeof SOCIAL_PLATFORMS)[number]['value'];

export interface SocialNotifierProfile {
  guildId: string;
  platform: SocialPlatform;
  profileUrl: string;
}

export function isSocialPlatform(value: string): value is SocialPlatform {
  return SOCIAL_PLATFORMS.some((platform) => platform.value === value);
}

export function getSocialPlatformLabel(platform: SocialPlatform): string {
  const found = SOCIAL_PLATFORMS.find((item) => item.value === platform);
  if (!found) throw new Error(`Unknown social platform: ${platform}`);
  return found.label;
}
