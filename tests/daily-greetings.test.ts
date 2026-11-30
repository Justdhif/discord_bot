import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  type APIInteraction,
  InteractionType,
  PermissionFlagsBits,
  type REST,
} from 'discord.js';
import { ManageDailyGreetingsUseCase } from '../src/application/use-cases/manage-daily-greetings.use-case.js';
import {
  getZonedClockParts,
  isGreetingSlotDue,
  normalizeTimeHHmm,
  normalizeTimezone,
} from '../src/application/validation/greeting-schedule.js';
import type { DailyGreetingConfig } from '../src/domain/entities/daily-greeting.js';
import { ValidationError } from '../src/domain/errors/domain-error.js';
import type { DailyGreetingRepository } from '../src/domain/repositories/daily-greeting.repository.js';
import type { AppUseCases } from '../src/presentation/commands/command-types.js';
import { dispatchDueDailyGreetings } from '../src/presentation/helpers/daily-greeting-dispatcher.js';
import {
  executeHttpInteraction,
  isEphemeralHttpInteraction,
} from '../src/presentation/http/discord-http-interactions.js';
import {
  GLYPHS,
  heading,
} from '../src/presentation/theme/bot-theme.js';

function createGreetingHarness() {
  const store = new Map<string, DailyGreetingConfig>();

  const repo: DailyGreetingRepository = {
    async getByGuildId(guildId) {
      return store.get(guildId) ?? null;
    },
    async upsert(config) {
      store.set(config.guildId, { ...config });
    },
    async listEnabled() {
      return [...store.values()].filter((c) => c.enabled && Boolean(c.channelId));
    },
    async tryClaimSend(guildId, slot, dateKey) {
      const existing = store.get(guildId);
      if (!existing || !existing.enabled) return false;
      if (slot === 'morning') {
        if (existing.lastMorningDate === dateKey) return false;
        store.set(guildId, { ...existing, lastMorningDate: dateKey });
        return true;
      }
      if (existing.lastNightDate === dateKey) return false;
      store.set(guildId, { ...existing, lastNightDate: dateKey });
      return true;
    },
  };

  return {
    useCase: new ManageDailyGreetingsUseCase(repo),
    store,
  };
}

describe('Daily Morning & Night Greetings', () => {
  it('validates custom greeting times, timezones, and due windows accurately', () => {
    assert.equal(normalizeTimeHHmm('6:05', 'Jam pagi'), '06:05');
    assert.equal(normalizeTimeHHmm('21:30', 'Jam malam'), '21:30');
    assert.throws(() => normalizeTimeHHmm('25:00', 'Jam pagi'), ValidationError);
    assert.throws(() => normalizeTimeHHmm('6:5', 'Jam pagi'), ValidationError);

    assert.equal(normalizeTimezone('WIB'), 'Asia/Jakarta');
    assert.equal(normalizeTimezone('WITA'), 'Asia/Makassar');
    assert.throws(() => normalizeTimezone('Mars/Olympus'), ValidationError);

    const wibMorning = getZonedClockParts(new Date('2026-11-30T23:03:00Z'), 'Asia/Jakarta');
    assert.equal(wibMorning.dateKey, '2026-12-01');
    assert.equal(wibMorning.hhmm, '06:03');
    assert.equal(isGreetingSlotDue(wibMorning.minutesOfDay, '06:00', 15), true);
    assert.equal(isGreetingSlotDue(wibMorning.minutesOfDay, '06:15', 15), false);
  });

  it('claims due morning/night greetings atomically once per date and supports HTTP setup + preview banner', async () => {
    const { useCase, store } = createGreetingHarness();
    const useCases = {
      manageDailyGreetings: useCase,
      accessPolicy: { allowedUserIds: new Set<string>() },
    } as unknown as AppUseCases;

    const posted: Array<{ route: string; body: Record<string, unknown>; files?: unknown[] }> = [];
    const rest = {
      async get() {
        return { id: 'g1', name: 'Nusa Server', icon: null };
      },
      async post(route: string, options: { body: Record<string, unknown>; files?: unknown[] }) {
        posted.push({ route, body: options.body, files: options.files });
        return { id: `msg-${posted.length}` };
      },
    } as unknown as REST;

    const setupInteraction = {
      id: 'int-greet',
      token: 'tok-greet',
      version: 1,
      type: InteractionType.ApplicationCommand,
      guild_id: 'g1',
      member: {
        permissions: PermissionFlagsBits.ManageGuild.toString(),
        roles: [],
        user: { id: '100000000000000001', username: 'admin', discriminator: '0', avatar: null },
      },
      data: {
        id: 'cmd-greet',
        name: 'setup-greeting',
        type: 1,
        options: [
          { name: 'channel', type: 7, value: 'ch-greet' },
          { name: 'morning_time', type: 3, value: '06:00' },
          { name: 'night_time', type: 3, value: '21:30' },
          { name: 'timezone', type: 3, value: 'WIB' },
          { name: 'preview', type: 3, value: 'morning' },
        ],
      },
    } as unknown as APIInteraction;

    assert.equal(isEphemeralHttpInteraction(setupInteraction), true);
    const setupRes = await executeHttpInteraction(setupInteraction, { rest, useCases });
    assert.equal(setupRes.embeds[0]?.title, heading(GLYPHS.anchor, 'Daily Greeting Schedule'));
    assert.equal(store.get('g1')?.channelId, 'ch-greet');
    assert.equal(store.get('g1')?.timezone, 'Asia/Jakarta');

    assert.equal(posted.length, 1);
    assert.equal(posted[0]?.body.content, '@everyone');
    assert.deepEqual(posted[0]?.body.allowed_mentions, { parse: ['everyone'] });
    const previewFile = posted[0]?.files?.[0] as { name: string; data: Buffer };
    assert.equal(previewFile.name, 'morning-banner.png');
    assert.ok(previewFile.data.length > 1000);

    const nightAt2132Wib = new Date('2026-11-30T14:32:00Z');
    const firstNightDispatch = await dispatchDueDailyGreetings({
      rest,
      manageDailyGreetings: useCase,
      now: nightAt2132Wib,
      windowMinutes: 15,
    });
    assert.equal(firstNightDispatch, 1);
    assert.equal(posted.length, 2);
    const nightFile = posted[1]?.files?.[0] as { name: string; data: Buffer };
    assert.equal(nightFile.name, 'night-banner.png');
    assert.ok(nightFile.data.length > 1000);

    const duplicateNightDispatch = await dispatchDueDailyGreetings({
      rest,
      manageDailyGreetings: useCase,
      now: new Date('2026-11-30T14:35:00Z'),
      windowMinutes: 15,
    });
    assert.equal(duplicateNightDispatch, 0);
    assert.equal(posted.length, 2);

    await useCase.configure({
      guildId: 'g1',
      channelId: null,
      morningTime: null,
      nightTime: null,
      timezone: null,
      enabled: false,
    });
    const disabledDispatch = await useCase.claimDueGreetings(
      new Date('2026-11-30T23:02:00Z'),
      15,
    );
    assert.equal(disabledDispatch.length, 0);
  });
});
