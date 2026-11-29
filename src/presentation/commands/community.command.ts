import {
  InteractionContextType,
  SlashCommandBuilder,
} from 'discord.js';
import { formatServerStatsEmbed } from '../formatters/admin.formatter.js';
import type { BotCommand } from './command-types.js';

const serverStatsBuilder = new SlashCommandBuilder()
  .setName('server-stats')
  .setDescription('Lihat statistik ringkas server saat ini')
  .setContexts(InteractionContextType.Guild);

export const serverStatsCommand: BotCommand = {
  name: 'server-stats',
  toJSON: () => serverStatsBuilder.toJSON(),
  async execute(interaction, useCases) {
    if (!interaction.guildId) return;
    await interaction.deferReply();
    const counts = await useCases.configureGuild.getServerStatsSnapshot(interaction.guildId);
    await interaction.editReply({
      embeds: [formatServerStatsEmbed(counts)],
    });
  },
};
