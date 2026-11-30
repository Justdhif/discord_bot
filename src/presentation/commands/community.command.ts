import {
  InteractionContextType,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';
import { formatServerStatsEmbed } from '../formatters/admin.formatter.js';
import { buildGatewayPublicVisuals } from '../theme/bot-theme.js';
import type { BotCommand } from './command-types.js';

const serverStatsBuilder = new SlashCommandBuilder()
  .setName('server-stats')
  .setDescription('Lihat statistik lengkap server (bots, online, tanpa role, atau role khusus)')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .setContexts(InteractionContextType.Guild)
  .addRoleOption((opt) =>
    opt
      .setName('role')
      .setDescription('Hitung jumlah member yang memiliki role ini (opsional)'),
  );

export const serverStatsCommand: BotCommand = {
  name: 'server-stats',
  toJSON: () => serverStatsBuilder.toJSON(),
  async execute(interaction, useCases) {
    if (!interaction.guildId) return;
    const targetRole = interaction.options.getRole('role');
    await interaction.deferReply();
    const [counts, visuals] = await Promise.all([
      useCases.configureGuild.getServerStatsSnapshot(
        interaction.guildId,
        targetRole?.id ?? null,
      ),
      buildGatewayPublicVisuals(interaction, useCases.embedGifUrl),
    ]);
    await interaction.editReply({
      embeds: [formatServerStatsEmbed(counts, undefined, visuals)],
    });
  },
};
