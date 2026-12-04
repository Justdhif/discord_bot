import {
  ActionRowBuilder,
  type EmbedBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';
import type { AppUseCases } from '../commands/command-types.js';
import {
  AM_SEND_LINK_BTN_ID,
  AM_VERIFY_LINK_BTN_ID,
  formatAmPremiumResultEmbed,
} from '../formatters/am-premium.formatter.js';
import type { ExtractedModalData } from './manage-hub-handler.js';

export const AM_PREFIX = 'amprem:';
export const AM_SEND_LINK_MODAL_ID = 'amprem:m:send-link';
export const AM_VERIFY_LINK_MODAL_ID = 'amprem:m:verify-link';

export function isAmPremiumModalTrigger(customId: string): boolean {
  return customId === AM_SEND_LINK_BTN_ID || customId === AM_VERIFY_LINK_BTN_ID;
}

export function buildAmPremiumModal(customId: string): ModalBuilder {
  if (customId === AM_SEND_LINK_BTN_ID) {
    return new ModalBuilder()
      .setCustomId(AM_SEND_LINK_MODAL_ID)
      .setTitle('Kirim Link Aktivasi AM Premium')
      .addComponents(
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('email')
            .setLabel('Email Akun Alight Motion')
            .setStyle(TextInputStyle.Short)
            .setPlaceholder('contoh@gmail.com')
            .setRequired(true)
            .setMaxLength(254),
        ),
      );
  }

  return new ModalBuilder()
    .setCustomId(AM_VERIFY_LINK_MODAL_ID)
    .setTitle('Verifikasi Link AM Premium')
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId('link')
          .setLabel('Link Verifikasi / Magic Link / oobCode')
          .setStyle(TextInputStyle.Paragraph)
          .setPlaceholder('Tempel link dari email Alight Motion di sini')
          .setRequired(true)
          .setMaxLength(1000),
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId('email')
          .setLabel('Email Akun (opsional jika sudah kirim link)')
          .setStyle(TextInputStyle.Short)
          .setPlaceholder('contoh@gmail.com')
          .setRequired(false)
          .setMaxLength(254),
      ),
    );
}

export async function handleAmPremiumModalSubmit(params: {
  customId: string;
  data: ExtractedModalData;
  useCases: AppUseCases;
}): Promise<{ embeds: EmbedBuilder[] }> {
  if (params.customId === AM_SEND_LINK_MODAL_ID) {
    const email = params.data.text.email ?? '';
    const result = await params.useCases.manageAmPremium.sendLink(email);
    return {
      embeds: [
        formatAmPremiumResultEmbed({
          title: 'Link Sent',
          badgeLabel: 'send-link',
          message: result.message,
          hint: 'Cek inbox/spam email kamu, lalu klik tombol Verifikasi Link.',
        }),
      ],
    };
  }

  const link = params.data.text.link ?? '';
  const email = params.data.text.email;
  const result = await params.useCases.manageAmPremium.verifyLink(link, email);
  return {
    embeds: [
      formatAmPremiumResultEmbed({
        title: result.isPremium ? 'AM Premium Activated' : 'Link Verified',
        badgeLabel: result.isPremium ? 'pro vip' : 'verified',
        message: result.message,
        hint: 'Silakan login ulang di aplikasi Alight Motion untuk melihat status Pro.',
      }),
    ],
  };
}
