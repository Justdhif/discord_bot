import {
  AttachmentBuilder,
  type ChatInputCommandInteraction,
  InteractionContextType,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';
import type { DownloaderChannelScope } from '../../domain/entities/downloader.js';
import { formatServerStatsEmbed } from '../formatters/admin.formatter.js';
import { formatDownloaderResolvedMessage } from '../formatters/downloader.formatter.js';
import { buildGatewayPublicVisuals } from '../theme/bot-theme.js';
import type { AppUseCases, BotCommand } from './command-types.js';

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

async function executeDownloaderCommand(
  interaction: ChatInputCommandInteraction,
  useCases: AppUseCases,
  optionName: string,
  scope?: DownloaderChannelScope,
): Promise<void> {
  if (!interaction.guildId) return;
  const url = interaction.options.getString(optionName, true);
  await interaction.deferReply();

  const [resolved, visuals] = await Promise.all([
    useCases.manageDownloader.resolveOrSearch({
      guildId: interaction.guildId,
      channelId: interaction.channelId,
      url,
      scope,
    }),
    buildGatewayPublicVisuals(interaction, useCases.embedGifUrl),
  ]);
  const formatted = formatDownloaderResolvedMessage(
    interaction.guild?.name ?? 'Server',
    resolved,
    visuals,
  );
  await interaction.editReply({
    embeds: formatted.embeds,
    components: formatted.components,
    files: formatted.files.map((file) => new AttachmentBuilder(Buffer.from(file.data), { name: file.name })),
  });
}

const downloadBuilder = new SlashCommandBuilder()
  .setName('download')
  .setDescription('Unduh media sesuai channel downloader aktif')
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
  execute: (interaction, useCases) => executeDownloaderCommand(interaction, useCases, 'query'),
};

const playBuilder = new SlashCommandBuilder()
  .setName('play')
  .setDescription('Unduh audio + lirik (Spotify, YouTube, atau judul lagu) di channel Spotify')
  .setContexts(InteractionContextType.Guild)
  .addStringOption((opt) =>
    opt
      .setName('query')
      .setDescription('Link Spotify/YouTube atau judul lagu + artis')
      .setMaxLength(500)
      .setRequired(true),
  );

export const playCommand: BotCommand = {
  name: 'play',
  toJSON: () => playBuilder.toJSON(),
  execute: (interaction, useCases) => executeDownloaderCommand(interaction, useCases, 'query', 'spotify'),
};

const tiktokBuilder = new SlashCommandBuilder()
  .setName('tiktok')
  .setDescription('Unduh video/foto TikTok beserta statistik di channel TikTok')
  .setContexts(InteractionContextType.Guild)
  .addStringOption((opt) =>
    opt
      .setName('url')
      .setDescription('Link video/foto TikTok')
      .setMaxLength(500)
      .setRequired(true),
  );

export const tiktokCommand: BotCommand = {
  name: 'tiktok',
  toJSON: () => tiktokBuilder.toJSON(),
  execute: (interaction, useCases) => executeDownloaderCommand(interaction, useCases, 'url', 'tiktok'),
};

const instagramBuilder = new SlashCommandBuilder()
  .setName('instagram')
  .setDescription('Unduh Post/Reel/TV Instagram di channel Instagram')
  .setContexts(InteractionContextType.Guild)
  .addStringOption((opt) =>
    opt
      .setName('url')
      .setDescription('Link Post/Reel/TV Instagram')
      .setMaxLength(500)
      .setRequired(true),
  );

export const instagramCommand: BotCommand = {
  name: 'instagram',
  toJSON: () => instagramBuilder.toJSON(),
  execute: (interaction, useCases) => executeDownloaderCommand(interaction, useCases, 'url', 'instagram'),
};
