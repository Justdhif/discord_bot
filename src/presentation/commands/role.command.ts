import {
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';
import { ValidationError } from '../../domain/errors/domain-error.js';
import { formatSuccessEmbed } from '../formatters/common.formatter.js';
import { buildManageHubPanel } from '../helpers/manage-hub-handler.js';
import { buildRolePanelModal } from '../helpers/role-panel-handler.js';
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
  .setDescription('Buat panel self-role dengan pilihan Single atau Multiple')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
  .setContexts(InteractionContextType.Guild);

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
    if (changed) {
      await useCases.manageRoleNicknames.syncMember(interaction.guildId, targetUser.id).catch(() => {});
    }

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
    if (changed) {
      await useCases.manageRoleNicknames.syncMember(interaction.guildId, targetUser.id).catch(() => {});
    }

    const summary = changed
      ? `Role **${roleName}** dicabut dari <@${targetUser.id}>.`
      : `<@${targetUser.id}> memang tidak memiliki role **${roleName}**.`;
    await interaction.editReply({ embeds: [formatSuccessEmbed('Role Removed', summary)] });
  },
};

export const rolePanelCommand: BotCommand = {
  name: 'role-panel',
  toJSON: () => rolePanelBuilder.toJSON(),
  async execute(interaction) {
    await interaction.showModal(buildRolePanelModal());
  },
};
