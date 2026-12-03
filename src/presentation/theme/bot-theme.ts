import {
  AttachmentBuilder,
  type ChatInputCommandInteraction,
  EmbedBuilder,
} from 'discord.js';
import { sanitizeSingleEmoji } from '../../application/validation/channel-naming.js';
import {
  BOT_BANNER_VIDEO_NAME,
  loadBotBannerVideo,
} from '../helpers/bot-banner-video.js';

export const THEME_COLORS = {
  surface: 0x2b2d31,
  info: 0x38bdf8,
  success: 0x22c55e,
  warning: 0xf59e0b,
  danger: 0xef4444,
} as const;

export const DEFAULT_EMBED_BANNER_GIF_URL =
  'https://raw.githubusercontent.com/Justdhif/discord_bot/main/public/banners/embed-banner.gif';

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

export interface RoleVisualSource {
  id: string;
  name: string;
  position: number;
  color: number;
  icon?: string | null;
  unicodeEmoji?: string | null;
}

export interface PublicEmbedVisuals {
  actorId?: string;
  actorUsername: string;
  actorAvatarUrl?: string;
  roleIconUrl?: string | null;
  roleColorHex?: number | null;
  guildIconUrl?: string | null;
  bannerVideo?: Uint8Array;
}

const DEFAULT_ROLE_EMOJI = '⚪';

export function emojiToTwemojiUrl(emoji: string): string {
  const rawPoints = [...emoji].map((ch) => ch.codePointAt(0)).filter((cp): cp is number => cp !== undefined);
  const hasZwj = rawPoints.includes(0x200d);
  const normalized = hasZwj ? rawPoints : rawPoints.filter((cp) => cp !== 0xfe0f);
  const hex = normalized.map((cp) => cp.toString(16)).join('-');
  return `https://cdn.jsdelivr.net/gh/twitter/twemoji@14.0.2/assets/72x72/${hex}.png`;
}

export const DEFAULT_ROLE_ICON_URL = emojiToTwemojiUrl(DEFAULT_ROLE_EMOJI);
export function resolveMemberRoleVisuals(
  roles: readonly RoleVisualSource[],
  guildId: string,
): { roleIconUrl: string; roleColorHex: number | null } {
  const sorted = roles
    .filter((r) => r.id !== guildId)
    .slice()
    .sort((a, b) => b.position - a.position || b.id.localeCompare(a.id));

  const colorRole = sorted.find((r) => r.color > 0);
  const roleColorHex = colorRole ? colorRole.color : null;

  for (const role of sorted) {
    if (role.icon) {
      return {
        roleIconUrl: `https://cdn.discordapp.com/role-icons/${role.id}/${role.icon}.png?size=128`,
        roleColorHex,
      };
    }
    const unicodeIcon = sanitizeSingleEmoji(role.unicodeEmoji) ?? sanitizeSingleEmoji(role.name);
    if (unicodeIcon) {
      return {
        roleIconUrl: emojiToTwemojiUrl(unicodeIcon),
        roleColorHex,
      };
    }
  }

  return {
    roleIconUrl: DEFAULT_ROLE_ICON_URL,
    roleColorHex,
  };
}

export async function buildGatewayPublicVisuals(
  interaction: Pick<ChatInputCommandInteraction, 'guild' | 'guildId' | 'user' | 'member'>,
): Promise<PublicEmbedVisuals> {
  const guild = interaction.guild;
  const member =
    interaction.member ??
    guild?.members.cache.get(interaction.user.id) ??
    (guild ? await guild.members.fetch(interaction.user.id).catch(() => null) : null);

  const memberRoleIds = new Set(
    member
      ? Array.isArray(member.roles)
        ? member.roles
        : member.roles.cache.keys()
      : [],
  );
  const memberRoles: RoleVisualSource[] = guild
    ? guild.roles.cache
        .filter((role) => memberRoleIds.has(role.id))
        .map((r) => ({
          id: r.id,
          name: r.name,
          position: r.position,
          color: r.color,
          icon: r.icon,
          unicodeEmoji: r.unicodeEmoji,
        }))
    : [];

  const { roleIconUrl, roleColorHex } = resolveMemberRoleVisuals(
    memberRoles,
    interaction.guildId ?? '',
  );

  return {
    actorId: interaction.user.id,
    actorUsername: interaction.user.username,
    actorAvatarUrl: interaction.user.displayAvatarURL({ size: 256 }),
    roleIconUrl,
    roleColorHex,
    guildIconUrl: guild?.iconURL({ size: 256 }) ?? null,
    bannerVideo: await loadBotBannerVideo(),
  };
}

export function getGatewayBannerVideoFiles(visuals?: PublicEmbedVisuals): AttachmentBuilder[] {
  if (!visuals?.bannerVideo) return [];
  return [
    new AttachmentBuilder(Buffer.from(visuals.bannerVideo), {
      name: BOT_BANNER_VIDEO_NAME,
    }),
  ];
}

export function getHttpBannerVideoFiles(
  visuals?: PublicEmbedVisuals,
): Array<{ name: string; data: Uint8Array; contentType: string }> {
  if (!visuals?.bannerVideo) return [];
  return [
    {
      name: BOT_BANNER_VIDEO_NAME,
      data: visuals.bannerVideo,
      contentType: 'video/mp4',
    },
  ];
}

export function applyPublicEmbedVisuals(
  embed: EmbedBuilder,
  visuals?: PublicEmbedVisuals,
  options: { includeBanner?: boolean } = {},
): EmbedBuilder {
  if (!visuals) return embed;

  embed.setAuthor({
    name: visuals.actorUsername,
    ...(visuals.actorAvatarUrl ? { iconURL: visuals.actorAvatarUrl } : {}),
  });

  if (visuals.roleColorHex && visuals.roleColorHex > 0) {
    embed.setColor(visuals.roleColorHex);
  }

  if (visuals.actorId) {
    const currentDesc = embed.data.description ?? '';
    if (!currentDesc.includes(`<@${visuals.actorId}>`)) {
      const actorLine = subtext(`Diminta oleh <@${visuals.actorId}>`);
      embed.setDescription(currentDesc ? `${currentDesc}\n${actorLine}` : actorLine);
    }
  }

  const rightThumbnail = visuals.guildIconUrl ?? visuals.actorAvatarUrl;
  if (rightThumbnail) {
    embed.setThumbnail(rightThumbnail);
  }

  const siteUrl = process.env.URL?.trim();
  const bannerUrl =
    siteUrl && /^https:\/\//i.test(siteUrl)
      ? `${siteUrl.replace(/\/$/, '')}/banners/embed-banner.gif`
      : DEFAULT_EMBED_BANNER_GIF_URL;
  if (options.includeBanner !== false) embed.setImage(bannerUrl);

  return embed;
}
