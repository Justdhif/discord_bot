import type { EmbedBuilder } from 'discord.js';
import {
  createThemeEmbed,
  GLYPHS,
  subtext,
} from '../theme/bot-theme.js';

export function formatMessageSentEmbed(channelId: string): EmbedBuilder {
  return createThemeEmbed('success', 'Message Sent', GLYPHS.check).setDescription(
    [
      `${GLYPHS.pointer} Pesan berhasil dikirim ke <#${channelId}>.`,
      '',
      subtext('Tombol Salin tersedia pada pesan yang dikirim.'),
    ].join('\n'),
  );
}

export function formatCopyableMessageEmbed(content: string): EmbedBuilder {
  return createThemeEmbed('info', 'Pesan Siap Disalin', GLYPHS.anchor)
    .setDescription(content)
    .setFooter({ text: 'Pilih teks pesan untuk menyalinnya.' });
}
