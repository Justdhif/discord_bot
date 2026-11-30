import type {
  DailyGreetingConfig,
  GreetingSlot,
} from '../../domain/entities/daily-greeting.js';
import { ValidationError } from '../../domain/errors/domain-error.js';
import type { DailyGreetingRepository } from '../../domain/repositories/daily-greeting.repository.js';
import {
  getZonedClockParts,
  isGreetingSlotDue,
  normalizeTimeHHmm,
  normalizeTimezone,
} from '../validation/greeting-schedule.js';

export interface ConfigureDailyGreetingInput {
  guildId: string;
  channelId: string | null;
  morningTime: string | null;
  nightTime: string | null;
  timezone: string | null;
  enabled: boolean | null;
}

export interface DueGreetingDispatch {
  guildId: string;
  channelId: string;
  slot: GreetingSlot;
  dateKey: string;
  hhmm: string;
  timezone: string;
}

export class ManageDailyGreetingsUseCase {
  constructor(private readonly repo: DailyGreetingRepository) {}

  async getConfig(guildId: string): Promise<DailyGreetingConfig | null> {
    return this.repo.getByGuildId(guildId);
  }

  async configure(input: ConfigureDailyGreetingInput): Promise<DailyGreetingConfig> {
    const existing = await this.repo.getByGuildId(input.guildId);

    const channelId = input.channelId ?? existing?.channelId ?? null;
    const enabled = input.enabled ?? existing?.enabled ?? true;
    if (enabled && !channelId) {
      throw new ValidationError('Pilih opsi `channel` terlebih dahulu untuk mengaktifkan salam otomatis.');
    }

    const morningTime = input.morningTime
      ? normalizeTimeHHmm(input.morningTime, 'Jam salam pagi')
      : (existing?.morningTime ?? '06:00');
    const nightTime = input.nightTime
      ? normalizeTimeHHmm(input.nightTime, 'Jam salam malam')
      : (existing?.nightTime ?? '21:00');

    if (morningTime === nightTime) {
      throw new ValidationError('Jam salam pagi dan jam salam malam tidak boleh sama.');
    }

    const timezone = input.timezone
      ? normalizeTimezone(input.timezone)
      : (existing?.timezone ?? 'Asia/Jakarta');

    const next: DailyGreetingConfig = {
      guildId: input.guildId,
      enabled,
      channelId,
      morningTime,
      nightTime,
      timezone,
      lastMorningDate:
        input.morningTime && input.morningTime !== existing?.morningTime
          ? null
          : (existing?.lastMorningDate ?? null),
      lastNightDate:
        input.nightTime && input.nightTime !== existing?.nightTime
          ? null
          : (existing?.lastNightDate ?? null),
    };

    await this.repo.upsert(next);
    return next;
  }

  async claimDueGreetings(
    now: Date = new Date(),
    windowMinutes = 15,
  ): Promise<DueGreetingDispatch[]> {
    const configs = await this.repo.listEnabled();
    const dispatches: DueGreetingDispatch[] = [];

    for (const cfg of configs) {
      if (!cfg.enabled || !cfg.channelId) continue;

      const clock = getZonedClockParts(now, cfg.timezone);
      const slots: Array<{ slot: GreetingSlot; target: string; lastDate: string | null }> = [
        { slot: 'morning', target: cfg.morningTime, lastDate: cfg.lastMorningDate },
        { slot: 'night', target: cfg.nightTime, lastDate: cfg.lastNightDate },
      ];

      for (const item of slots) {
        if (item.lastDate === clock.dateKey) continue;
        if (!isGreetingSlotDue(clock.minutesOfDay, item.target, windowMinutes)) continue;

        const claimed = await this.repo.tryClaimSend(cfg.guildId, item.slot, clock.dateKey);
        if (!claimed) continue;

        dispatches.push({
          guildId: cfg.guildId,
          channelId: cfg.channelId,
          slot: item.slot,
          dateKey: clock.dateKey,
          hhmm: item.target,
          timezone: cfg.timezone,
        });
      }
    }

    return dispatches;
  }
}
