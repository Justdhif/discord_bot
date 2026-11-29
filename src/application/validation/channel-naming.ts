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

function stripDecorations(raw: string): string {
  return raw
    .normalize('NFKD')
    .replace(/「[^」]{1,12}」/g, ' ')
    .replace(/[✦◈▸↳゛ˎˊ┆│・•–—|\u3099\u309a]/g, ' ')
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
  for (const [pattern, emoji] of KEYWORD_EMOJI_RULES) {
    if (pattern.test(name)) {
      return emoji;
    }
  }
  return DEFAULT_EMOJI_BY_KIND[kind] ?? '💬';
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
  const maxBodyLength = 100 - '✦ ↳゛  ˎˊ-'.length;
  const trimmed = cleaned.slice(0, maxBodyLength).trim();
  return `✦ ↳゛ ${toCategoryFancyFont(trimmed)} ˎˊ-`;
}

export function formatLowerMiddleDotWords(raw: string, fallback: string = 'channel'): string {
  const words = stripDecorations(raw)
    .toLowerCase()
    .replace(/[^a-z0-9\s_-]+/g, ' ')
    .replace(/[\s_-]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);

  return (words.length > 0 ? words : [fallback]).join('・');
}

export function formatFixedChannelName(
  rawName: string,
  emoji: string | null | undefined,
  kind: ChannelKind,
): string {
  const stripped = stripDecorations(rawName);
  const chosenEmoji = sanitizeSingleEmoji(emoji) ?? inferChannelEmoji(stripped || rawName, kind);
  const prefix = `${chosenEmoji}│`;
  const maxBodyLength = 100 - prefix.length;
  const body = formatLowerMiddleDotWords(rawName, 'channel');

  return `${prefix}${body.slice(0, maxBodyLength)}`;
}
