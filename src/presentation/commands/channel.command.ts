import {
  ChannelType,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';
import type { ChannelPreset } from '../../application/validation/permission-parser.js';
import type { ChannelKind } from '../../domain/services/discord-gateway.js';
import { formatCreatedChannelsEmbed } from '../formatters/admin.formatter.js';
import type { BotCommand } from './command-types.js';

const PRESET_CHOICES = [
  { name: 'Public (terbuka)', value: 'public' },
  { name: 'Private (hanya role target & admin)', value: 'private' },
  { name: 'Read-Only (member hanya bisa baca)', value: 'readonly' },
  { name: 'Staff Only', value: 'staff-only' },
] as const;

const createCategoryBuilder = new SlashCommandBuilder()
  .setName('create-category')
  .setDescription('Buat category Discord lewat deskripsi teks AI atau opsi manual')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
  .setContexts(InteractionContextType.Guild)
  .addStringOption((opt) =>
    opt
      .setName('deskripsi')
      .setDescription('Jelaskan category (& channel di dalamnya bila ada); AI merancang nama & permission')
      .setMaxLength(2000),
  )
  .addStringOption((opt) =>
    opt.setName('name').setDescription('Nama category (wajib jika tanpa deskripsi, atau override AI)').setMaxLength(100),
  )
  .addStringOption((opt) =>
    opt
      .setName('preset')
      .setDescription('Preset akses cepat (opsional)')
      .addChoices(...PRESET_CHOICES),
  )
  .addRoleOption((opt) =>
    opt.setName('target_role').setDescription('Role target untuk rule permission (default @everyone)'),
  )
  .addStringOption((opt) =>
    opt
      .setName('allow')
      .setDescription('Daftar permission ALLOW dipisah koma (mis. ViewChannel,SendMessages)'),
  )
  .addStringOption((opt) =>
    opt
      .setName('deny')
      .setDescription('Daftar permission DENY dipisah koma (mis. SendMessages,Connect)'),
  );

const createChannelBuilder = new SlashCommandBuilder()
  .setName('create-channel')
  .setDescription('Buat channel Discord lewat deskripsi teks AI atau opsi manual')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
  .setContexts(InteractionContextType.Guild)
  .addStringOption((opt) =>
    opt
      .setName('deskripsi')
      .setDescription('Jelaskan channel, category & akses yang diinginkan (AI merancang otomatis)')
      .setMaxLength(2000),
  )
  .addStringOption((opt) =>
    opt.setName('name').setDescription('Nama channel (wajib jika tanpa deskripsi, atau override AI)').setMaxLength(100),
  )
  .addStringOption((opt) =>
    opt
      .setName('type')
      .setDescription('Tipe channel (otomatis dideteksi AI jika memakai deskripsi)')
      .addChoices(
        { name: 'Text', value: 'text' },
        { name: 'Voice', value: 'voice' },
        { name: 'Announcement', value: 'announcement' },
        { name: 'Forum', value: 'forum' },
      ),
  )
  .addChannelOption((opt) =>
    opt
      .setName('category')
      .setDescription('Masukkan ke dalam category (opsional)')
      .addChannelTypes(ChannelType.GuildCategory),
  )
  .addStringOption((opt) =>
    opt
      .setName('preset')
      .setDescription('Preset akses cepat (opsional)')
      .addChoices(...PRESET_CHOICES),
  )
  .addRoleOption((opt) =>
    opt.setName('target_role').setDescription('Role target untuk rule permission (default @everyone)'),
  )
  .addStringOption((opt) =>
    opt
      .setName('allow')
      .setDescription('Daftar permission ALLOW dipisah koma (mis. ViewChannel,SendMessages)'),
  )
  .addStringOption((opt) =>
    opt
      .setName('deny')
      .setDescription('Daftar permission DENY dipisah koma (mis. SendMessages,AddReactions)'),
  )
  .addStringOption((opt) =>
    opt.setName('topic').setDescription('Topik channel (khusus Text/Announcement)').setMaxLength(1024),
  );

export const createCategoryCommand: BotCommand = {
  name: 'create-category',
  toJSON: () => createCategoryBuilder.toJSON(),
  async execute(interaction, useCases) {
    if (!interaction.guild || !interaction.guildId) return;
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const { channels, reasonings } = await useCases.manageChannels.create({
      guildId: interaction.guildId,
      everyoneRoleId: interaction.guild.roles.everyone.id,
      descriptionPrompt: interaction.options.getString('deskripsi'),
      name: interaction.options.getString('name'),
      kind: 'category',
      isCategory: true,
      parentId: null,
      topic: null,
      preset: interaction.options.getString('preset') as ChannelPreset | null,
      targetRoleId: interaction.options.getRole('target_role')?.id ?? null,
      allowRaw: interaction.options.getString('allow'),
      denyRaw: interaction.options.getString('deny'),
    });

    await interaction.editReply({
      embeds: [formatCreatedChannelsEmbed(channels, reasonings)],
    });
  },
};

export const createChannelCommand: BotCommand = {
  name: 'create-channel',
  toJSON: () => createChannelBuilder.toJSON(),
  async execute(interaction, useCases) {
    if (!interaction.guild || !interaction.guildId) return;
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const { channels, reasonings } = await useCases.manageChannels.create({
      guildId: interaction.guildId,
      everyoneRoleId: interaction.guild.roles.everyone.id,
      descriptionPrompt: interaction.options.getString('deskripsi'),
      name: interaction.options.getString('name'),
      kind: interaction.options.getString('type') as ChannelKind | null,
      isCategory: false,
      parentId: interaction.options.getChannel('category')?.id ?? null,
      topic: interaction.options.getString('topic'),
      preset: interaction.options.getString('preset') as ChannelPreset | null,
      targetRoleId: interaction.options.getRole('target_role')?.id ?? null,
      allowRaw: interaction.options.getString('allow'),
      denyRaw: interaction.options.getString('deny'),
    });

    await interaction.editReply({
      embeds: [formatCreatedChannelsEmbed(channels, reasonings)],
    });
  },
};
