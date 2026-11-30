import type {
  TempVoiceConfig,
  TempVoiceRoom,
} from '../entities/temp-voice.js';

export interface TempVoiceRepository {
  getConfigByGuildId(guildId: string): Promise<TempVoiceConfig | null>;
  upsertConfig(config: TempVoiceConfig): Promise<void>;
  getRoomByChannelId(channelId: string): Promise<TempVoiceRoom | null>;
  createRoom(room: TempVoiceRoom): Promise<void>;
  updateRoomOwner(channelId: string, ownerId: string): Promise<void>;
  deleteRoom(channelId: string): Promise<void>;
}
