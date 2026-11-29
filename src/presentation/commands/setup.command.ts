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
import { downloadImageAttachment } from '../helpers/image-upload.js';
import type { BotCommand } from './command-types.js';

const builder = new SlashCommandBuilder()
  .setName('setup')
  .setDescription('Konfigurasi fitur welcome, left, leveling, verifikasi, dan server stats')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((sub) =>
    sub
      .setName('welcome')
      .setDescription('Atur channel dan custom banner welcome')
      .addChannelOption((opt) =>
        opt
          .setName('channel')
          .setDescription('Channel welcome (kosongkan untuk mematikan)')
          .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
      )
      .addAttachmentOption((opt) =>
        opt.setName('banner').setDescription('Upload gambar banner custom (PNG/JPG/WEBP, maks 4 MB)'),
      )
      .addStringOption((opt) =>
        opt.setName('banner_url').setDescription('Atau masukkan URL gambar https://... untuk background banner'),
      )
      .addBooleanOption((opt) =>
        opt.setName('reset_banner').setDescription('Kembalikan banner ke desain default Dark Minimalist'),
      ),
  )
  .addSubcommand((sub) =>
    sub
      .setName('left')
      .setDescription('Atur channel dan custom banner member left')
      .addChannelOption((opt) =>
        opt
          .setName('channel')
          .setDescription('Channel left (kosongkan untuk mematikan)')
          .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
      )
      .addAttachmentOption((opt) =>
        opt.setName('banner').setDescription('Upload gambar banner custom (PNG/JPG/WEBP, maks 4 MB)'),
      )
      .addStringOption((opt) =>
        opt.setName('banner_url').setDescription('Atau masukkan URL gambar https://... untuk background banner'),
      )
      .addBooleanOption((opt) =>
        opt.setName('reset_banner').setDescription('Kembalikan banner ke desain default Dark Minimalist'),
      ),
  )
  .addSubcommand((sub) =>
    sub
      .setName('levelup')
      .setDescription('Atur channel khusus notifikasi level up (kosongkan untuk kirim di channel aktif)')
      .addChannelOption((opt) =>
        opt
          .setName('channel')
          .setDescription('Channel notifikasi level up')
          .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
      ),
  )
  .addSubcommand((sub) =>
    sub
      .setName('verify')
      .setDescription('Pasang panel verifikasi member dengan tombol instan')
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
        opt.setName('description').setDescription('Deskripsi panel verifikasi (opsional)').setMaxLength(1000),
      ),
  )
  .addSubcommand((sub) =>
    sub.setName('stats').setDescription('Buat category & voice counter Server Stats otomatis'),
  )
  .addSubcommand((sub) =>
    sub.setName('status').setDescription('Lihat konfigurasi fitur bot saat ini'),
  );

export const setupCommand: BotCommand = {
  name: 'setup',
  toJSON: () => builder.toJSON(),
  async execute(interaction, useCases) {
    if (!interaction.guild || !interaction.guildId) return;
    const sub = interaction.options.getSubcommand(true);

    if (sub === 'welcome' || sub === 'left') {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const channel = interaction.options.getChannel('channel');
      const bannerAttachment = interaction.options.getAttachment('banner');
      const bannerUrl = interaction.options.getString('banner_url');
      const clearBanner = interaction.options.getBoolean('reset_banner') ?? false;
      const bannerData = await downloadImageAttachment(bannerAttachment, {
        label: 'banner',
        allowGif: false,
      });

      const input = {
        guildId: interaction.guildId,
        channelId: channel?.id ?? null,
        bannerUrl,
        bannerData,
        clearBanner,
      };

      const updated =
        sub === 'welcome'
          ? await useCases.configureGuild.setWelcomeConfig(input)
          : await useCases.configureGuild.setLeftConfig(input);

      const hasBanner =
        sub === 'welcome'
          ? Boolean(updated.welcomeBannerUrl || updated.welcomeBannerData)
          : Boolean(updated.leftBannerUrl || updated.leftBannerData);

      const label = sub === 'welcome' ? 'Welcome' : 'Left';
      const summary = channel
        ? `Channel ${label.toLowerCase()} diatur ke <#${channel.id}> (Banner: **${hasBanner ? 'Custom' : 'Default'}**).`
        : `Notifikasi ${label.toLowerCase()} telah dimatikan.`;

      await interaction.editReply({
        embeds: [formatSuccessEmbed(`${label} Updated`, summary)],
      });
      return;
    }

    if (sub === 'levelup') {
      const channel = interaction.options.getChannel('channel');
      await useCases.configureGuild.setLevelUpChannel(interaction.guildId, channel?.id ?? null);
      const summary = channel
        ? `Notifikasi level up akan dikirim ke <#${channel.id}>.`
        : 'Notifikasi level up diatur ke channel tempat member mengirim pesan.';
      await interaction.reply({
        embeds: [formatSuccessEmbed('Level-Up Channel Updated', summary)],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (sub === 'verify') {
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
      return;
    }

    if (sub === 'stats') {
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
      return;
    }

    const config = await useCases.configureGuild.getConfig(interaction.guildId);
    await interaction.reply({
      embeds: [formatSetupStatusEmbed(interaction.guild.name, config)],
      flags: MessageFlags.Ephemeral,
    });
  },
};
