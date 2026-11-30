import type { EmbedBuilder } from 'discord.js';
import type {
  DailyGreetingConfig,
  GreetingSlot,
} from '../../domain/entities/daily-greeting.js';
import {
  badge,
  createThemeEmbed,
  GLYPHS,
  sectionLabel,
  subtext,
} from '../theme/bot-theme.js';

export function getGreetingBannerFileName(slot: GreetingSlot): string {
  return slot === 'morning' ? 'morning-banner.png' : 'night-banner.png';
}

export function formatDailyGreetingMessage(params: {
  slot: GreetingSlot;
  hhmm: string;
  timezone: string;
  guildName: string;
  bannerFileName: string;
}): {
  content: string;
  embeds: EmbedBuilder[];
} {
  const isMorning = params.slot === 'morning';
  const title = isMorning ? 'Selamat Pagi' : 'Selamat Malam';
  const tone = isMorning ? 'warning' : 'info';
  const slotBadge = isMorning ? 'morning' : 'night';
  const greetingText = isMorning
    ? 'Selamat pagi semuanya! Semoga hari ini dipenuhi semangat, kelancaran aktivitas, dan momen seru bareng di server.'
    : 'Selamat malam semuanya! Waktunya rehat sejenak setelah beraktivitas seharian — selamat beristirahat dan sampai jumpa besok.';
  const closingHint = isMorning
    ? `Jadwal sapaan pagi • ${params.hhmm} (${params.timezone})`
    : `Jadwal sapaan malam • ${params.hhmm} (${params.timezone})`;

  const embed = createThemeEmbed(tone, title, GLYPHS.anchor)
    .setDescription(
      [
        `${badge(params.guildName)} ${badge(slotBadge)}`,
        '',
        greetingText,
        '',
        GLYPHS.divider,
        subtext(closingHint),
      ].join('\n'),
    )
    .setImage(`attachment://${params.bannerFileName}`);

  return {
    content: '@everyone',
    embeds: [embed],
  };
}

export function formatDailyGreetingConfigEmbed(
  guildName: string,
  config: DailyGreetingConfig,
  previewSlot: GreetingSlot | null = null,
): EmbedBuilder {
  const statusLabel = config.enabled ? `${GLYPHS.check} Aktif` : `${GLYPHS.cross} Nonaktif`;
  const channelLabel = config.channelId ? `<#${config.channelId}>` : '`Belum diatur`';
  const previewLine = previewSlot
    ? `\n${GLYPHS.spark} Preview salam **${previewSlot === 'morning' ? 'Pagi' : 'Malam'}** juga telah dikirim ke <#${config.channelId}>.`
    : '';

  return createThemeEmbed(config.enabled ? 'success' : 'surface', 'Daily Greeting Schedule', GLYPHS.anchor)
    .setDescription(
      [
        `${badge(guildName)} ${badge('daily greeting')}`,
        '',
        sectionLabel('konfigurasi'),
        `${GLYPHS.pointer} **Status:** ${statusLabel}`,
        `${GLYPHS.branch} **Channel:** ${channelLabel}`,
        `${GLYPHS.branch} **Salam Pagi:** \`${config.morningTime}\` ${GLYPHS.dot} **Salam Malam:** \`${config.nightTime}\``,
        `${GLYPHS.branch} **Timezone:** \`${config.timezone}\`${previewLine}`,
        '',
        subtext('Pesan otomatis me-mention @everyone beserta banner pagi/malam sesuai jadwal.'),
      ].join('\n'),
    );
}
