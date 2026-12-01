import {
  AttachmentBuilder,
  InteractionContextType,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';
import { formatServerStatsEmbed } from '../formatters/admin.formatter.js';
import { formatDownloadedMediaMessage } from '../formatters/downloader.formatter.js';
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

const downloadBuilder = new SlashCommandBuilder()
  .setName('download')
  .setDescription('Unduh audio + lirik (Spotify/YouTube/Judul) atau video TikTok & Instagram')
  .setContexts(InteractionContextType.Guild)
  .addStringOption((opt) =>
    opt
      .setName('query')
      .setDescription('Link Spotify/YouTube/TikTok/IG atau judul lagu + artis')
      .setMaxLength(500)
      .setRequired(true),
  );

export const downloadCommand: BotCommand = {
  name: 'download',
  toJSON: () => downloadBuilder.toJSON(),
  async execute(interaction, useCases) {
    if (!interaction.guildId) return;
    const url = interaction.options.getString('query', true);
    await interaction.deferReply();

    const [result, visuals] = await Promise.all([
      useCases.manageDownloader.download({
        guildId: interaction.guildId,
        channelId: interaction.channelId,
        url,
      }),
      buildGatewayPublicVisuals(interaction, useCases.embedGifUrl),
    ]);
    const formatted = formatDownloadedMediaMessage(result, visuals);
    await interaction.editReply({
      embeds: formatted.embeds,
      components: formatted.components,
      files: formatted.files.map((file) => new AttachmentBuilder(Buffer.from(file.data), { name: file.name })),
    });
  },
};
