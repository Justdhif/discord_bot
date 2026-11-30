import {
  ChannelType,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';
import type { CleanupScope } from '../../domain/services/discord-gateway.js';
import { formatCleanupResultEmbed } from '../formatters/admin.formatter.js';
import { buildManageHubPanel } from '../helpers/manage-hub-handler.js';
import type { BotCommand } from './command-types.js';

const categoryBuilder = new SlashCommandBuilder()
  .setName('category')
  .setDescription('Kelola category Discord (Create, Edit, atau Delete secara interaktif)')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
  .setContexts(InteractionContextType.Guild);

const channelBuilder = new SlashCommandBuilder()
  .setName('channel')
  .setDescription('Kelola channel Discord (Create, Edit, atau Delete secara interaktif)')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
  .setContexts(InteractionContextType.Guild);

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

export const categoryCommand: BotCommand = {
  name: 'category',
  toJSON: () => categoryBuilder.toJSON(),
  async execute(interaction) {
    if (!interaction.guildId) return;
    const panel = buildManageHubPanel('cat', interaction.user.id);
    await interaction.reply({
      ...panel,
      flags: MessageFlags.Ephemeral,
    });
  },
};

export const channelCommand: BotCommand = {
  name: 'channel',
  toJSON: () => channelBuilder.toJSON(),
  async execute(interaction) {
    if (!interaction.guildId) return;
    const panel = buildManageHubPanel('ch', interaction.user.id);
    await interaction.reply({
      ...panel,
      flags: MessageFlags.Ephemeral,
    });
  },
};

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
