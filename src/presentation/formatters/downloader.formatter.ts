import {
  ActionRowBuilder,
  ButtonBuilder,
  ChannelSelectMenuBuilder,
  ChannelType,
  type APIActionRowComponent,
  type APIButtonComponent,
  type APIEmbed,
  EmbedBuilder,
} from 'discord.js';
import type {
  DownloadedMediaResult,
  DownloaderChannelScope,
  DownloaderMessageSnapshot,
  DownloaderStats,
} from '../../domain/entities/downloader.js';
import { ValidationError } from '../../domain/errors/domain-error.js';
import {
  applyPublicEmbedVisuals,
  badge,
  createThemeEmbed,
  GLYPHS,
  type PublicEmbedVisuals,
  sectionLabel,
  subtext,
} from '../theme/bot-theme.js';
import {
  createInteractiveButton,
  createLinkButton,
} from '../theme/button-theme.js';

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
        createInteractiveButton(`dl:sg:${ownerId}:${selectedCategoryId ?? 'new'}`, '📥'),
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
    buttonEmoji: string;
    customId: string;
  }
> = {
  spotify: {
    title: 'Spotify Music Downloader',
    badges: ['spotify', 'lyrics'],
    commandHint: '`/play query:<link lagu spotify>`',
    buttonEmoji: '🎵',
    customId: 'dl:open:spotify',
  },
  tiktok: {
    title: 'TikTok Downloader',
    badges: ['tiktok', 'video'],
    commandHint: '`/tiktok url:<link tiktok>`',
    buttonEmoji: '🎬',
    customId: 'dl:open:tiktok',
  },
  instagram: {
    title: 'Instagram Downloader',
    badges: ['instagram', 'reels'],
    commandHint: '`/instagram url:<link post/reel/tv>`',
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
    ...(meta ? meta.badges : ['spotify', 'tiktok', 'instagram']).map((item) => badge(item)),
  ].join(' ');
  const commandHint = meta
    ? meta.commandHint
    : '`/download query:<link media>`';

  const embed = applyPublicEmbedVisuals(
    createThemeEmbed('info', meta?.title ?? 'Media Downloader', GLYPHS.anchor).setDescription(
      [
        badgeRow,
        '',
        sectionLabel('cara pakai'),
        `${GLYPHS.pointer} Klik tombol di bawah lalu tempel link sesuai channel ini.`,
        `${GLYPHS.branch} Atau jalankan ${commandHint} langsung di <#${channelId}>.`,
      ].join('\n'),
    ),
    visuals,
  );

  return {
    embeds: [embed],
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        createInteractiveButton(
          meta?.customId ?? 'dl:open',
          meta?.buttonEmoji ?? '📥',
        ),
      ),
    ],
  };
}

export function buildDownloaderLyricsCustomId(
  action: 'lyrics' | 'back' | 'copy',
  title: string,
  artist: string | null,
): string {
  const cleanTitle = title.replace(/\|/g, ' ').replace(/\s+/g, ' ').trim();
  const cleanArtist = (artist ?? '').replace(/\|/g, ' ').replace(/\s+/g, ' ').trim();
  const payload = cleanArtist ? `${cleanTitle}|${cleanArtist}` : cleanTitle;
  const prefix = action === 'back' ? 'dl:b:' : action === 'copy' ? 'dl:c:' : 'dl:l:';
  return `${prefix}${payload}`.slice(0, 100);
}

function truncateLyrics(lyrics: string, maxLength = 4000): string {
  return lyrics.length > maxLength ? `${lyrics.slice(0, maxLength - 1).trimEnd()}…` : lyrics;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isButtonComponent(value: unknown): value is APIButtonComponent {
  return (
    isRecord(value) &&
    value.type === 2 &&
    typeof value.style === 'number' &&
    (typeof value.url === 'string' || typeof value.custom_id === 'string')
  );
}

function isButtonActionRow(
  value: unknown,
): value is APIActionRowComponent<APIButtonComponent> {
  return (
    isRecord(value) &&
    value.type === 1 &&
    Array.isArray(value.components) &&
    value.components.every(isButtonComponent)
  );
}

export function restoreDownloaderMessageSnapshot(snapshot: DownloaderMessageSnapshot): {
  content: string | null;
  embeds: EmbedBuilder[];
  components: Array<ActionRowBuilder<ButtonBuilder>>;
  attachments: DownloaderMessageSnapshot['attachments'];
} {
  if (
    (snapshot.content !== null && typeof snapshot.content !== 'string') ||
    !Array.isArray(snapshot.embeds) ||
    !Array.isArray(snapshot.components) ||
    !Array.isArray(snapshot.attachments)
  ) {
    throw new ValidationError('Snapshot pesan downloader tidak valid atau sudah kedaluwarsa.');
  }
  const embeds = snapshot.embeds.map((embed) => {
    if (!isRecord(embed)) {
      throw new ValidationError('Snapshot embed downloader tidak valid.');
    }
    return EmbedBuilder.from(embed as APIEmbed);
  });
  const components = snapshot.components.map((component) => {
    if (!isButtonActionRow(component)) {
      throw new ValidationError('Snapshot tombol downloader tidak valid.');
    }
    return ActionRowBuilder.from<ButtonBuilder>(component);
  });
  if (
    !snapshot.attachments.every(
      (attachment) =>
        isRecord(attachment) &&
        typeof attachment.id === 'string' &&
        typeof attachment.filename === 'string' &&
        (attachment.description === undefined ||
          attachment.description === null ||
          typeof attachment.description === 'string'),
    )
  ) {
    throw new ValidationError('Snapshot lampiran downloader tidak valid.');
  }
  return { content: snapshot.content, embeds, components, attachments: snapshot.attachments };
}

export function formatDownloaderLyricsMessage(
  title: string,
  artist: string | null,
  lyrics: string | null,
): {
  embeds: EmbedBuilder[];
  components: Array<ActionRowBuilder<ButtonBuilder>>;
} {
  const track = `**${title}**${artist ? ` — ${artist}` : ''}`;
  const description = lyrics
    ? `${track}\n\n${truncateLyrics(lyrics, 4096 - track.length - 2)}`
    : `${track}\n\n${subtext('Lirik belum ditemukan untuk lagu ini.')}`;
  const embed = createThemeEmbed('info', 'Lirik Lagu', GLYPHS.anchor).setDescription(description);
  return {
    embeds: [embed],
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        createInteractiveButton(
          buildDownloaderLyricsCustomId('back', title, artist),
          '↩️',
        ),
        createInteractiveButton(
          buildDownloaderLyricsCustomId('copy', title, artist),
          '📋',
        ),
      ),
    ],
  };
}

export function formatDownloaderLyricsCopyMessage(
  title: string,
  lyrics: string | null,
): EmbedBuilder {
  return createThemeEmbed('info', 'Lirik Siap Disalin', GLYPHS.anchor)
    .setDescription(
      lyrics ? truncateLyrics(lyrics) : 'Lirik belum ditemukan untuk lagu ini.',
    )
    .setFooter({ text: `Pilih teks lirik untuk menyalinnya · ${title}` });
}

export function addAttachmentDownloadButton(
  components: Array<ActionRowBuilder<ButtonBuilder>>,
  url: string,
  label: string,
): Array<ActionRowBuilder<ButtonBuilder>> {
  const existingButtons = components.flatMap((row) => row.components);
  return [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      createLinkButton(url, label),
      ...existingButtons,
    ),
  ];
}

export function formatDownloadedMediaMessage(
  result: DownloadedMediaResult,
  visuals?: PublicEmbedVisuals,
): {
  embeds: EmbedBuilder[];
  components: Array<ActionRowBuilder<ButtonBuilder>>;
  files: Array<{ name: string; data: Uint8Array; contentType: string }>;
  attachmentDownloadLabel: string | null;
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

  const validDownloads = result.downloads
    .filter((item) => /^https?:\/\//i.test(item.url) && item.url.length <= 512)
    .slice(0, 3);
  const attachmentDownloadLabel =
    result.attachedFile && validDownloads.length === 0
      ? `Download ${result.downloads[0]?.quality || result.downloads[0]?.type || 'File'}`.slice(
          0,
          80,
        )
      : null;

  if (!result.attachedFile) {
    lines.push(
      '',
      subtext(
        validDownloads.length > 0
          ? 'File melebihi batas upload Discord / Netlify atau host sumber terlalu lambat — silakan unduh lewat tombol di bawah.'
          : 'File melebihi batas upload Discord / Netlify dan tautan unduh langsung terlalu panjang untuk tombol Discord.',
      ),
    );
  }

  const embed = applyPublicEmbedVisuals(
    createThemeEmbed('success', 'Download Ready', GLYPHS.spark).setDescription(lines.join('\n')),
    visuals,
  );
  if (result.thumbnail) {
    embed.setThumbnail(result.thumbnail);
  }

  const actionButtons: ButtonBuilder[] = validDownloads.map((item, idx) =>
    createLinkButton(
      item.url,
      `Download ${item.quality || item.type || `#${idx + 1}`}`.slice(0, 80),
    ),
  );
  if (result.lyrics || result.mediaKind === 'audio') {
    actionButtons.push(
      createInteractiveButton(
        buildDownloaderLyricsCustomId('lyrics', result.title, result.artist),
        '📝',
      ),
    );
  }

  return {
    embeds: [embed],
    components: actionButtons.length > 0 ? [new ActionRowBuilder<ButtonBuilder>().addComponents(...actionButtons)] : [],
    files,
    attachmentDownloadLabel,
  };
}
