import {
  ChannelType,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';
import { ValidationError } from '../../domain/errors/domain-error.js';
import { formatSetupStatusEmbed } from '../formatters/admin.formatter.js';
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
  .setDescription('Buat category & voice counter Server Stats otomatis')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .setContexts(InteractionContextType.Guild);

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
      formatVerifyPanelMessage(interaction.guild.name, role.id, title, description),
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
  async execute(interaction, useCases) {
    if (!interaction.guildId) return;
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const { channels, counts } = await useCases.configureGuild.setupServerStats(
      interaction.guildId,
    );
    await interaction.editReply({
      embeds: [
        formatSuccessEmbed(
          'Server Stats Created',
          `Counter aktif: <#${channels.totalChannelId}>, <#${channels.humansChannelId}>, <#${channels.botsChannelId}> (\`${counts.totalMembers}\` members).`,
          'Counter otomatis diperbarui saat member bergabung atau keluar.',
        ),
      ],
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
