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
  DownloaderStats,
} from '../../domain/entities/downloader.js';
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
      `${GLYPHS.branch} Channel \`「📥」│media・downloader\` & panel tombol unduh akan dibuat di dalamnya.`,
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

export function formatDownloaderPanelMessage(
  guildName: string,
  channelId: string,
  visuals?: PublicEmbedVisuals,
): {
  embeds: EmbedBuilder[];
  components: Array<ActionRowBuilder<ButtonBuilder>>;
} {
  const embed = applyPublicEmbedVisuals(
    createThemeEmbed('info', 'Media Downloader', GLYPHS.anchor).setDescription(
      [
        `${badge(guildName)} ${badge('spotify')} ${badge('youtube')} ${badge('tiktok')} ${badge('instagram')}`,
        '',
        sectionLabel('cara pakai'),
        `${GLYPHS.pointer} Klik tombol **Download Media** di bawah lalu tempel link atau ketik judul lagu.`,
        `${GLYPHS.branch} Atau jalankan \`/download query:<link atau judul lagu>\` langsung di <#${channelId}>.`,
        '',
        GLYPHS.divider,
        sectionLabel('didukung'),
        `${GLYPHS.branch} **Audio + Lirik** ${GLYPHS.dot} Link Spotify Track, YouTube, atau \`Judul - Artis\``,
        `${GLYPHS.branch} **Social Media** ${GLYPHS.dot} Video, Foto & Stats TikTok / Instagram`,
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
          .setCustomId('dl:open')
          .setLabel('Download Media')
          .setEmoji('📥')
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
