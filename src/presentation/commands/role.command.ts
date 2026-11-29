import {
  ChannelType,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';
import type { SelfRolePanelMode } from '../../domain/entities/self-role-panel.js';
import { ValidationError } from '../../domain/errors/domain-error.js';
import {
  formatCreatedRolesEmbed,
  formatDeletedTargetEmbed,
  formatEditedRoleEmbed,
  formatSelfRolePanelMessage,
} from '../formatters/admin.formatter.js';
import { formatSuccessEmbed } from '../formatters/common.formatter.js';
import type { BotCommand } from './command-types.js';

const createRoleBuilder = new SlashCommandBuilder()
  .setName('create-role')
  .setDescription('Buat role baru lewat deskripsi teks AI atau opsi manual')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
  .setContexts(InteractionContextType.Guild)
  .addStringOption((opt) =>
    opt
      .setName('deskripsi')
      .setDescription('Jelaskan role yang diinginkan (AI otomatis atur nama, hiasan, warna & permission)')
      .setMaxLength(2000),
  )
  .addStringOption((opt) =>
    opt.setName('name').setDescription('Nama role (wajib jika tanpa deskripsi, atau override AI)').setMaxLength(100),
  )
  .addStringOption((opt) =>
    opt.setName('emoji').setDescription('Emoji awalan role (opsional, otomatis dipilih jika kosong)').setMaxLength(16),
  )
  .addStringOption((opt) =>
    opt
      .setName('permissions')
      .setDescription('Permission dipisah koma (mis. ViewChannel,ManageMessages) atau preset admin/mod/member/none'),
  )
  .addStringOption((opt) =>
    opt.setName('color').setDescription('Warna hex (contoh: #38BDF8)'),
  )
  .addBooleanOption((opt) =>
    opt.setName('hoist').setDescription('Tampilkan terpisah di sidebar member'),
  )
  .addBooleanOption((opt) =>
    opt.setName('mentionable').setDescription('Izinkan role di-mention semua member'),
  );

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

export const createRoleCommand: BotCommand = {
  name: 'create-role',
  toJSON: () => createRoleBuilder.toJSON(),
  async execute(interaction, useCases) {
    if (!interaction.guildId) return;
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const { roles, reasonings } = await useCases.manageRoles.createRoles({
      guildId: interaction.guildId,
      descriptionPrompt: interaction.options.getString('deskripsi'),
      name: interaction.options.getString('name'),
      emoji: interaction.options.getString('emoji'),
      permissionsRaw: interaction.options.getString('permissions'),
      colorRaw: interaction.options.getString('color'),
      hoist: interaction.options.getBoolean('hoist'),
      mentionable: interaction.options.getBoolean('mentionable'),
    });

    await interaction.editReply({ embeds: [formatCreatedRolesEmbed(roles, reasonings)] });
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

    const sent = await targetChannel.send(
      formatSelfRolePanelMessage({
        guildName: interaction.guild.name,
        title: prepared.title,
        description: prepared.description,
        mode: prepared.mode,
        roles: prepared.roles,
        visuals: {
          actorUsername: interaction.user.username,
          actorAvatarUrl: interaction.user.displayAvatarURL({ size: 256 }),
          guildIconUrl: interaction.guild.iconURL({ size: 256 }),
          gifUrl: useCases.embedGifUrl,
        },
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

const editRoleBuilder = new SlashCommandBuilder()
  .setName('edit-role')
  .setDescription('Edit role yang sudah ada lewat opsi manual atau deskripsi AI')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
  .setContexts(InteractionContextType.Guild)
  .addRoleOption((opt) =>
    opt.setName('role').setDescription('Role yang ingin diubah').setRequired(true),
  )
  .addStringOption((opt) =>
    opt
      .setName('deskripsi')
      .setDescription('Instruksi perubahan role untuk AI (opsional)')
      .setMaxLength(2000),
  )
  .addStringOption((opt) =>
    opt.setName('name').setDescription('Nama role baru (opsional)').setMaxLength(100),
  )
  .addStringOption((opt) =>
    opt.setName('emoji').setDescription('Ganti emoji awalan role (opsional)').setMaxLength(16),
  )
  .addStringOption((opt) =>
    opt
      .setName('permissions')
      .setDescription('Permission baru dipisah koma (atau preset admin/mod/member/none)'),
  )
  .addStringOption((opt) =>
    opt.setName('color').setDescription('Warna hex baru (mis. #38BDF8) atau "reset"'),
  )
  .addBooleanOption((opt) =>
    opt.setName('hoist').setDescription('Tampilkan terpisah di sidebar member'),
  )
  .addBooleanOption((opt) =>
    opt.setName('mentionable').setDescription('Izinkan role di-mention semua member'),
  );

export const editRoleCommand: BotCommand = {
  name: 'edit-role',
  toJSON: () => editRoleBuilder.toJSON(),
  async execute(interaction, useCases) {
    if (!interaction.guildId) return;
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const { role, reasoning } = await useCases.manageRoles.editRole({
      guildId: interaction.guildId,
      roleId: interaction.options.getRole('role', true).id,
      descriptionPrompt: interaction.options.getString('deskripsi'),
      name: interaction.options.getString('name'),
      emoji: interaction.options.getString('emoji'),
      permissionsRaw: interaction.options.getString('permissions'),
      colorRaw: interaction.options.getString('color'),
      hoist: interaction.options.getBoolean('hoist'),
      mentionable: interaction.options.getBoolean('mentionable'),
    });

    await interaction.editReply({ embeds: [formatEditedRoleEmbed(role, reasoning)] });
  },
};

const deleteRoleBuilder = new SlashCommandBuilder()
  .setName('delete-role')
  .setDescription('Hapus role yang dipilih dari server')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
  .setContexts(InteractionContextType.Guild)
  .addRoleOption((opt) =>
    opt.setName('role').setDescription('Role yang ingin dihapus').setRequired(true),
  );

export const deleteRoleCommand: BotCommand = {
  name: 'delete-role',
  toJSON: () => deleteRoleBuilder.toJSON(),
  async execute(interaction, useCases) {
    if (!interaction.guildId) return;
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const deleted = await useCases.manageRoles.deleteRole(
      interaction.guildId,
      interaction.options.getRole('role', true).id,
    );

    await interaction.editReply({
      embeds: [
        formatDeletedTargetEmbed({
          title: 'Role Deleted',
          badgeLabel: 'role manager',
          name: deleted.name,
          targetId: deleted.roleId,
          note: 'Role berhasil dihapus permanen dari server.',
        }),
      ],
    });
  },
};
