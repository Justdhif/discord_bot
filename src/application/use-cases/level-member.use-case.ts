import {
  applyMessageXp,
  calculateLevelProgress,
  type LevelProgress,
  type MemberLevelRecord,
} from '../../domain/entities/member-level.js';
import type { GuildConfigRepository } from '../../domain/repositories/guild-config.repository.js';
import type { LevelingRepository } from '../../domain/repositories/leveling.repository.js';

const DEFAULT_COOLDOWN_MS = 60_000;
const MIN_XP_GAIN = 15;
const MAX_XP_GAIN = 25;

export interface MessageActivityResult {
  leveledUp: boolean;
  previousLevel: number;
  newLevel: number;
  totalXp: number;
  levelUpChannelId: string | null;
}

export interface MemberRankSummary {
  userId: string;
  rank: number | null;
  progress: LevelProgress;
}

export class LevelMemberUseCase {
  constructor(
    private readonly levelingRepo: LevelingRepository,
    private readonly configRepo: GuildConfigRepository,
    private readonly rng: () => number = Math.random,
  ) {}

  async recordMessage(
    guildId: string,
    userId: string,
    nowMs: number = Date.now(),
  ): Promise<MessageActivityResult> {
    const existing = await this.levelingRepo.getMember(guildId, userId);
    const xpGain = MIN_XP_GAIN + Math.floor(this.rng() * (MAX_XP_GAIN - MIN_XP_GAIN + 1));
    const outcome = applyMessageXp(
      existing,
      guildId,
      userId,
      xpGain,
      nowMs,
      DEFAULT_COOLDOWN_MS,
    );

    if (!outcome.awarded) {
      return {
        leveledUp: false,
        previousLevel: outcome.previousLevel,
        newLevel: outcome.newLevel,
        totalXp: outcome.record.xp,
        levelUpChannelId: null,
      };
    }

    await this.levelingRepo.saveMember(outcome.record);
    const config = outcome.leveledUp ? await this.configRepo.getByGuildId(guildId) : null;

    return {
      leveledUp: outcome.leveledUp,
      previousLevel: outcome.previousLevel,
      newLevel: outcome.newLevel,
      totalXp: outcome.record.xp,
      levelUpChannelId: config?.levelUpChannelId ?? null,
    };
  }

  async getMemberRank(guildId: string, userId: string): Promise<MemberRankSummary> {
    const record = await this.levelingRepo.getMember(guildId, userId);
    const totalXp = record?.xp ?? 0;
    const rank = record ? await this.levelingRepo.getMemberRank(guildId, userId) : null;

    return {
      userId,
      rank,
      progress: calculateLevelProgress(totalXp),
    };
  }

  async getLeaderboard(guildId: string, limit: number = 10): Promise<MemberLevelRecord[]> {
    const safeLimit = Math.min(20, Math.max(1, limit));
    return this.levelingRepo.getLeaderboard(guildId, safeLimit);
  }
}
