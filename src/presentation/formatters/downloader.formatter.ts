import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelSelectMenuBuilder,
  ChannelType,
  type EmbedBuilder,
} from 'discord.js';
import type {
  DownloadedMediaResult,
  DownloaderChannelScope,
  DownloaderSearchTrack,
  DownloaderStats,
} from '../../domain/entities/downloader.js';
import type { DownloaderResolveResult } from '../../application/use-cases/manage-downloader.use-case.js';
import {
  applyPublicEmbedVisuals,
  badge,
  createThemeEmbed,
  GLYPHS,
  type PublicEmbedVisuals,
  sectionLabel,
  subtext,
} from '../theme/bot-theme.js';

const MAX_INLINE_LYRICS_CHARS = 2200;

function formatCompactCount(value: number | undefined): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
  return String(Math.round(value));
}

function formatDurationLabel(seconds: number | null): string | null {
  if (!seconds || seconds <= 0) return null;
  const mins = Math.floor(seconds / 60);
  const secs = Math.round(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function formatStatsLine(stats: DownloaderStats | null): string | null {
  if (!stats) return null;
  const parts: string[] = [];
  const likes = formatCompactCount(stats.likes);
  const views = formatCompactCount(stats.views);
  const comments = formatCompactCount(stats.comments);
  const shares = formatCompactCount(stats.shares);
  const saves = formatCompactCount(stats.saves);

  if (views) parts.push(`👁️ \`${views}\``);
  if (likes) parts.push(`❤️ \`${likes}\``);
  if (comments) parts.push(`💬 \`${comments}\``);
  if (shares) parts.push(`🔁 \`${shares}\``);
  if (saves) parts.push(`🔖 \`${saves}\``);
  return parts.length > 0 ? parts.join(` ${GLYPHS.dot} `) : null;
}

export function formatDownloaderSetupBuilderMessage(
  guildName: string,
  ownerId: string,
  selectedCategoryId: string | null = null,
): {
  embeds: EmbedBuilder[];
  components: Array<ActionRowBuilder<ChannelSelectMenuBuilder | ButtonBuilder>>;
} {
  const categoryLabel = selectedCategoryId
    ? `<#${selectedCategoryId}>`
    : '`Buat category MEDIA DOWNLOADER baru`';

  const embed = createThemeEmbed('info', 'Media Downloader Setup', GLYPHS.anchor).setDescription(
    [
      `${badge(guildName)} ${badge('downloader')}`,
      '',
      sectionLabel('target penempatan'),
      `${GLYPHS.pointer} **Category:** ${categoryLabel}`,
      `${GLYPHS.branch} Channel **Spotify** (\`/play\`), **TikTok** (\`/tiktok\`), dan **Instagram** (\`/instagram\`) otomatis dibuat di dalamnya.`,
      '',
      subtext('Pilih category yang ada di dropdown, atau klik tombol untuk membuat category terpisah baru.'),
    ].join('\n'),
  );

  const select = new ChannelSelectMenuBuilder()
    .setCustomId(`dl:sc:${ownerId}`)
    .setPlaceholder('Pilih category tujuan (opsional)...')
    .addChannelTypes(ChannelType.GuildCategory)
    .setMinValues(0)
    .setMaxValues(1);
  if (selectedCategoryId) {
    select.setDefaultChannels(selectedCategoryId);
  }

  return {
    embeds: [embed],
    components: [
      new ActionRowBuilder<ChannelSelectMenuBuilder>().addComponents(select),
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`dl:sg:${ownerId}:${selectedCategoryId ?? 'new'}`)
          .setLabel(selectedCategoryId ? 'Pasang di Category Terpilih' : 'Buat Category Baru & Setup')
          .setEmoji('📥')
          .setStyle(ButtonStyle.Primary),
      ),
    ],
  };
}

const PANEL_SCOPE_META: Record<
  DownloaderChannelScope,
  {
    title: string;
    badges: string[];
    commandHint: string;
    featureLine: string;
    buttonLabel: string;
    buttonEmoji: string;
    customId: string;
  }
> = {
  spotify: {
    title: 'Spotify & Music Downloader',
    badges: ['spotify', 'youtube', 'lyrics'],
    commandHint: '`/play query:<link spotify/youtube atau judul lagu>`',
    featureLine: `${GLYPHS.branch} **Audio + Lirik** ${GLYPHS.dot} Link Spotify Track, YouTube, atau \`Judul - Artis\``,
    buttonLabel: 'Play / Download Musik',
    buttonEmoji: '🎵',
    customId: 'dl:open:spotify',
  },
  tiktok: {
    title: 'TikTok Downloader',
    badges: ['tiktok', 'video'],
    commandHint: '`/tiktok url:<link tiktok>`',
    featureLine: `${GLYPHS.branch} **Video & Foto** ${GLYPHS.dot} Video tanpa watermark, foto & statistik kreator`,
    buttonLabel: 'Download TikTok',
    buttonEmoji: '🎬',
    customId: 'dl:open:tiktok',
  },
  instagram: {
    title: 'Instagram Downloader',
    badges: ['instagram', 'reels'],
    commandHint: '`/instagram url:<link post/reel/tv>`',
    featureLine: `${GLYPHS.branch} **Post / Reel / TV** ${GLYPHS.dot} Unduh media Instagram beserta caption & stats`,
    buttonLabel: 'Download Instagram',
    buttonEmoji: '📸',
    customId: 'dl:open:instagram',
  },
};

export function formatDownloaderPanelMessage(
  guildName: string,
  channelId: string,
  visuals?: PublicEmbedVisuals,
  scope?: DownloaderChannelScope,
): {
  embeds: EmbedBuilder[];
  components: Array<ActionRowBuilder<ButtonBuilder>>;
} {
  const meta = scope ? PANEL_SCOPE_META[scope] : null;
  const badgeRow = [
    badge(guildName),
    ...(meta ? meta.badges : ['spotify', 'youtube', 'tiktok', 'instagram']).map((item) => badge(item)),
  ].join(' ');
  const commandHint = meta
    ? meta.commandHint
    : '`/download query:<link atau judul lagu>`';
  const supportedLines = meta
    ? [meta.featureLine]
    : [
        `${GLYPHS.branch} **Audio + Lirik** ${GLYPHS.dot} Link Spotify Track, YouTube, atau \`Judul - Artis\``,
        `${GLYPHS.branch} **Social Media** ${GLYPHS.dot} Video, Foto & Stats TikTok / Instagram`,
      ];

  const embed = applyPublicEmbedVisuals(
    createThemeEmbed('info', meta?.title ?? 'Media Downloader', GLYPHS.anchor).setDescription(
      [
        badgeRow,
        '',
        sectionLabel('cara pakai'),
        `${GLYPHS.pointer} Klik tombol di bawah lalu tempel ${scope ? 'link/judul sesuai channel ini' : 'link atau ketik judul lagu'}.`,
        `${GLYPHS.branch} Atau jalankan ${commandHint} langsung di <#${channelId}>.`,
        '',
        GLYPHS.divider,
        sectionLabel('didukung'),
        ...supportedLines,
        '',
        subtext('File <= 9.5 MB otomatis dilampirkan; file lebih besar dikirim via tombol tautan.'),
      ].join('\n'),
    ),
    visuals,
  );

  return {
    embeds: [embed],
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(meta?.customId ?? 'dl:open')
          .setLabel(meta?.buttonLabel ?? 'Download Media')
          .setEmoji(meta?.buttonEmoji ?? '📥')
          .setStyle(ButtonStyle.Primary),
      ),
    ],
  };
}

export function formatDownloadedMediaMessage(
  result: DownloadedMediaResult,
  visuals?: PublicEmbedVisuals,
): {
  embeds: EmbedBuilder[];
  components: Array<ActionRowBuilder<ButtonBuilder>>;
  files: Array<{ name: string; data: Uint8Array; contentType: string }>;
} {
  const badges = [badge(result.platform), badge(result.mediaKind)];
  if (result.lyrics) badges.push(badge('lyrics'));

  const creatorLabel =
    result.authorProfile?.username && result.artist
      ? `${result.artist} (@${result.authorProfile.username.replace(/^@/, '')})`
      : result.artist;
  const authorLine = creatorLabel ? ` — **${creatorLabel}**` : '';

  const detailParts = [`**Sumber:** \`${result.provider}\``];
  const durationLabel = formatDurationLabel(result.durationSec);
  if (durationLabel) detailParts.push(`**Durasi:** \`${durationLabel}\``);
  if (result.album) detailParts.push(`**Album:** \`${result.album}\``);
  if (result.mediaCount > 1 && result.mediaKind !== 'audio') {
    detailParts.push(`**Media:** \`${result.mediaCount} item\``);
  }

  const lines = [
    badges.join(' '),
    '',
    `${GLYPHS.pointer} **${result.title}**${authorLine}`,
    `${GLYPHS.branch} ${detailParts.join(` ${GLYPHS.dot} `)}`,
  ];

  if (/^https?:\/\//i.test(result.canonicalUrl)) {
    lines.push(`${GLYPHS.branch} **Tautan:** [Lihat Sumber Asli](${result.canonicalUrl})`);
  }

  const statsLine = formatStatsLine(result.stats);
  if (statsLine) {
    lines.push(`${GLYPHS.branch} ${statsLine}`);
  }

  if (result.caption && result.caption.toLowerCase() !== result.title.toLowerCase()) {
    const cleanCaption =
      result.caption.length > 220 ? `${result.caption.slice(0, 219).trimEnd()}…` : result.caption;
    lines.push('', `> ${cleanCaption.replace(/\n+/g, ' ')}`);
  }

  const files: Array<{ name: string; data: Uint8Array; contentType: string }> = [];
  if (result.attachedFile) {
    files.push(result.attachedFile);
  }

  if (result.lyrics) {
    lines.push('', GLYPHS.divider, sectionLabel('lirik'));
    if (result.lyrics.length <= MAX_INLINE_LYRICS_CHARS) {
      lines.push(result.lyrics);
    } else {
      const cut = result.lyrics.slice(0, MAX_INLINE_LYRICS_CHARS);
      const lastBreak = cut.lastIndexOf('\n');
      const preview = (lastBreak > 1200 ? cut.slice(0, lastBreak) : cut).trimEnd();
      lines.push(`${preview}\n…`);
      files.push({
        name: 'lyrics.txt',
        data: new TextEncoder().encode(
          `${result.title}${result.artist ? ` — ${result.artist}` : ''}\n\n${result.lyrics}`,
        ),
        contentType: 'text/plain; charset=utf-8',
      });
    }
  }

  if (!result.attachedFile) {
    lines.push('', subtext('File melebihi 9.5 MB atau host sumber memblokir fetch langsung — gunakan tombol unduh di bawah.'));
  }

  const embed = applyPublicEmbedVisuals(
    createThemeEmbed('success', 'Download Ready', GLYPHS.spark).setDescription(lines.join('\n')),
    visuals,
  );
  if (result.thumbnail) {
    embed.setThumbnail(result.thumbnail);
  }

  const linkButtons = result.downloads.slice(0, 3).map((item, idx) =>
    new ButtonBuilder()
      .setStyle(ButtonStyle.Link)
      .setURL(item.url)
      .setLabel(`Download ${item.quality || item.type || `#${idx + 1}`}`.slice(0, 80)),
  );

  return {
    embeds: [embed],
    components: linkButtons.length > 0 ? [new ActionRowBuilder<ButtonBuilder>().addComponents(...linkButtons)] : [],
    files,
  };
}

const NUMBER_EMOJIS = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣'] as const;

export function formatDownloaderSearchResultsMessage(
  guildName: string,
  query: string,
  tracks: DownloaderSearchTrack[],
  visuals?: PublicEmbedVisuals,
): {
  embeds: EmbedBuilder[];
  components: Array<ActionRowBuilder<ButtonBuilder>>;
  files: Array<{ name: string; data: Uint8Array; contentType: string }>;
} {
  const limited = tracks.slice(0, 5);
  const trackLines = limited.map((track, idx) => {
    const emoji = NUMBER_EMOJIS[idx] ?? `${idx + 1}.`;
    const dur = formatDurationLabel(track.durationSec);
    const meta = [track.artist, dur ? `\`${dur}\`` : null].filter(Boolean).join(` ${GLYPHS.dot} `);
    return `${emoji} **${track.title}**\n${GLYPHS.branch} ${meta}`;
  });

  const embed = applyPublicEmbedVisuals(
    createThemeEmbed('info', 'Hasil Pencarian Lagu', GLYPHS.pointer).setDescription(
      [
        `${badge(guildName)} ${badge('search')} ${badge('spotify')}`,
        '',
        `${GLYPHS.pointer} **Kata Kunci:** \`${query}\``,
        '',
        GLYPHS.divider,
        sectionLabel(`pilih lagu (1–${limited.length})`),
        ...trackLines,
        '',
        subtext(`Klik tombol angka 1–${limited.length} di bawah untuk melihat detail & mengunduh lagu.`),
      ].join('\n'),
    ),
    visuals,
  );
  if (limited[0]?.thumbnail) {
    embed.setThumbnail(limited[0].thumbnail);
  }

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    ...limited.map((track, idx) => {
      const token = `${track.title} ${track.artist}`.replace(/\s+/g, ' ').trim().slice(0, 90);
      return new ButtonBuilder()
        .setCustomId(`dl:p:${idx}:${token}`)
        .setEmoji(NUMBER_EMOJIS[idx]!)
        .setStyle(ButtonStyle.Secondary);
    }),
  );

  return {
    embeds: [embed],
    components: [row],
    files: [],
  };
}

export function formatDownloaderResolvedMessage(
  guildName: string,
  resolved: DownloaderResolveResult,
  visuals?: PublicEmbedVisuals,
): {
  embeds: EmbedBuilder[];
  components: Array<ActionRowBuilder<ButtonBuilder>>;
  files: Array<{ name: string; data: Uint8Array; contentType: string }>;
} {
  if (resolved.kind === 'search') {
    return formatDownloaderSearchResultsMessage(guildName, resolved.query, resolved.tracks, visuals);
  }
  return formatDownloadedMediaMessage(resolved.media, visuals);
}
