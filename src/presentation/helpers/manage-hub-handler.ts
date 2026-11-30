import {
  ActionRowBuilder,
  type APIModalSubmitInteraction,
  ButtonBuilder,
  ButtonStyle,
  ChannelSelectMenuBuilder,
  ChannelType,
  type EmbedBuilder,
  type ModalSubmitInteraction,
  ModalBuilder,
  RoleSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';
import { assertCommandAllowed } from '../../application/validation/command-access.js';
import type { ChannelPreset } from '../../application/validation/permission-parser.js';
import {
  PermissionError,
  ValidationError,
} from '../../domain/errors/domain-error.js';
import type { ChannelKind } from '../../domain/services/discord-gateway.js';
import { COMMAND_REQUIRED_PERMISSIONS } from '../commands/command-permissions.js';
import type { AppUseCases } from '../commands/command-types.js';
import {
  formatCreatedChannelsEmbed,
  formatCreatedRolesEmbed,
  formatDeletedTargetEmbed,
  formatEditedChannelEmbed,
  formatEditedRoleEmbed,
} from '../formatters/admin.formatter.js';
import {
  badge,
  createThemeEmbed,
  GLYPHS,
  sectionLabel,
  subtext,
} from '../theme/bot-theme.js';

export const MGMT_PREFIX = 'm:';

export type MgmtEntity = 'cat' | 'ch' | 'rl';
type MgmtMode = 'c' | 'e' | 'd';

const ENTITY_CONFIG: Record<
  MgmtEntity,
  { commandName: string; title: string; label: string; createImmediateModal: boolean }
> = {
  cat: {
    commandName: 'category',
    title: 'Category Manager',
    label: 'category',
    createImmediateModal: true,
  },
  ch: {
    commandName: 'channel',
    title: 'Channel Manager',
    label: 'channel',
    createImmediateModal: false,
  },
  rl: {
    commandName: 'role',
    title: 'Role Manager',
    label: 'role',
    createImmediateModal: true,
  },
};

export interface MgmtPanelPayload {
  embeds: EmbedBuilder[];
  components: Array<ActionRowBuilder<ButtonBuilder | ChannelSelectMenuBuilder | RoleSelectMenuBuilder>>;
}

export type FastMgmtOutcome =
  | ({ kind: 'update' } & MgmtPanelPayload)
  | { kind: 'modal'; modal: ModalBuilder };

function assertMgmtAccess(
  entity: MgmtEntity,
  actorId: string,
  ownerId: string | undefined,
  memberPermissionBits: bigint | null,
  policy: AppUseCases['accessPolicy'],
): void {
  const commandName = ENTITY_CONFIG[entity].commandName;
  assertCommandAllowed({
    userId: actorId,
    memberPermissionBits,
    requiredPermissionBit: COMMAND_REQUIRED_PERMISSIONS[commandName] ?? null,
    policy,
  });

  if (ownerId && actorId !== ownerId) {
    throw new PermissionError(`Jalankan \`/${commandName}\` sendiri untuk menggunakan panel ini.`);
  }
}

function buildInputRow(params: {
  id: string;
  label: string;
  placeholder: string;
  paragraph?: boolean;
  maxLength?: number;
  required?: boolean;
}): ActionRowBuilder<TextInputBuilder> {
  const input = new TextInputBuilder()
    .setCustomId(params.id)
    .setLabel(params.label)
    .setStyle(params.paragraph ? TextInputStyle.Paragraph : TextInputStyle.Short)
    .setPlaceholder(params.placeholder)
    .setRequired(params.required ?? false);
  if (params.maxLength) input.setMaxLength(params.maxLength);
  return new ActionRowBuilder<TextInputBuilder>().addComponents(input);
}

function backButton(entity: MgmtEntity, actorId: string): ButtonBuilder {
  return new ButtonBuilder()
    .setCustomId(`${MGMT_PREFIX}${entity}:go:b:${actorId}`)
    .setLabel('Kembali')
    .setStyle(ButtonStyle.Secondary);
}

export function buildManageHubPanel(entity: MgmtEntity, actorId: string): MgmtPanelPayload {
  const cfg = ENTITY_CONFIG[entity];
  const embed = createThemeEmbed('info', cfg.title, GLYPHS.spark).setDescription(
    [
      `${badge(cfg.label)} ${badge('interactive')}`,
      '',
      sectionLabel('pilih aksi'),
      `${GLYPHS.pointer} **Create** ${GLYPHS.dot} Buat ${cfg.label} baru (AI atau manual)`,
      `${GLYPHS.pointer} **Edit** ${GLYPHS.dot} Ubah nama, akses, atau pengaturan ${cfg.label}`,
      `${GLYPHS.pointer} **Delete** ${GLYPHS.dot} Hapus ${cfg.label} dari server`,
      '',
      subtext(`Klik salah satu tombol di bawah untuk melanjutkan.`),
    ].join('\n'),
  );

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`${MGMT_PREFIX}${entity}:go:c:${actorId}`)
      .setLabel('Create')
      .setEmoji('➕')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(`${MGMT_PREFIX}${entity}:go:e:${actorId}`)
      .setLabel('Edit')
      .setEmoji('✏️')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(`${MGMT_PREFIX}${entity}:go:d:${actorId}`)
      .setLabel('Delete')
      .setEmoji('🗑️')
      .setStyle(ButtonStyle.Danger),
  );

  return { embeds: [embed], components: [row] };
}

function buildCategoryPickerPanel(
  mode: 'e' | 'd',
  actorId: string,
  catId: string,
  roleId: string,
): MgmtPanelPayload {
  const selectedCat = catId !== '0' ? `<#${catId}>` : '`Belum dipilih`';
  const selectedRole = roleId !== '0' ? `<@&${roleId}>` : '`@everyone`';
  const isEdit = mode === 'e';

  const embed = createThemeEmbed(isEdit ? 'info' : 'warning', isEdit ? 'Edit Category' : 'Delete Category', GLYPHS.anchor)
    .setDescription(
      [
        `${badge('category')} ${badge(isEdit ? 'edit' : 'delete')}`,
        '',
        `${GLYPHS.pointer} **Category:** ${selectedCat}`,
        ...(isEdit ? [`${GLYPHS.branch} **Target Role:** ${selectedRole}`] : []),
        '',
        subtext(
          isEdit
            ? 'Pilih category dulu lalu klik Buka Form Edit.'
            : 'Pilih category yang akan dihapus lalu konfirmasi.',
        ),
      ].join('\n'),
    );

  const catSelect = new ChannelSelectMenuBuilder()
    .setCustomId(`${MGMT_PREFIX}cat:st:${mode}:${actorId}:${roleId}`)
    .setPlaceholder('Pilih category...')
    .addChannelTypes(ChannelType.GuildCategory)
    .setMinValues(1)
    .setMaxValues(1);
  if (catId !== '0') catSelect.setDefaultChannels(catId);

  const rows: MgmtPanelPayload['components'] = [
    new ActionRowBuilder<ChannelSelectMenuBuilder>().addComponents(catSelect),
  ];

  if (isEdit) {
    const roleSelect = new RoleSelectMenuBuilder()
      .setCustomId(`${MGMT_PREFIX}cat:sr:${mode}:${actorId}:${catId}`)
      .setPlaceholder('Target role permission (opsional, default @everyone)')
      .setMinValues(0)
      .setMaxValues(1);
    if (roleId !== '0') roleSelect.setDefaultRoles(roleId);
    rows.push(new ActionRowBuilder<RoleSelectMenuBuilder>().addComponents(roleSelect));
  }

  const actionBtn = isEdit
    ? new ButtonBuilder()
        .setCustomId(`${MGMT_PREFIX}cat:form:e:${actorId}:${catId}:0:${roleId}`)
        .setLabel('Buka Form Edit')
        .setStyle(ButtonStyle.Primary)
        .setDisabled(catId === '0')
    : new ButtonBuilder()
        .setCustomId(`${MGMT_PREFIX}cat:do:d:${actorId}:${catId}`)
        .setLabel('Hapus Category')
        .setStyle(ButtonStyle.Danger)
        .setDisabled(catId === '0');

  rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(actionBtn, backButton('cat', actorId)));
  return { embeds: [embed], components: rows };
}

function buildChannelPickerPanel(
  mode: MgmtMode,
  actorId: string,
  chId: string,
  catId: string,
  roleId: string,
): MgmtPanelPayload {
  const targetLabel = chId !== '0' ? `<#${chId}>` : '`Belum dipilih`';
  const catLabel = catId !== '0' ? `<#${catId}>` : mode === 'c' ? '`Top-level`' : '`Tidak diubah`';
  const roleLabel = roleId !== '0' ? `<@&${roleId}>` : '`@everyone`';
  const titleMap: Record<MgmtMode, string> = {
    c: 'Create Channel',
    e: 'Edit Channel',
    d: 'Delete Channel',
  };

  const lines = [
    `${badge('channel')} ${badge(mode === 'c' ? 'create' : mode === 'e' ? 'edit' : 'delete')}`,
    '',
    ...(mode !== 'c' ? [`${GLYPHS.pointer} **Target Channel:** ${targetLabel}`] : []),
    ...(mode !== 'd'
      ? [
          `${GLYPHS.branch} **Category:** ${catLabel}`,
          `${GLYPHS.branch} **Target Role:** ${roleLabel}`,
        ]
      : []),
    '',
    subtext(
      mode === 'c'
        ? 'Opsional pilih category & role, lalu klik Buka Form Create.'
        : mode === 'e'
          ? 'Pilih channel target, lalu pilih Sync cepat atau Buka Form Edit.'
          : 'Pilih channel yang ingin dihapus lalu konfirmasi.',
    ),
  ];

  const embed = createThemeEmbed(mode === 'd' ? 'warning' : 'info', titleMap[mode], GLYPHS.anchor)
    .setDescription(lines.join('\n'));

  const rows: MgmtPanelPayload['components'] = [];

  if (mode !== 'c') {
    const chSelect = new ChannelSelectMenuBuilder()
      .setCustomId(`${MGMT_PREFIX}ch:st:${mode}:${actorId}:${catId}:${roleId}`)
      .setPlaceholder('Pilih channel target...')
      .addChannelTypes(
        ChannelType.GuildText,
        ChannelType.GuildVoice,
        ChannelType.GuildAnnouncement,
        ChannelType.GuildForum,
      )
      .setMinValues(1)
      .setMaxValues(1);
    if (chId !== '0') chSelect.setDefaultChannels(chId);
    rows.push(new ActionRowBuilder<ChannelSelectMenuBuilder>().addComponents(chSelect));
  }

  if (mode !== 'd') {
    const catSelect = new ChannelSelectMenuBuilder()
      .setCustomId(`${MGMT_PREFIX}ch:sp:${mode}:${actorId}:${chId}:${roleId}`)
      .setPlaceholder(mode === 'c' ? 'Masukkan ke category (opsional)' : 'Pindah ke category (opsional)')
      .addChannelTypes(ChannelType.GuildCategory)
      .setMinValues(0)
      .setMaxValues(1);
    if (catId !== '0') catSelect.setDefaultChannels(catId);
    rows.push(new ActionRowBuilder<ChannelSelectMenuBuilder>().addComponents(catSelect));

    const roleSelect = new RoleSelectMenuBuilder()
      .setCustomId(`${MGMT_PREFIX}ch:sr:${mode}:${actorId}:${chId}:${catId}`)
      .setPlaceholder('Target role permission (opsional, default @everyone)')
      .setMinValues(0)
      .setMaxValues(1);
    if (roleId !== '0') roleSelect.setDefaultRoles(roleId);
    rows.push(new ActionRowBuilder<RoleSelectMenuBuilder>().addComponents(roleSelect));
  }

  const buttonRow = new ActionRowBuilder<ButtonBuilder>();
  if (mode === 'c') {
    buttonRow.addComponents(
      new ButtonBuilder()
        .setCustomId(`${MGMT_PREFIX}ch:form:c:${actorId}:0:${catId}:${roleId}`)
        .setLabel('Buka Form Create')
        .setStyle(ButtonStyle.Success),
    );
  } else if (mode === 'e') {
    buttonRow.addComponents(
      new ButtonBuilder()
        .setCustomId(`${MGMT_PREFIX}ch:form:e:${actorId}:${chId}:${catId}:${roleId}`)
        .setLabel('Buka Form Edit')
        .setStyle(ButtonStyle.Primary)
        .setDisabled(chId === '0'),
      new ButtonBuilder()
        .setCustomId(`${MGMT_PREFIX}ch:do:s:${actorId}:${chId}:${catId}`)
        .setLabel('Sync Category')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(chId === '0'),
      new ButtonBuilder()
        .setCustomId(`${MGMT_PREFIX}ch:do:u:${actorId}:${chId}`)
        .setLabel('Lepas Category')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(chId === '0'),
    );
  } else {
    buttonRow.addComponents(
      new ButtonBuilder()
        .setCustomId(`${MGMT_PREFIX}ch:do:d:${actorId}:${chId}`)
        .setLabel('Hapus Channel')
        .setStyle(ButtonStyle.Danger)
        .setDisabled(chId === '0'),
    );
  }
  buttonRow.addComponents(backButton('ch', actorId));
  rows.push(buttonRow);

  return { embeds: [embed], components: rows };
}

function buildRolePickerPanel(mode: 'e' | 'd', actorId: string, roleId: string): MgmtPanelPayload {
  const isEdit = mode === 'e';
  const roleLabel = roleId !== '0' ? `<@&${roleId}>` : '`Belum dipilih`';

  const embed = createThemeEmbed(isEdit ? 'info' : 'warning', isEdit ? 'Edit Role' : 'Delete Role', GLYPHS.anchor)
    .setDescription(
      [
        `${badge('role')} ${badge(isEdit ? 'edit' : 'delete')}`,
        '',
        `${GLYPHS.pointer} **Role:** ${roleLabel}`,
        '',
        subtext(
          isEdit
            ? 'Pilih role yang ingin diubah lalu klik Buka Form Edit.'
            : 'Pilih role yang ingin dihapus lalu konfirmasi.',
        ),
      ].join('\n'),
    );

  const roleSelect = new RoleSelectMenuBuilder()
    .setCustomId(`${MGMT_PREFIX}rl:st:${mode}:${actorId}`)
    .setPlaceholder('Pilih role...')
    .setMinValues(1)
    .setMaxValues(1);
  if (roleId !== '0') roleSelect.setDefaultRoles(roleId);

  const actionBtn = isEdit
    ? new ButtonBuilder()
        .setCustomId(`${MGMT_PREFIX}rl:form:e:${actorId}:${roleId}`)
        .setLabel('Buka Form Edit')
        .setStyle(ButtonStyle.Primary)
        .setDisabled(roleId === '0')
    : new ButtonBuilder()
        .setCustomId(`${MGMT_PREFIX}rl:do:d:${actorId}:${roleId}`)
        .setLabel('Hapus Role')
        .setStyle(ButtonStyle.Danger)
        .setDisabled(roleId === '0');

  return {
    embeds: [embed],
    components: [
      new ActionRowBuilder<RoleSelectMenuBuilder>().addComponents(roleSelect),
      new ActionRowBuilder<ButtonBuilder>().addComponents(actionBtn, backButton('rl', actorId)),
    ],
  };
}

function buildCategoryModal(mode: 'c' | 'e', catId: string, roleId: string): ModalBuilder {
  const isEdit = mode === 'e';
  return new ModalBuilder()
    .setCustomId(`${MGMT_PREFIX}cat:m:${mode}:${catId}:0:${roleId}`)
    .setTitle(isEdit ? 'Edit Category' : 'Create Category')
    .addComponents(
      buildInputRow({
        id: 'deskripsi',
        label: 'Deskripsi AI (opsional)',
        placeholder: isEdit
          ? 'Contoh: ubah jadi private khusus staff'
          : 'Contoh: category info akses hanya bisa dilihat, isi channel rules & welcome',
        paragraph: true,
        maxLength: 2000,
      }),
      buildInputRow({
        id: 'name',
        label: 'Nama Category (manual / override AI)',
        placeholder: 'Contoh: Server Information',
        maxLength: 100,
      }),
      buildInputRow({
        id: 'preset',
        label: 'Preset Akses (opsional)',
        placeholder: 'public / private / readonly / staff-only',
        maxLength: 30,
      }),
      buildInputRow({
        id: 'allow',
        label: 'Permission ALLOW (opsional)',
        placeholder: 'Misal: ViewChannel, ReadMessageHistory',
        maxLength: 300,
      }),
      buildInputRow({
        id: 'deny',
        label: 'Permission DENY (opsional)',
        placeholder: 'Misal: SendMessages, AddReactions',
        maxLength: 300,
      }),
    );
}

function buildChannelModal(mode: 'c' | 'e', chId: string, catId: string, roleId: string): ModalBuilder {
  const isEdit = mode === 'e';
  return new ModalBuilder()
    .setCustomId(`${MGMT_PREFIX}ch:m:${mode}:${chId}:${catId}:${roleId}`)
    .setTitle(isEdit ? 'Edit Channel' : 'Create Channel')
    .addComponents(
      buildInputRow({
        id: 'deskripsi',
        label: 'Deskripsi AI (opsional)',
        placeholder: isEdit
          ? 'Contoh: sinkronisasi akses dengan kategorinya / ubah topik jadi aturan server'
          : 'Contoh: channel text rules read-only untuk semua member',
        paragraph: true,
        maxLength: 2000,
      }),
      buildInputRow({
        id: 'name',
        label: 'Nama Channel (manual / override AI)',
        placeholder: 'Contoh: take role atau 🎮 gaming',
        maxLength: 100,
      }),
      buildInputRow({
        id: isEdit ? 'emoji' : 'type',
        label: isEdit ? 'Emoji Awalan (opsional)' : 'Tipe Channel (opsional, default text)',
        placeholder: isEdit ? 'Contoh: 🔥' : 'text / voice / announcement / forum',
        maxLength: 30,
      }),
      buildInputRow({
        id: 'topic',
        label: 'Topik Channel (opsional, "reset" untuk hapus)',
        placeholder: 'Deskripsi singkat channel...',
        maxLength: 1024,
      }),
      buildInputRow({
        id: 'akses',
        label: 'Akses / Preset Permission (opsional)',
        placeholder: 'public / private / readonly / staff-only atau allow:...; deny:...',
        maxLength: 300,
      }),
    );
}

function buildRoleModal(mode: 'c' | 'e', roleId: string): ModalBuilder {
  const isEdit = mode === 'e';
  return new ModalBuilder()
    .setCustomId(`${MGMT_PREFIX}rl:m:${mode}:${roleId}`)
    .setTitle(isEdit ? 'Edit Role' : 'Create Role')
    .addComponents(
      buildInputRow({
        id: 'deskripsi',
        label: 'Deskripsi AI (opsional)',
        placeholder: isEdit
          ? 'Contoh: ubah warna jadi biru langit dan tambah akses ManageMessages'
          : 'Contoh: buat role VIP warna ungu dengan hoist aktif',
        paragraph: true,
        maxLength: 2000,
      }),
      buildInputRow({
        id: 'name',
        label: 'Nama Role (manual / override AI)',
        placeholder: 'Contoh: vip member',
        maxLength: 100,
      }),
      buildInputRow({
        id: 'emoji',
        label: 'Emoji Awalan (opsional)',
        placeholder: 'Contoh: 💎',
        maxLength: 16,
      }),
      buildInputRow({
        id: 'permissions',
        label: 'Permissions (opsional)',
        placeholder: 'admin / mod / member / none atau ViewChannel,ManageMessages',
        maxLength: 300,
      }),
      buildInputRow({
        id: 'color',
        label: 'Warna Hex & Opsi Hoist/Mention (opsional)',
        placeholder: 'Misal: #A855F7, hoist, mentionable (atau reset)',
        maxLength: 100,
      }),
    );
}

export function isManageFastComponent(customId: string): boolean {
  if (!customId.startsWith(MGMT_PREFIX)) return false;
  const action = customId.split(':')[2];
  return action === 'go' || action === 'st' || action === 'sp' || action === 'sr' || action === 'form';
}

export function tryHandleManageFastInteraction(params: {
  actorId: string;
  memberPermissionBits: bigint | null;
  customId: string;
  values: string[];
  policy: AppUseCases['accessPolicy'];
}): FastMgmtOutcome | null {
  if (!isManageFastComponent(params.customId)) return null;

  const [, rawEntity, action, mode, ownerId, id1 = '0', id2 = '0', id3 = '0'] =
    params.customId.split(':');
  const entity = rawEntity as MgmtEntity;
  assertMgmtAccess(entity, params.actorId, ownerId, params.memberPermissionBits, params.policy);

  if (action === 'go') {
    if (mode === 'b') {
      return { kind: 'update', ...buildManageHubPanel(entity, params.actorId) };
    }
    if (mode === 'c' && ENTITY_CONFIG[entity].createImmediateModal) {
      return {
        kind: 'modal',
        modal: entity === 'cat' ? buildCategoryModal('c', '0', '0') : buildRoleModal('c', '0'),
      };
    }
    if (entity === 'cat') {
      return { kind: 'update', ...buildCategoryPickerPanel(mode as 'e' | 'd', params.actorId, '0', '0') };
    }
    if (entity === 'ch') {
      return {
        kind: 'update',
        ...buildChannelPickerPanel(mode as MgmtMode, params.actorId, '0', '0', '0'),
      };
    }
    return { kind: 'update', ...buildRolePickerPanel(mode as 'e' | 'd', params.actorId, '0') };
  }

  if (action === 'st' || action === 'sp' || action === 'sr') {
    const picked = params.values[0] ?? '0';
    if (entity === 'cat') {
      const nextCat = action === 'st' ? picked : id1;
      const nextRole = action === 'sr' ? picked : id1;
      return {
        kind: 'update',
        ...buildCategoryPickerPanel(mode as 'e' | 'd', params.actorId, nextCat, nextRole),
      };
    }
    if (entity === 'ch') {
      const nextCh = action === 'st' ? picked : id1;
      const nextCat = action === 'sp' ? picked : action === 'st' ? id1 : id2;
      const nextRole = action === 'sr' ? picked : id2;
      return {
        kind: 'update',
        ...buildChannelPickerPanel(mode as MgmtMode, params.actorId, nextCh, nextCat, nextRole),
      };
    }
    return { kind: 'update', ...buildRolePickerPanel(mode as 'e' | 'd', params.actorId, picked) };
  }

  if (action === 'form') {
    if (entity === 'cat') {
      return { kind: 'modal', modal: buildCategoryModal('e', id1, id3) };
    }
    if (entity === 'ch') {
      return { kind: 'modal', modal: buildChannelModal(mode as 'c' | 'e', id1, id2, id3) };
    }
    return { kind: 'modal', modal: buildRoleModal('e', id1) };
  }

  throw new ValidationError('Komponen manajemen tidak dikenali.');
}

export async function handleManageExecuteComponent(params: {
  guildId: string;
  channelId: string | null;
  everyoneRoleId: string;
  actorId: string;
  memberPermissionBits: bigint | null;
  customId: string;
  useCases: AppUseCases;
}): Promise<{ embeds: EmbedBuilder[] }> {
  const [, rawEntity, action, mode, ownerId, targetId = '0', catId = '0'] =
    params.customId.split(':');
  const entity = rawEntity as MgmtEntity;
  assertMgmtAccess(
    entity,
    params.actorId,
    ownerId,
    params.memberPermissionBits,
    params.useCases.accessPolicy,
  );

  if (action !== 'do' || targetId === '0') {
    throw new ValidationError('Target aksi tidak valid.');
  }

  if (entity === 'cat' && mode === 'd') {
    const deleted = await params.useCases.manageChannels.deleteChannel({
      guildId: params.guildId,
      channelId: targetId,
      isCategory: true,
    });
    return {
      embeds: [
        formatDeletedTargetEmbed({
          title: 'Category Deleted',
          badgeLabel: 'category',
          name: deleted.name,
          targetId: deleted.channelId,
          note: 'Category berhasil dihapus permanen.',
        }),
      ],
    };
  }

  if (entity === 'ch') {
    if (mode === 'd') {
      const deleted = await params.useCases.manageChannels.deleteChannel({
        guildId: params.guildId,
        channelId: targetId,
        isCategory: false,
        currentChannelId: params.channelId,
      });
      return {
        embeds: [
          formatDeletedTargetEmbed({
            title: 'Channel Deleted',
            badgeLabel: deleted.kind,
            name: deleted.name,
            targetId: deleted.channelId,
            note: 'Channel berhasil dihapus permanen.',
          }),
        ],
      };
    }

    if (mode === 's' || mode === 'u') {
      const { channel, reasoning } = await params.useCases.manageChannels.edit({
        guildId: params.guildId,
        channelId: targetId,
        everyoneRoleId: params.everyoneRoleId,
        isCategory: false,
        descriptionPrompt: null,
        name: null,
        emoji: null,
        parentId: mode === 's' && catId !== '0' ? catId : null,
        removeCategory: mode === 'u',
        syncCategory: mode === 's',
        topic: null,
        preset: null,
        targetRoleId: null,
        allowRaw: null,
        denyRaw: null,
      });
      return { embeds: [formatEditedChannelEmbed(channel, reasoning)] };
    }
  }

  if (entity === 'rl' && mode === 'd') {
    const deleted = await params.useCases.manageRoles.deleteRole(params.guildId, targetId);
    return {
      embeds: [
        formatDeletedTargetEmbed({
          title: 'Role Deleted',
          badgeLabel: 'role manager',
          name: deleted.name,
          targetId: deleted.roleId,
          note: 'Role berhasil dihapus permanen dari server.',
        }),
      ],
    };
  }

  throw new ValidationError('Aksi tidak dikenali.');
}

function parsePresetOrNull(raw: string | null): ChannelPreset | null {
  if (!raw) return null;
  const norm = raw.trim().toLowerCase();
  if (norm === 'public' || norm === 'private' || norm === 'readonly' || norm === 'staff-only') {
    return norm;
  }
  if (norm === 'read-only') return 'readonly';
  if (norm === 'staff' || norm === 'staff only') return 'staff-only';
  return null;
}

function parseAccessField(raw: string | null): {
  preset: ChannelPreset | null;
  allowRaw: string | null;
  denyRaw: string | null;
} {
  if (!raw?.trim()) return { preset: null, allowRaw: null, denyRaw: null };
  const trimmed = raw.trim();
  const preset = parsePresetOrNull(trimmed);
  if (preset) return { preset, allowRaw: null, denyRaw: null };

  let allowRaw: string | null = null;
  let denyRaw: string | null = null;
  const allowMatch = trimmed.match(/allow\s*:\s*([^;|]+)/i);
  const denyMatch = trimmed.match(/deny\s*:\s*([^;|]+)/i);
  if (allowMatch || denyMatch) {
    allowRaw = allowMatch?.[1]?.trim() || null;
    denyRaw = denyMatch?.[1]?.trim() || null;
    return { preset: null, allowRaw, denyRaw };
  }

  return { preset: null, allowRaw: trimmed, denyRaw: null };
}

function parseChannelKindInput(raw: string | null): ChannelKind | null {
  if (!raw?.trim()) return null;
  const norm = raw.trim().toLowerCase();
  if (norm === 'text' || norm === 'voice' || norm === 'announcement' || norm === 'forum') {
    return norm;
  }
  throw new ValidationError('Tipe channel harus salah satu dari: `text`, `voice`, `announcement`, atau `forum`.');
}

function parseRoleColorAndFlags(raw: string | null): {
  colorRaw: string | null;
  hoist: boolean | null;
  mentionable: boolean | null;
} {
  if (!raw?.trim()) return { colorRaw: null, hoist: null, mentionable: null };
  const tokens = raw
    .split(/[\s,|;]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  let hoist: boolean | null = null;
  let mentionable: boolean | null = null;
  let colorRaw: string | null = null;

  for (const token of tokens) {
    const low = token.toLowerCase();
    if (low === 'hoist' || low === 'pisah') {
      hoist = true;
    } else if (low === 'no-hoist' || low === 'nohoist') {
      hoist = false;
    } else if (low === 'mentionable' || low === 'mention') {
      mentionable = true;
    } else if (low === 'no-mention' || low === 'nomention') {
      mentionable = false;
    } else if (!colorRaw) {
      colorRaw = token;
    }
  }

  return { colorRaw, hoist, mentionable };
}

export function extractModalFields(
  interaction: ModalSubmitInteraction | APIModalSubmitInteraction,
): Record<string, string | null> {
  const result: Record<string, string | null> = {};
  if ('fields' in interaction && interaction.fields) {
    for (const [id, comp] of interaction.fields.fields) {
      if ('value' in comp && typeof comp.value === 'string') {
        result[id] = comp.value.trim() || null;
      }
    }
    return result;
  }

  const rows = (interaction as APIModalSubmitInteraction).data.components ?? [];
  for (const row of rows) {
    if (!('components' in row) || !Array.isArray(row.components)) continue;
    for (const item of row.components) {
      if ('custom_id' in item && 'value' in item && typeof item.value === 'string') {
        result[item.custom_id] = item.value.trim() || null;
      }
    }
  }
  return result;
}

export async function handleManageModalSubmit(params: {
  guildId: string;
  everyoneRoleId: string;
  actorId: string;
  memberPermissionBits: bigint | null;
  customId: string;
  fields: Record<string, string | null>;
  useCases: AppUseCases;
}): Promise<{ embeds: EmbedBuilder[] }> {
  const [, rawEntity, action, mode, targetId = '0', catId = '0', roleId = '0'] =
    params.customId.split(':');
  if (action !== 'm') {
    throw new ValidationError('Form submit tidak dikenali.');
  }
  const entity = rawEntity as MgmtEntity;
  assertMgmtAccess(
    entity,
    params.actorId,
    undefined,
    params.memberPermissionBits,
    params.useCases.accessPolicy,
  );

  const f = params.fields;
  const targetRoleId = roleId !== '0' ? roleId : null;
  const parentId = catId !== '0' ? catId : null;

  if (entity === 'cat') {
    const presetRaw = f.preset ?? null;
    const preset = parsePresetOrNull(presetRaw);
    if (presetRaw && !preset) {
      throw new ValidationError('Preset harus salah satu dari: `public`, `private`, `readonly`, atau `staff-only`.');
    }

    if (mode === 'c') {
      const { channels, reasonings } = await params.useCases.manageChannels.create({
        guildId: params.guildId,
        everyoneRoleId: params.everyoneRoleId,
        descriptionPrompt: f.deskripsi ?? null,
        name: f.name ?? null,
        kind: 'category',
        isCategory: true,
        parentId: null,
        topic: null,
        preset,
        targetRoleId,
        allowRaw: f.allow ?? null,
        denyRaw: f.deny ?? null,
      });
      return { embeds: [formatCreatedChannelsEmbed(channels, reasonings)] };
    }

    const { channel, reasoning } = await params.useCases.manageChannels.edit({
      guildId: params.guildId,
      channelId: targetId,
      everyoneRoleId: params.everyoneRoleId,
      isCategory: true,
      descriptionPrompt: f.deskripsi ?? null,
      name: f.name ?? null,
      emoji: null,
      parentId: null,
      removeCategory: false,
      topic: null,
      preset,
      targetRoleId,
      allowRaw: f.allow ?? null,
      denyRaw: f.deny ?? null,
    });
    return { embeds: [formatEditedChannelEmbed(channel, reasoning)] };
  }

  if (entity === 'ch') {
    const { preset, allowRaw, denyRaw } = parseAccessField(f.akses ?? null);
    if (mode === 'c') {
      const { channels, reasonings } = await params.useCases.manageChannels.create({
        guildId: params.guildId,
        everyoneRoleId: params.everyoneRoleId,
        descriptionPrompt: f.deskripsi ?? null,
        name: f.name ?? null,
        kind: parseChannelKindInput(f.type ?? null),
        isCategory: false,
        parentId,
        topic: f.topic ?? null,
        preset,
        targetRoleId,
        allowRaw,
        denyRaw,
      });
      return { embeds: [formatCreatedChannelsEmbed(channels, reasonings)] };
    }

    const { channel, reasoning } = await params.useCases.manageChannels.edit({
      guildId: params.guildId,
      channelId: targetId,
      everyoneRoleId: params.everyoneRoleId,
      isCategory: false,
      descriptionPrompt: f.deskripsi ?? null,
      name: f.name ?? null,
      emoji: f.emoji ?? null,
      parentId,
      removeCategory: false,
      topic: f.topic ?? null,
      preset,
      targetRoleId,
      allowRaw,
      denyRaw,
    });
    return { embeds: [formatEditedChannelEmbed(channel, reasoning)] };
  }

  const { colorRaw, hoist, mentionable } = parseRoleColorAndFlags(f.color ?? null);
  if (mode === 'c') {
    const { roles, reasonings } = await params.useCases.manageRoles.createRoles({
      guildId: params.guildId,
      descriptionPrompt: f.deskripsi ?? null,
      name: f.name ?? null,
      emoji: f.emoji ?? null,
      permissionsRaw: f.permissions ?? null,
      colorRaw,
      hoist,
      mentionable,
    });
    return { embeds: [formatCreatedRolesEmbed(roles, reasonings)] };
  }

  const { role, reasoning } = await params.useCases.manageRoles.editRole({
    guildId: params.guildId,
    roleId: targetId,
    descriptionPrompt: f.deskripsi ?? null,
    name: f.name ?? null,
    emoji: f.emoji ?? null,
    permissionsRaw: f.permissions ?? null,
    colorRaw,
    hoist,
    mentionable,
  });
  return { embeds: [formatEditedRoleEmbed(role, reasoning)] };
}
