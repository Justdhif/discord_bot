import {
  InteractionContextType,
  SlashCommandBuilder,
} from 'discord.js';
import { formatServerStatsEmbed } from '../formatters/admin.formatter.js';
import {
  formatInvitesEmbed,
  formatLeaderboardEmbed,
  formatRankEmbed,
} from '../formatters/progression.formatter.js';
import type { BotCommand } from './command-types.js';

const levelBuilder = new SlashCommandBuilder()
  .setName('level')
  .setDescription('Lihat level dan progres XP member')
  .setContexts(InteractionContextType.Guild)
  .addUserOption((opt) => opt.setName('member').setDescription('Member yang ingin dicek'));

const leaderboardBuilder = new SlashCommandBuilder()
  .setName('leaderboard')
  .setDescription('Lihat peringkat XP teratas di server')
  .setContexts(InteractionContextType.Guild);

const invitesBuilder = new SlashCommandBuilder()
  .setName('invites')
  .setDescription('Lihat statistik invite member dan top inviters')
  .setContexts(InteractionContextType.Guild)
  .addUserOption((opt) => opt.setName('member').setDescription('Member yang ingin dicek'));

const serverStatsBuilder = new SlashCommandBuilder()
  .setName('server-stats')
  .setDescription('Lihat statistik ringkas server saat ini')
  .setContexts(InteractionContextType.Guild);

export const levelCommand: BotCommand = {
  name: 'level',
  toJSON: () => levelBuilder.toJSON(),
  async execute(interaction, useCases) {
    if (!interaction.guildId) return;
    const target = interaction.options.getUser('member') ?? interaction.user;
    const summary = await useCases.levelMember.getMemberRank(interaction.guildId, target.id);
    await interaction.reply({
      embeds: [formatRankEmbed(target.username, target.displayAvatarURL({ size: 256 }), summary)],
    });
  },
};

export const leaderboardCommand: BotCommand = {
  name: 'leaderboard',
  toJSON: () => leaderboardBuilder.toJSON(),
  async execute(interaction, useCases) {
    if (!interaction.guild || !interaction.guildId) return;
    const entries = await useCases.levelMember.getLeaderboard(interaction.guildId, 10);
    await interaction.reply({
      embeds: [formatLeaderboardEmbed(interaction.guild.name, entries)],
    });
  },
};

export const invitesCommand: BotCommand = {
  name: 'invites',
  toJSON: () => invitesBuilder.toJSON(),
  async execute(interaction, useCases) {
    if (!interaction.guildId) return;
    const target = interaction.options.getUser('member') ?? interaction.user;
    const stats = await useCases.manageInvites.getMemberStats(interaction.guildId, target.id);
    const top = await useCases.manageInvites.getTopInviters(interaction.guildId, 5);
    await interaction.reply({
      embeds: [
        formatInvitesEmbed(
          target.id,
          target.username,
          target.displayAvatarURL({ size: 256 }),
          stats,
          top,
        ),
      ],
    });
  },
};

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
