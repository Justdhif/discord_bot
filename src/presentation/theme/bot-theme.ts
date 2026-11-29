import { EmbedBuilder } from 'discord.js';

export const THEME_COLORS = {
  surface: 0x2b2d31,
  info: 0x38bdf8,
  success: 0x22c55e,
  warning: 0xf59e0b,
  danger: 0xef4444,
} as const;

export const GLYPHS = {
  anchor: '◈',
  spark: '✦',
  pointer: '▸',
  branch: '↳',
  check: '✓',
  cross: '✕',
  warn: '⚠',
  dot: '·',
  divider: '──────────────',
} as const;

const SMALL_CAPS_MAP: Record<string, string> = {
  a: 'ᴀ', b: 'ʙ', c: 'ᴄ', d: 'ᴅ', e: 'ᴇ', f: 'ꜰ', g: 'ɢ',
  h: 'ʜ', i: 'ɪ', j: 'ᴊ', k: 'ᴋ', l: 'ʟ', m: 'ᴍ', n: 'ɴ',
  o: 'ᴏ', p: 'ᴘ', q: 'ǫ', r: 'ʀ', s: 'ꜱ', t: 'ᴛ', u: 'ᴜ',
  v: 'ᴠ', w: 'ᴡ', x: 'x', y: 'ʏ', z: 'ᴢ',
};

export function toSmallCaps(text: string): string {
  return [...text.toLowerCase()]
    .map((ch) => SMALL_CAPS_MAP[ch] ?? ch)
    .join('');
}

export function toBoldSans(text: string): string {
  return [...text]
    .map((ch) => {
      const code = ch.charCodeAt(0);
      if (code >= 65 && code <= 90) return String.fromCodePoint(0x1d5d4 + (code - 65));
      if (code >= 97 && code <= 122) return String.fromCodePoint(0x1d5ee + (code - 97));
      if (code >= 48 && code <= 57) return String.fromCodePoint(0x1d7ec + (code - 48));
      return ch;
    })
    .join('');
}

export function badge(label: string): string {
  return `[ ${toSmallCaps(label)} ]`;
}

export function heading(icon: string, title: string): string {
  return `${icon} ${toBoldSans(title)}`;
}

export function sectionLabel(title: string): string {
  return `${GLYPHS.anchor} **${toSmallCaps(title)}**`;
}

export function subtext(line: string): string {
  return `-# ${line}`;
}

export function createThemeEmbed(
  tone: keyof typeof THEME_COLORS,
  title: string,
  icon: string = GLYPHS.anchor,
): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(THEME_COLORS[tone])
    .setTitle(heading(icon, title))
    .setTimestamp();
}

export function progressBar(ratio: number, length: number = 12): string {
  const clamped = Math.min(1, Math.max(0, ratio));
  const filled = Math.round(clamped * length);
  return `${'▰'.repeat(filled)}${'▱'.repeat(length - filled)}`;
}

export interface PublicEmbedVisuals {
  actorUsername: string;
  actorAvatarUrl: string;
  guildIconUrl?: string | null;
  gifUrl?: string | null;
}

export function applyPublicEmbedVisuals(
  embed: EmbedBuilder,
  visuals?: PublicEmbedVisuals,
): EmbedBuilder {
  if (!visuals) return embed;

  embed.setAuthor({
    name: visuals.actorUsername,
    iconURL: visuals.actorAvatarUrl,
  });
  embed.setThumbnail(visuals.guildIconUrl ?? visuals.actorAvatarUrl);

  const resolvedGif = visuals.gifUrl ?? (process.env.BOT_EMBED_GIF_URL?.trim() || null);
  if (resolvedGif && /^https:\/\//i.test(resolvedGif)) {
    embed.setImage(resolvedGif);
  }
  return embed;
}
