import {
  InteractionContextType,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';
import type { BotCommand } from './command-types.js';
import { buildSendMessageModal } from '../helpers/send-message-handler.js';

const sendMessageBuilder = new SlashCommandBuilder()
  .setName('send-message')
  .setDescription('Kirim pesan bot ke channel text pilihan')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .setContexts(InteractionContextType.Guild);

export const sendMessageCommand: BotCommand = {
  name: 'send-message',
  toJSON: () => sendMessageBuilder.toJSON(),
  async execute(interaction) {
    await interaction.showModal(buildSendMessageModal());
  },
};
