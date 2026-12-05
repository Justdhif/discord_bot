import {
  ChannelType,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';
import type { BotCommand } from './command-types.js';
import { buildNotifierPanel } from '../helpers/notifier-handler.js';

const notifierBuilder = new SlashCommandBuilder()
  .setName('notifier')
  .setDescription('Kelola link media sosial dan notifikasi @everyone')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .setContexts(InteractionContextType.Guild)
  .addChannelOption((option) =>
    option
      .setName('channel')
      .setDescription('Pilih channel broadcast; kosongkan untuk memakai atau membuat channel otomatis')
      .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
  );

export const notifierCommand: BotCommand = {
  name: 'notifier',
  toJSON: () => notifierBuilder.toJSON(),
  async execute(interaction, useCases) {
    if (!interaction.guildId) return;
    const { channelId, profiles } = await useCases.manageSocialNotifier.open(
      interaction.guildId,
      interaction.options.getChannel('channel')?.id ?? null,
    );
    const panel = buildNotifierPanel({
      actorId: interaction.user.id,
      channelId,
      profiles,
    });
    await interaction.reply({
      ...panel,
      flags: MessageFlags.Ephemeral,
    });
  },
};
