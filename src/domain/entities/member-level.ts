export interface MemberLevelRecord {
  guildId: string;
  userId: string;
  xp: number;
  level: number;
  lastMessageAt: number;
}

export interface LevelProgress {
  level: number;
  totalXp: number;
  currentLevelXp: number;
  nextLevelXp: number;
  progressRatio: number;
}

export interface AwardXpOutcome {
  awarded: boolean;
  record: MemberLevelRecord;
  leveledUp: boolean;
  previousLevel: number;
  newLevel: number;
}

export function xpRequiredForLevel(level: number): number {
  if (level < 0) return 100;
  return 5 * level * level + 50 * level + 100;
}

export function calculateLevelProgress(totalXp: number): LevelProgress {
  const safeXp = Math.max(0, Math.floor(totalXp));
  let level = 0;
  let remainingXp = safeXp;

  while (remainingXp >= xpRequiredForLevel(level)) {
    remainingXp -= xpRequiredForLevel(level);
    level += 1;
  }

  const nextLevelXp = xpRequiredForLevel(level);
  const progressRatio = nextLevelXp > 0 ? remainingXp / nextLevelXp : 0;

  return {
    level,
    totalXp: safeXp,
    currentLevelXp: remainingXp,
    nextLevelXp,
    progressRatio,
  };
}

export function applyMessageXp(
  existing: MemberLevelRecord | null,
  guildId: string,
  userId: string,
  xpGain: number,
  nowMs: number,
  cooldownMs: number,
): AwardXpOutcome {
  const base: MemberLevelRecord = existing ?? {
    guildId,
    userId,
    xp: 0,
    level: 0,
    lastMessageAt: 0,
  };

  if (base.lastMessageAt > 0 && nowMs - base.lastMessageAt < cooldownMs) {
    return {
      awarded: false,
      record: base,
      leveledUp: false,
      previousLevel: base.level,
      newLevel: base.level,
    };
  }

  const nextTotalXp = base.xp + Math.max(1, Math.floor(xpGain));
  const progress = calculateLevelProgress(nextTotalXp);
  const updated: MemberLevelRecord = {
    guildId,
    userId,
    xp: nextTotalXp,
    level: progress.level,
    lastMessageAt: nowMs,
  };

  return {
    awarded: true,
    record: updated,
    leveledUp: progress.level > base.level,
    previousLevel: base.level,
    newLevel: progress.level,
  };
}
