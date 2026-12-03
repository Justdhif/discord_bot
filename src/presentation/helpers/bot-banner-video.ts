import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export const BOT_BANNER_VIDEO_NAME = 'bot-banner.mp4';

let bannerVideoCache: Uint8Array | null = null;

export async function loadBotBannerVideo(): Promise<Uint8Array> {
  if (bannerVideoCache) return bannerVideoCache;

  const candidates = [
    join(process.cwd(), 'assets', BOT_BANNER_VIDEO_NAME),
    new URL(`../../../../assets/${BOT_BANNER_VIDEO_NAME}`, import.meta.url),
    new URL(`../../../assets/${BOT_BANNER_VIDEO_NAME}`, import.meta.url),
  ];

  for (const target of candidates) {
    try {
      bannerVideoCache = new Uint8Array(await readFile(target));
      return bannerVideoCache;
    } catch {
      continue;
    }
  }

  throw new Error(`Banner video file missing: assets/${BOT_BANNER_VIDEO_NAME}`);
}
