export interface TempVoiceConfig {
  guildId: string;
  hubChannelId: string;
  categoryId: string | null;
  interfaceChannelId: string;
  interfaceMessageId: string;
}

export interface TempVoiceRoom {
  channelId: string;
  guildId: string;
  ownerId: string;
}
