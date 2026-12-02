import {
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';
import type {
  BotActivityKind,
  BotPresenceStatus,
} from '../../domain/entities/bot-profile.js';
import { formatBotPresenceEmbed } from '../formatters/admin.formatter.js';
import type { BotCommand } from './command-types.js';

const botPresenceBuilder = new SlashCommandBuilder()
  .setName('bot-presence')
  .setDescription('Atur status dan aktivitas yang ditampilkan bot')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
  .setContexts(InteractionContextType.Guild)
  .addStringOption((option) =>
    option
      .setName('status')
      .setDescription('Status online bot (opsional)')
      .addChoices(
        { name: 'Online', value: 'online' },
        { name: 'Idle', value: 'idle' },
        { name: 'Do Not Disturb', value: 'dnd' },
        { name: 'Invisible', value: 'invisible' },
      ),
  )
  .addStringOption((option) =>
    option
      .setName('activity_type')
      .setDescription('Jenis aktivitas (opsional)')
      .addChoices(
        { name: 'Playing', value: 'playing' },
        { name: 'Listening', value: 'listening' },
        { name: 'Watching', value: 'watching' },
        { name: 'Competing', value: 'competing' },
      ),
  )
  .addStringOption((option) =>
    option
      .setName('activity_text')
      .setDescription('Teks aktivitas, misalnya v6.1.8')
      .setMaxLength(128),
  )
  .addBooleanOption((option) =>
    option
      .setName('clear_activity')
      .setDescription('Hapus aktivitas bot saat ini'),
  );

export const botPresenceCommand: BotCommand = {
  name: 'bot-presence',
  toJSON: () => botPresenceBuilder.toJSON(),
  async execute(interaction, useCases) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const result = await useCases.manageBotProfile.updatePresence({
      status: interaction.options.getString('status') as BotPresenceStatus | null,
      activityType: interaction.options.getString('activity_type') as BotActivityKind | null,
      activityText: interaction.options.getString('activity_text'),
      clearActivity: interaction.options.getBoolean('clear_activity') ?? false,
    });

    await interaction.editReply({
      embeds: [formatBotPresenceEmbed(result.config, result.applied)],
    });
  },
};
