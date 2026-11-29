import {
  ChannelType,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';
import { DEFAULT_STATS_METRICS } from '../../application/validation/server-stats-metrics.js';
import { ValidationError } from '../../domain/errors/domain-error.js';
import type { ServerStatMetric } from '../../domain/services/discord-gateway.js';
import {
  formatSetupStatusEmbed,
  formatStatsBuilderMessage,
} from '../formatters/admin.formatter.js';
import { formatSuccessEmbed } from '../formatters/common.formatter.js';
import { formatVerifyPanelMessage } from '../formatters/member.formatter.js';
import type { BotCommand } from './command-types.js';

const setupVerifyBuilder = new SlashCommandBuilder()
  .setName('setup-verify')
  .setDescription('Pasang panel verifikasi member dengan tombol instan')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .setContexts(InteractionContextType.Guild)
  .addChannelOption((opt) =>
    opt
      .setName('channel')
      .setDescription('Channel tempat panel verifikasi dikirim')
      .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
      .setRequired(true),
  )
  .addRoleOption((opt) =>
    opt
      .setName('role')
      .setDescription('Role yang diberikan setelah member terverifikasi')
      .setRequired(true),
  )
  .addStringOption((opt) =>
    opt.setName('title').setDescription('Judul panel verifikasi (opsional)').setMaxLength(100),
  )
  .addStringOption((opt) =>
    opt
      .setName('description')
      .setDescription('Deskripsi panel verifikasi (opsional)')
      .setMaxLength(1000),
  );

const setupStatsBuilder = new SlashCommandBuilder()
  .setName('setup-stats')
  .setDescription('Buka panel pemilih metrik Server Stats (bots, role, tanpa role, dll)')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .setContexts(InteractionContextType.Guild)
  .addRoleOption((opt) =>
    opt
      .setName('role')
      .setDescription('Role target opsional untuk metrik Role Holders'),
  );

const setupStatusBuilder = new SlashCommandBuilder()
  .setName('setup-status')
  .setDescription('Lihat konfigurasi fitur bot saat ini')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .setContexts(InteractionContextType.Guild);

export const setupVerifyCommand: BotCommand = {
  name: 'setup-verify',
  toJSON: () => setupVerifyBuilder.toJSON(),
  async execute(interaction, useCases) {
    if (!interaction.guild || !interaction.guildId) return;
    const channel = interaction.options.getChannel('channel', true);
    const role = interaction.options.getRole('role', true);
    const title = interaction.options.getString('title');
    const description = interaction.options.getString('description');

    const targetChannel = await interaction.guild.channels.fetch(channel.id);
    if (!targetChannel || !targetChannel.isSendable()) {
      throw new ValidationError('Channel verifikasi tidak valid atau tidak mendukung pengiriman pesan.');
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const { roleName } = await useCases.configureGuild.setVerifyConfig(
      interaction.guildId,
      channel.id,
      role.id,
    );

    await targetChannel.send(
      formatVerifyPanelMessage(interaction.guild.name, role.id, title, description, {
        actorUsername: interaction.user.username,
        actorAvatarUrl: interaction.user.displayAvatarURL({ size: 256 }),
        guildIconUrl: interaction.guild.iconURL({ size: 256 }),
        gifUrl: useCases.embedGifUrl,
      }),
    );

    await interaction.editReply({
      embeds: [
        formatSuccessEmbed(
          'Verification Ready',
          `Panel verifikasi dikirim ke <#${channel.id}> untuk role **${roleName}**.`,
        ),
      ],
    });
  },
};

export const setupStatsCommand: BotCommand = {
  name: 'setup-stats',
  toJSON: () => setupStatsBuilder.toJSON(),
  async execute(interaction) {
    if (!interaction.guild || !interaction.guildId) return;
    const initialRole = interaction.options.getRole('role');
    const initialMetrics: ServerStatMetric[] = initialRole
      ? [...DEFAULT_STATS_METRICS, 'role_members']
      : [...DEFAULT_STATS_METRICS];

    await interaction.reply({
      ...formatStatsBuilderMessage(
        interaction.guild.name,
        interaction.user.id,
        initialMetrics,
        initialRole?.id ?? null,
      ),
      flags: MessageFlags.Ephemeral,
    });
  },
};

export const setupStatusCommand: BotCommand = {
  name: 'setup-status',
  toJSON: () => setupStatusBuilder.toJSON(),
  async execute(interaction, useCases) {
    if (!interaction.guild || !interaction.guildId) return;
    const config = await useCases.configureGuild.getConfig(interaction.guildId);
    await interaction.reply({
      embeds: [formatSetupStatusEmbed(interaction.guild.name, config)],
      flags: MessageFlags.Ephemeral,
    });
  },
};
