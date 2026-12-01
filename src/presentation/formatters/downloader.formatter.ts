import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelSelectMenuBuilder,
  ChannelType,
  type EmbedBuilder,
} from 'discord.js';
import type { DownloadedMediaResult } from '../../domain/entities/downloader.js';
import {
  applyPublicEmbedVisuals,
  badge,
  createThemeEmbed,
  GLYPHS,
  type PublicEmbedVisuals,
  sectionLabel,
  subtext,
} from '../theme/bot-theme.js';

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
        `${badge(guildName)} ${badge('spotify')} ${badge('tiktok')} ${badge('instagram')}`,
        '',
        sectionLabel('cara pakai'),
        `${GLYPHS.pointer} Klik tombol **Download Media** di bawah lalu tempel link lagu/video Anda.`,
        `${GLYPHS.branch} Atau jalankan \`/download url:<link>\` langsung di <#${channelId}>.`,
        '',
        GLYPHS.divider,
        sectionLabel('platform didukung'),
        `${GLYPHS.branch} **Spotify Track** ${GLYPHS.dot} \`open.spotify.com/track/...\``,
        `${GLYPHS.branch} **TikTok & Instagram** ${GLYPHS.dot} Video, Reel, Post, Slide`,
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
  const authorLine = result.artist ? ` — **${result.artist}**` : '';
  const metaParts = [`**Sumber:** \`${result.provider}\``];
  if (result.album) metaParts.push(`**Album:** \`${result.album}\``);

  const lines = [
    `${badge(result.platform)} ${badge(result.mediaKind)}`,
    '',
    `${GLYPHS.pointer} **${result.title}**${authorLine}`,
    `${GLYPHS.branch} ${metaParts.join(` ${GLYPHS.dot} `)}`,
    `${GLYPHS.branch} **Tautan:** [Lihat Sumber Asli](${result.canonicalUrl})`,
  ];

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

  const components =
    linkButtons.length > 0
      ? [new ActionRowBuilder<ButtonBuilder>().addComponents(...linkButtons)]
      : [];

  return {
    embeds: [embed],
    components,
    files: result.attachedFile ? [result.attachedFile] : [],
  };
}
