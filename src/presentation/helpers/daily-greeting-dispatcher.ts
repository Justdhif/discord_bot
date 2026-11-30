import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  type APIGuild,
  type REST,
  Routes,
} from 'discord.js';
import type { ManageDailyGreetingsUseCase } from '../../application/use-cases/manage-daily-greetings.use-case.js';
import type { GreetingSlot } from '../../domain/entities/daily-greeting.js';
import {
  formatDailyGreetingMessage,
  getGreetingBannerFileName,
} from '../formatters/greeting.formatter.js';

const bannerCache = new Map<GreetingSlot, Uint8Array>();

async function loadGreetingBannerBytes(slot: GreetingSlot): Promise<Uint8Array> {
  const cached = bannerCache.get(slot);
  if (cached) return cached;

  const fileName = getGreetingBannerFileName(slot);
  const candidates = [
    join(process.cwd(), 'assets', fileName),
    new URL(`../../../../assets/${fileName}`, import.meta.url),
    new URL(`../../../assets/${fileName}`, import.meta.url),
  ];

  for (const target of candidates) {
    try {
      const bytes = await readFile(target);
      const data = new Uint8Array(bytes);
      bannerCache.set(slot, data);
      return data;
    } catch {
      continue;
    }
  }

  throw new Error(`Banner file missing: assets/${fileName}`);
}

export async function sendGreetingBannerMessage(params: {
  rest: Pick<REST, 'post'>;
  channelId: string;
  slot: GreetingSlot;
  hhmm: string;
  timezone: string;
  guildName: string;
}): Promise<void> {
  const bannerFileName = getGreetingBannerFileName(params.slot);
  const bannerBytes = await loadGreetingBannerBytes(params.slot);
  const payload = formatDailyGreetingMessage({
    slot: params.slot,
    hhmm: params.hhmm,
    timezone: params.timezone,
    guildName: params.guildName,
    bannerFileName,
  });

  await params.rest.post(Routes.channelMessages(params.channelId), {
    body: {
      content: payload.content,
      embeds: payload.embeds.map((embed) => embed.toJSON()),
      allowed_mentions: { parse: ['everyone'] },
    },
    files: [
      {
        name: bannerFileName,
        data: Buffer.from(bannerBytes),
        contentType: 'image/png',
      },
    ],
  });
}

async function resolveGuildNameViaRest(rest: REST, guildId: string): Promise<string> {
  const guild = (await rest.get(Routes.guild(guildId)).catch(() => null)) as APIGuild | null;
  return guild?.name?.trim() || 'Server';
}

export async function dispatchDueDailyGreetings(params: {
  rest: REST;
  manageDailyGreetings: ManageDailyGreetingsUseCase;
  resolveGuildName?: (guildId: string) => Promise<string> | string;
  windowMinutes?: number;
  now?: Date;
}): Promise<number> {
  const dueList = await params.manageDailyGreetings.claimDueGreetings(
    params.now ?? new Date(),
    params.windowMinutes ?? 15,
  );
  if (dueList.length === 0) return 0;

  let sentCount = 0;
  for (const item of dueList) {
    try {
      const guildName = params.resolveGuildName
        ? await params.resolveGuildName(item.guildId)
        : await resolveGuildNameViaRest(params.rest, item.guildId);

      await sendGreetingBannerMessage({
        rest: params.rest,
        channelId: item.channelId,
        slot: item.slot,
        hhmm: item.hhmm,
        timezone: item.timezone,
        guildName,
      });
      sentCount += 1;
    } catch (error) {
      console.error(`Failed dispatching ${item.slot} greeting for guild ${item.guildId}:`, error);
    }
  }

  return sentCount;
}
