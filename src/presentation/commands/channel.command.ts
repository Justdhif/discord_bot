import {
  ChannelType,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';
import type { ChannelPreset } from '../../application/validation/permission-parser.js';
import type {
  ChannelKind,
  CleanupScope,
} from '../../domain/services/discord-gateway.js';
import {
  formatCleanupResultEmbed,
  formatCreatedChannelsEmbed,
  formatDeletedTargetEmbed,
  formatEditedChannelEmbed,
} from '../formatters/admin.formatter.js';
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

const cleanupServerBuilder = new SlashCommandBuilder()
  .setName('cleanup-server')
  .setDescription('Hapus channel dan category di server secara massal (khusus Administrator)')
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
  .setContexts(InteractionContextType.Guild)
  .addBooleanOption((opt) =>
    opt
      .setName('confirm')
      .setDescription('Konfirmasi penghapusan permanen channel/category (pilih True untuk lanjut)')
      .setRequired(true),
  )
  .addStringOption((opt) =>
    opt
      .setName('scope')
      .setDescription('Target yang dihapus (default: Semua Channel & Category)')
      .addChoices(
        { name: 'Semua Channel & Category', value: 'all' },
        { name: 'Hanya Channel (pertahankan category)', value: 'channels' },
        { name: 'Hanya Category', value: 'categories' },
      ),
  )
  .addChannelOption((opt) =>
    opt
      .setName('category')
      .setDescription('Batasi cleanup hanya untuk category ini (opsional)')
      .addChannelTypes(ChannelType.GuildCategory),
  )
  .addBooleanOption((opt) =>
    opt
      .setName('keep_current')
      .setDescription('Pertahankan channel tempat command ini dijalankan (default: True)'),
  );

export const cleanupServerCommand: BotCommand = {
  name: 'cleanup-server',
  toJSON: () => cleanupServerBuilder.toJSON(),
  async execute(interaction, useCases) {
    if (!interaction.guildId) return;
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const result = await useCases.manageChannels.cleanup({
      guildId: interaction.guildId,
      scope: interaction.options.getString('scope') as CleanupScope | null,
      categoryId: interaction.options.getChannel('category')?.id ?? null,
      currentChannelId: interaction.channelId,
      keepCurrent: interaction.options.getBoolean('keep_current'),
      confirm: interaction.options.getBoolean('confirm', true),
    });

    await interaction.editReply({
      embeds: [formatCleanupResultEmbed(result)],
    });
  },
};

const editCategoryBuilder = new SlashCommandBuilder()
  .setName('edit-category')
  .setDescription('Edit category Discord yang sudah ada lewat opsi manual atau deskripsi AI')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
  .setContexts(InteractionContextType.Guild)
  .addChannelOption((opt) =>
    opt
      .setName('category')
      .setDescription('Category yang ingin diubah')
      .addChannelTypes(ChannelType.GuildCategory)
      .setRequired(true),
  )
  .addStringOption((opt) =>
    opt
      .setName('deskripsi')
      .setDescription('Instruksi perubahan category untuk AI (opsional)')
      .setMaxLength(2000),
  )
  .addStringOption((opt) =>
    opt.setName('name').setDescription('Nama category baru (opsional)').setMaxLength(100),
  )
  .addStringOption((opt) =>
    opt
      .setName('preset')
      .setDescription('Preset akses baru (opsional)')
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

const editChannelBuilder = new SlashCommandBuilder()
  .setName('edit-channel')
  .setDescription('Edit channel Discord yang sudah ada lewat opsi manual atau deskripsi AI')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
  .setContexts(InteractionContextType.Guild)
  .addChannelOption((opt) =>
    opt
      .setName('channel')
      .setDescription('Channel yang ingin diubah')
      .addChannelTypes(
        ChannelType.GuildText,
        ChannelType.GuildVoice,
        ChannelType.GuildAnnouncement,
        ChannelType.GuildForum,
      )
      .setRequired(true),
  )
  .addStringOption((opt) =>
    opt
      .setName('deskripsi')
      .setDescription('Instruksi perubahan channel untuk AI (opsional)')
      .setMaxLength(2000),
  )
  .addStringOption((opt) =>
    opt.setName('name').setDescription('Nama channel baru (opsional)').setMaxLength(100),
  )
  .addStringOption((opt) =>
    opt.setName('emoji').setDescription('Ganti emoji awalan channel (opsional)').setMaxLength(16),
  )
  .addChannelOption((opt) =>
    opt
      .setName('category')
      .setDescription('Pindahkan ke category lain (opsional)')
      .addChannelTypes(ChannelType.GuildCategory),
  )
  .addBooleanOption((opt) =>
    opt
      .setName('remove_category')
      .setDescription('Keluarkan channel dari category saat ini (opsional)'),
  )
  .addBooleanOption((opt) =>
    opt
      .setName('sync_category')
      .setDescription('Samakan permission channel dengan category induknya (opsional)'),
  )
  .addStringOption((opt) =>
    opt
      .setName('preset')
      .setDescription('Preset akses baru (opsional)')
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
    opt.setName('topic').setDescription('Topik channel baru (khusus Text/Announcement)').setMaxLength(1024),
  );

export const editCategoryCommand: BotCommand = {
  name: 'edit-category',
  toJSON: () => editCategoryBuilder.toJSON(),
  async execute(interaction, useCases) {
    if (!interaction.guild || !interaction.guildId) return;
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const { channel, reasoning } = await useCases.manageChannels.edit({
      guildId: interaction.guildId,
      channelId: interaction.options.getChannel('category', true).id,
      everyoneRoleId: interaction.guild.roles.everyone.id,
      isCategory: true,
      descriptionPrompt: interaction.options.getString('deskripsi'),
      name: interaction.options.getString('name'),
      emoji: null,
      parentId: null,
      removeCategory: false,
      topic: null,
      preset: interaction.options.getString('preset') as ChannelPreset | null,
      targetRoleId: interaction.options.getRole('target_role')?.id ?? null,
      allowRaw: interaction.options.getString('allow'),
      denyRaw: interaction.options.getString('deny'),
    });

    await interaction.editReply({
      embeds: [formatEditedChannelEmbed(channel, reasoning)],
    });
  },
};

export const editChannelCommand: BotCommand = {
  name: 'edit-channel',
  toJSON: () => editChannelBuilder.toJSON(),
  async execute(interaction, useCases) {
    if (!interaction.guild || !interaction.guildId) return;
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const { channel, reasoning } = await useCases.manageChannels.edit({
      guildId: interaction.guildId,
      channelId: interaction.options.getChannel('channel', true).id,
      everyoneRoleId: interaction.guild.roles.everyone.id,
      isCategory: false,
      descriptionPrompt: interaction.options.getString('deskripsi'),
      name: interaction.options.getString('name'),
      emoji: interaction.options.getString('emoji'),
      parentId: interaction.options.getChannel('category')?.id ?? null,
      removeCategory: interaction.options.getBoolean('remove_category') ?? false,
      syncCategory: interaction.options.getBoolean('sync_category') ?? false,
      topic: interaction.options.getString('topic'),
      preset: interaction.options.getString('preset') as ChannelPreset | null,
      targetRoleId: interaction.options.getRole('target_role')?.id ?? null,
      allowRaw: interaction.options.getString('allow'),
      denyRaw: interaction.options.getString('deny'),
    });

    await interaction.editReply({
      embeds: [formatEditedChannelEmbed(channel, reasoning)],
    });
  },
};

const deleteCategoryBuilder = new SlashCommandBuilder()
  .setName('delete-category')
  .setDescription('Hapus category Discord yang dipilih')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
  .setContexts(InteractionContextType.Guild)
  .addChannelOption((opt) =>
    opt
      .setName('category')
      .setDescription('Category yang ingin dihapus')
      .addChannelTypes(ChannelType.GuildCategory)
      .setRequired(true),
  );

const deleteChannelBuilder = new SlashCommandBuilder()
  .setName('delete-channel')
  .setDescription('Hapus channel Discord yang dipilih')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
  .setContexts(InteractionContextType.Guild)
  .addChannelOption((opt) =>
    opt
      .setName('channel')
      .setDescription('Channel yang ingin dihapus')
      .addChannelTypes(
        ChannelType.GuildText,
        ChannelType.GuildVoice,
        ChannelType.GuildAnnouncement,
        ChannelType.GuildForum,
      )
      .setRequired(true),
  );

export const deleteCategoryCommand: BotCommand = {
  name: 'delete-category',
  toJSON: () => deleteCategoryBuilder.toJSON(),
  async execute(interaction, useCases) {
    if (!interaction.guildId) return;
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const deleted = await useCases.manageChannels.deleteChannel({
      guildId: interaction.guildId,
      channelId: interaction.options.getChannel('category', true).id,
      isCategory: true,
    });

    await interaction.editReply({
      embeds: [
        formatDeletedTargetEmbed({
          title: 'Category Deleted',
          badgeLabel: 'category',
          name: deleted.name,
          targetId: deleted.channelId,
          note: 'Category berhasil dihapus permanen.',
        }),
      ],
    });
  },
};

export const deleteChannelCommand: BotCommand = {
  name: 'delete-channel',
  toJSON: () => deleteChannelBuilder.toJSON(),
  async execute(interaction, useCases) {
    if (!interaction.guildId) return;
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const deleted = await useCases.manageChannels.deleteChannel({
      guildId: interaction.guildId,
      channelId: interaction.options.getChannel('channel', true).id,
      isCategory: false,
      currentChannelId: interaction.channelId,
    });

    await interaction.editReply({
      embeds: [
        formatDeletedTargetEmbed({
          title: 'Channel Deleted',
          badgeLabel: deleted.kind,
          name: deleted.name,
          targetId: deleted.channelId,
          note: 'Channel berhasil dihapus permanen.',
        }),
      ],
    });
  },
};
