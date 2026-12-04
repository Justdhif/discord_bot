import {
  ActionRowBuilder,
  type ButtonBuilder,
  type EmbedBuilder,
} from 'discord.js';
import {
  applyPublicEmbedVisuals,
  badge,
  createThemeEmbed,
  GLYPHS,
  type PublicEmbedVisuals,
  sectionLabel,
  subtext,
} from '../theme/bot-theme.js';
import { createInteractiveButton } from '../theme/button-theme.js';

export const AM_SEND_LINK_BTN_ID = 'amprem:btn:send-link';
export const AM_VERIFY_LINK_BTN_ID = 'amprem:btn:verify-link';

export function formatAmPremiumPanelMessage(
  guildName: string,
  visuals?: PublicEmbedVisuals,
): {
  embeds: [EmbedBuilder];
  components: [ActionRowBuilder<ButtonBuilder>];
} {
  const embed = applyPublicEmbedVisuals(
    createThemeEmbed('info', 'AM Premium Generator', GLYPHS.spark),
    visuals,
  ).setDescription(
    [
      `${badge('alight motion')} ${badge('pro vip')} **${guildName}**`,
      '',
      sectionLabel('tata cara generate'),
      `1. Klik tombol **Kirim Link** lalu masukkan email akun Alight Motion kamu.`,
      `2. Buka kotak masuk email tersebut dan salin **link verifikasi / magic link** yang masuk.`,
      `3. Klik tombol **Verifikasi Link**, tempel link yang disalin (isi email juga jika diminta).`,
      `4. Tunggu konfirmasi bot — status **Pro VIP** akan aktif setelah verifikasi berhasil.`,
      '',
      subtext('Gunakan dua tombol di bawah sesuai urutan langkah.'),
    ].join('\n'),
  );

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    createInteractiveButton(AM_SEND_LINK_BTN_ID, '📩', 'Kirim Link'),
    createInteractiveButton(AM_VERIFY_LINK_BTN_ID, '✅', 'Verifikasi Link'),
  );

  return { embeds: [embed], components: [row] };
}

export function formatAmPremiumResultEmbed(params: {
  title: string;
  badgeLabel: string;
  message: string;
  hint: string;
}): EmbedBuilder {
  return createThemeEmbed('success', params.title, GLYPHS.check).setDescription(
    [
      `${badge('am premium')} ${badge(params.badgeLabel)}`,
      '',
      `${GLYPHS.pointer} ${params.message}`,
      '',
      subtext(params.hint),
    ].join('\n'),
  );
}
