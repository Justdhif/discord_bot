import {
  ChannelSelectMenuBuilder,
  ChannelType,
  LabelBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';
import { assertCommandAllowed, type CommandAccessPolicy } from '../../application/validation/command-access.js';
import { ValidationError } from '../../domain/errors/domain-error.js';
import type { AppUseCases } from '../commands/command-types.js';
import { COMMAND_REQUIRED_PERMISSIONS } from '../commands/command-permissions.js';
import { formatMessageSentEmbed } from '../formatters/send-message.formatter.js';
import type { ExtractedModalData } from './manage-hub-handler.js';

export const SEND_MESSAGE_MODAL_ID = 'sendmsg:submit';
export const SEND_MESSAGE_COPY_ID = 'sendmsg:copy';

export function buildSendMessageModal(): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(SEND_MESSAGE_MODAL_ID)
    .setTitle('Kirim Pesan Bot')
    .addLabelComponents(
      new LabelBuilder()
        .setLabel('Channel tujuan')
        .setChannelSelectMenuComponent(
          new ChannelSelectMenuBuilder()
            .setCustomId('channel')
            .setPlaceholder('Pilih channel text...')
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
            .setRequired(true)
            .setMinValues(1)
            .setMaxValues(1),
        ),
      new LabelBuilder()
        .setLabel('Isi pesan')
        .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId('content')
            .setStyle(TextInputStyle.Paragraph)
            .setPlaceholder('Tulis pesan yang akan dikirim...')
            .setRequired(true)
            .setMaxLength(2000),
        ),
    );
}

export async function handleSendMessageModalSubmit(params: {
  guildId: string;
  actorId: string;
  memberPermissionBits: bigint | null;
  customId: string;
  data: ExtractedModalData;
  policy: CommandAccessPolicy;
  useCases: AppUseCases;
}): Promise<ReturnType<typeof formatMessageSentEmbed>> {
  assertCommandAllowed({
    userId: params.actorId,
    memberPermissionBits: params.memberPermissionBits,
    requiredPermissionBit: COMMAND_REQUIRED_PERMISSIONS['send-message'] ?? null,
    policy: params.policy,
  });
  if (params.customId !== SEND_MESSAGE_MODAL_ID) {
    throw new ValidationError('Form pengiriman pesan tidak dikenali. Jalankan `/send-message` kembali.');
  }

  const channelId = params.data.selects.channel?.[0];
  const content = params.data.text.content;
  if (!channelId || !content) {
    throw new ValidationError('Pilih channel dan isi pesan sebelum mengirim.');
  }

  await params.useCases.sendMessage.send({
    guildId: params.guildId,
    channelId,
    content,
    button: {
      customId: SEND_MESSAGE_COPY_ID,
      label: 'Salin',
      emoji: '📋',
    },
  });
  return formatMessageSentEmbed(channelId);
}
