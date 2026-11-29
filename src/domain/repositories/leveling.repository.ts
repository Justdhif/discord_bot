import type { MemberLevelRecord } from '../entities/member-level.js';

export interface LevelingRepository {
  getMember(guildId: string, userId: string): Promise<MemberLevelRecord | null>;
  saveMember(record: MemberLevelRecord): Promise<void>;
  getLeaderboard(guildId: string, limit: number): Promise<MemberLevelRecord[]>;
  getMemberRank(guildId: string, userId: string): Promise<number | null>;
}
