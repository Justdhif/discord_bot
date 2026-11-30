import {
  AttachmentBuilder,
  InteractionContextType,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';
import { formatServerStatsEmbed } from '../formatters/admin.formatter.js';
import { formatPlaySongMessage } from '../formatters/music.formatter.js';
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

const playBuilder = new SlashCommandBuilder()
  .setName('play')
  .setDescription('Kirim audio lagu + lirik dari judul/artis atau link track Spotify')
  .setContexts(InteractionContextType.Guild)
  .addStringOption((opt) =>
    opt
      .setName('song')
      .setDescription('Judul lagu atau link lagu Spotify (open.spotify.com/track/..., bukan playlist)')
      .setMaxLength(200)
      .setRequired(true),
  )
  .addStringOption((opt) =>
    opt
      .setName('artist')
      .setDescription('Nama artis (opsional, untuk pencarian judul lebih akurat)')
      .setMaxLength(100)
      .setRequired(false),
  );

export const playCommand: BotCommand = {
  name: 'play',
  toJSON: () => playBuilder.toJSON(),
  async execute(interaction, useCases) {
    if (!interaction.guildId) return;
    const song = interaction.options.getString('song', true);
    const artist = interaction.options.getString('artist');
    await interaction.deferReply();

    const [track, visuals] = await Promise.all([
      useCases.playSong.execute({ song, artist }),
      buildGatewayPublicVisuals(interaction, useCases.embedGifUrl),
    ]);
    const formatted = formatPlaySongMessage(track, visuals);
    await interaction.editReply({
      embeds: formatted.embeds,
      files: formatted.files.map((file) => new AttachmentBuilder(Buffer.from(file.data), { name: file.name })),
    });
  },
};
