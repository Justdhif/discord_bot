import {
  ChannelType,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';
import type { SelfRolePanelMode } from '../../domain/entities/self-role-panel.js';
import { ValidationError } from '../../domain/errors/domain-error.js';
import { formatSelfRolePanelMessage } from '../formatters/admin.formatter.js';
import { formatSuccessEmbed } from '../formatters/common.formatter.js';
import { buildManageHubPanel } from '../helpers/manage-hub-handler.js';
import { buildGatewayPublicVisuals } from '../theme/bot-theme.js';
import type { BotCommand } from './command-types.js';

const roleBuilder = new SlashCommandBuilder()
  .setName('role')
  .setDescription('Kelola role Discord (Create, Edit, atau Delete secara interaktif)')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
  .setContexts(InteractionContextType.Guild);

const giveRoleBuilder = new SlashCommandBuilder()
  .setName('give-role')
  .setDescription('Berikan role ke member')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
  .setContexts(InteractionContextType.Guild)
  .addUserOption((opt) =>
    opt.setName('member').setDescription('Member tujuan').setRequired(true),
  )
  .addRoleOption((opt) =>
    opt.setName('role').setDescription('Role yang diberikan').setRequired(true),
  );

const takeRoleBuilder = new SlashCommandBuilder()
  .setName('take-role')
  .setDescription('Cabut/ambil role dari member')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
  .setContexts(InteractionContextType.Guild)
  .addUserOption((opt) =>
    opt.setName('member').setDescription('Member tujuan').setRequired(true),
  )
  .addRoleOption((opt) =>
    opt.setName('role').setDescription('Role yang dicabut').setRequired(true),
  );

const rolePanelBuilder = new SlashCommandBuilder()
  .setName('role-panel')
  .setDescription('Kirim panel Take Role interaktif (member ambil/lepas role sendiri)')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
  .setContexts(InteractionContextType.Guild)
  .addChannelOption((opt) =>
    opt
      .setName('channel')
      .setDescription('Channel tempat panel dikirim')
      .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
      .setRequired(true),
  )
  .addStringOption((opt) =>
    opt.setName('title').setDescription('Judul panel role').setRequired(true).setMaxLength(150),
  )
  .addStringOption((opt) =>
    opt
      .setName('roles')
      .setDescription('Mention/ID role dipisah spasi atau koma (maks 5 untuk button, 25 untuk select)')
      .setRequired(true),
  )
  .addStringOption((opt) =>
    opt
      .setName('mode')
      .setDescription('Tipe interaksi panel')
      .addChoices(
        { name: 'Buttons (maks 5 role)', value: 'button' },
        { name: 'Select Menu (maks 25 role)', value: 'select' },
      ),
  )
  .addStringOption((opt) =>
    opt.setName('description').setDescription('Deskripsi panel (opsional)').setMaxLength(1000),
  );

export const roleCommand: BotCommand = {
  name: 'role',
  toJSON: () => roleBuilder.toJSON(),
  async execute(interaction) {
    if (!interaction.guildId) return;
    const panel = buildManageHubPanel('rl', interaction.user.id);
    await interaction.reply({
      ...panel,
      flags: MessageFlags.Ephemeral,
    });
  },
};

export const giveRoleCommand: BotCommand = {
  name: 'give-role',
  toJSON: () => giveRoleBuilder.toJSON(),
  async execute(interaction, useCases) {
    if (!interaction.guildId) return;
    const targetUser = interaction.options.getUser('member', true);
    const role = interaction.options.getRole('role', true);

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const { changed, roleName } = await useCases.manageRoles.giveRole(
      interaction.guildId,
      targetUser.id,
      role.id,
      interaction.user.tag,
    );

    const summary = changed
      ? `Role **${roleName}** diberikan kepada <@${targetUser.id}>.`
      : `<@${targetUser.id}> sudah memiliki role **${roleName}**.`;
    await interaction.editReply({ embeds: [formatSuccessEmbed('Role Assigned', summary)] });
  },
};

export const takeRoleCommand: BotCommand = {
  name: 'take-role',
  toJSON: () => takeRoleBuilder.toJSON(),
  async execute(interaction, useCases) {
    if (!interaction.guildId) return;
    const targetUser = interaction.options.getUser('member', true);
    const role = interaction.options.getRole('role', true);

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const { changed, roleName } = await useCases.manageRoles.takeRole(
      interaction.guildId,
      targetUser.id,
      role.id,
      interaction.user.tag,
    );

    const summary = changed
      ? `Role **${roleName}** dicabut dari <@${targetUser.id}>.`
      : `<@${targetUser.id}> memang tidak memiliki role **${roleName}**.`;
    await interaction.editReply({ embeds: [formatSuccessEmbed('Role Removed', summary)] });
  },
};

export const rolePanelCommand: BotCommand = {
  name: 'role-panel',
  toJSON: () => rolePanelBuilder.toJSON(),
  async execute(interaction, useCases) {
    if (!interaction.guild || !interaction.guildId) return;
    const channel = interaction.options.getChannel('channel', true);
    const title = interaction.options.getString('title', true);
    const rolesRaw = interaction.options.getString('roles', true);
    const mode = (interaction.options.getString('mode') ?? 'button') as SelfRolePanelMode;
    const description = interaction.options.getString('description');

    const targetChannel = await interaction.guild.channels.fetch(channel.id);
    if (!targetChannel || !targetChannel.isSendable()) {
      throw new ValidationError('Channel tujuan tidak valid atau tidak mendukung pengiriman pesan.');
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const prepared = await useCases.manageRoles.prepareSelfRolePanel({
      guildId: interaction.guildId,
      title,
      description,
      rolesRaw,
      mode,
    });

    const visuals = await buildGatewayPublicVisuals(interaction, useCases.embedGifUrl);
    const sent = await targetChannel.send(
      formatSelfRolePanelMessage({
        guildName: interaction.guild.name,
        title: prepared.title,
        description: prepared.description,
        mode: prepared.mode,
        roles: prepared.roles,
        visuals,
      }),
    );

    await useCases.manageRoles.saveSelfRolePanel({
      guildId: interaction.guildId,
      channelId: targetChannel.id,
      messageId: sent.id,
      title: prepared.title,
      description: prepared.description,
      mode: prepared.mode,
      roles: prepared.roles,
    });

    await interaction.editReply({
      embeds: [
        formatSuccessEmbed(
          'Self-Role Panel Posted',
          `Panel **${prepared.title}** (\`${prepared.roles.length}\` role) berhasil dikirim ke <#${targetChannel.id}>.`,
        ),
      ],
    });
  },
};
