import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  applyMessageXp,
  calculateLevelProgress,
  xpRequiredForLevel,
} from '../src/domain/entities/member-level.js';

describe('member leveling domain logic', () => {
  it('computes level progression accurately across boundaries', () => {
    assert.equal(xpRequiredForLevel(0), 100);
    assert.equal(xpRequiredForLevel(1), 155);

    const lvl0 = calculateLevelProgress(99);
    assert.equal(lvl0.level, 0);
    assert.equal(lvl0.currentLevelXp, 99);
    assert.equal(lvl0.nextLevelXp, 100);

    const lvl1 = calculateLevelProgress(100);
    assert.equal(lvl1.level, 1);
    assert.equal(lvl1.currentLevelXp, 0);
    assert.equal(lvl1.nextLevelXp, 155);
  });

  it('enforces cooldown and triggers level up when threshold is crossed', () => {
    const first = applyMessageXp(null, 'g1', 'u1', 60, 10_000, 60_000);
    assert.equal(first.awarded, true);
    assert.equal(first.leveledUp, false);

    const blocked = applyMessageXp(first.record, 'g1', 'u1', 60, 40_000, 60_000);
    assert.equal(blocked.awarded, false);
    assert.equal(blocked.record.xp, 60);

    const second = applyMessageXp(first.record, 'g1', 'u1', 50, 75_000, 60_000);
    assert.equal(second.awarded, true);
    assert.equal(second.leveledUp, true);
    assert.equal(second.previousLevel, 0);
    assert.equal(second.newLevel, 1);
    assert.equal(second.record.xp, 110);
  });
});
