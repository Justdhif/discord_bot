import type { ChannelKind } from '../../domain/services/discord-gateway.js';

const DEFAULT_EMOJI_BY_KIND: Record<ChannelKind, string> = {
  category: '🗂️',
  text: '💬',
  voice: '🔊',
  announcement: '📢',
  forum: '🧵',
};

const KEYWORD_EMOJI_RULES: Array<[RegExp, string]> = [
  [/\b(welcome|selamat|greet|intro|perkenalan|lobby)\b/i, '👋'],
  [/\b(leave|goodbye|keluar|out)\b/i, '📤'],
  [/\b(rule|rules|peraturan|guide|panduan|info|information|faq)\b/i, '📰'],
  [/\b(announce|announcement|pengumuman|news|berita|update|social)\b/i, '📢'],
  [/\b(stage|event|acara|meeting|rapat|podcast)\b/i, '🎙️'],
  [/\b(voice|vc|musik|music|song|lagu|radio)\b/i, '🔊'],
  [/\b(role|roles|verify|verif|verifikasi)\b/i, '🛡️'],
  [/\b(ticket|support|help|bantuan|report|lapor)\b/i, '🎫'],
  [/\b(bot|command|cmd|log|logs|audit)\b/i, '🤖'],
  [/\b(game|gaming|mabar|turnamen|tournament)\b/i, '🎮'],
  [/\b(media|foto|photo|image|video|meme|art|karya)\b/i, '🖼️'],
  [/\b(giveaway|hadiah|event|reward)\b/i, '🎁'],
  [/\b(staff|admin|mod|moderator|owner|team)\b/i, '🛡️'],
  [/\b(forum|diskusi|discuss|thread|tanya)\b/i, '🧵'],
];

const ROLE_EMOJI_RULES: Array<[RegExp, string]> = [
  [/\b(co[\s_-]*owner|admin|administrator|head|lead)\b/i, '⚡'],
  [/\b(owner|founder|king|queen|ceo|boss)\b/i, '👑'],
  [/\b(mod|moderator|staff|security|guard|police)\b/i, '🛡️'],
  [/\b(vip|booster|boost|premium|donor|donatur|supporter)\b/i, '💎'],
  [/\b(verified|verif|member|warga|citizen|rookie|newbie)\b/i, '🌿'],
  [/\b(girl|cewek|female|lady|girlboss)\b/i, '🌸'],
  [/\b(boy|cowok|male|bro)\b/i, '🌊'],
  [/\b(partner|collab|affiliate|sponsor)\b/i, '🤝'],
  [/\b(game|gaming|gamer|player|mabar|turnamen|tournament)\b/i, '🎮'],
  [/\b(streamer|creator|content|youtuber|tiktok)\b/i, '🎥'],
  [/\b(music|musik|dj|voice|vc)\b/i, '🎵'],
  [/\b(art|artist|design|designer|editor|creative)\b/i, '🎨'],
  [/\b(dev|developer|coder|programmer|engineer|tech)\b/i, '💻'],
  [/\b(bot|system|auto)\b/i, '🤖'],
];

function findKeywordEmoji(
  text: string,
  rules: Array<[RegExp, string]>,
  fallback: string,
): string {
  const normalized = stripDecorations(text) || text;
  for (const [pattern, emoji] of rules) {
    if (pattern.test(normalized)) {
      return emoji;
    }
  }
  return fallback;
}

function stripDecorations(raw: string): string {
  return raw
    .normalize('NFKD')
    .replace(/「[^」]{1,12}」/g, ' ')
    .replace(/[→➔➜➡✦◈▸↳゛ˎˊ┆│・•–—|\u3099\u309a]/g, ' ')
    .replace(/^\p{Extended_Pictographic}[\u{FE0F}\u{200D}\p{Extended_Pictographic}]*/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function sanitizeSingleEmoji(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const match = raw.match(/\p{Extended_Pictographic}(?:\u{FE0F}|\u{200D}\p{Extended_Pictographic})*/u);
  return match ? match[0] : null;
}

export function inferChannelEmoji(name: string, kind: ChannelKind): string {
  return findKeywordEmoji(name, KEYWORD_EMOJI_RULES, DEFAULT_EMOJI_BY_KIND[kind] ?? '💬');
}

export function inferRoleEmoji(name: string): string {
  return findKeywordEmoji(name, ROLE_EMOJI_RULES, '✨');
}

export function toCategoryFancyFont(text: string): string {
  return [...text]
    .map((ch) => {
      const code = ch.charCodeAt(0);
      if (code >= 65 && code <= 90) return String.fromCodePoint(0x1d400 + (code - 65));
      if (code >= 97 && code <= 122) return String.fromCodePoint(0x1d41a + (code - 97));
      if (code >= 48 && code <= 57) return String.fromCodePoint(0x1d7ce + (code - 48));
      return ch;
    })
    .join('');
}

export function formatFixedCategoryName(rawName: string): string {
  const cleaned = stripDecorations(rawName).toUpperCase() || 'CATEGORY';
  const maxBodyLength = 100 - '→ │ ↳゛  ˎˊ-'.length;
  const trimmed = cleaned.slice(0, maxBodyLength).trim();
  return `→ │ ↳゛ ${toCategoryFancyFont(trimmed)} ˎˊ-`;
}

function cleanLowerWords(raw: string, fallback: string): string[] {
  const words = stripDecorations(raw)
    .toLowerCase()
    .replace(/[^a-z0-9\s_-]+/g, ' ')
    .replace(/[\s_-]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);

  return words.length > 0 ? words : [fallback];
}

export function formatLowerMiddleDotWords(raw: string, fallback: string = 'channel'): string {
  return cleanLowerWords(raw, fallback).join('・');
}

function formatPrefixedName(
  rawName: string,
  emoji: string | null | undefined,
  buildPrefix: (chosenEmoji: string) => string,
  separator: string,
  inferEmoji: (text: string) => string,
  fallbackWord: string,
): string {
  const stripped = stripDecorations(rawName);
  const chosenEmoji =
    sanitizeSingleEmoji(emoji) ?? sanitizeSingleEmoji(rawName) ?? inferEmoji(stripped || rawName);
  const prefix = buildPrefix(chosenEmoji);
  const maxBodyLength = 100 - prefix.length;
  const body = cleanLowerWords(rawName, fallbackWord).join(separator);

  return `${prefix}${body.slice(0, maxBodyLength)}`;
}

export function formatFixedChannelName(
  rawName: string,
  emoji: string | null | undefined,
  kind: ChannelKind,
): string {
  return formatPrefixedName(
    rawName,
    emoji,
    (chosenEmoji) => `「${chosenEmoji}」│`,
    '・',
    (text) => inferChannelEmoji(text, kind),
    'channel',
  );
}

export function formatFixedRoleName(rawName: string, emoji?: string | null): string {
  return formatPrefixedName(
    rawName,
    emoji,
    (chosenEmoji) => `${chosenEmoji}│`,
    ' ',
    inferRoleEmoji,
    'role',
  );
}
