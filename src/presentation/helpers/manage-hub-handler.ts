import {
  ActionRowBuilder,
  type APIModalSubmitInteraction,
  ButtonBuilder,
  ButtonStyle,
  ChannelSelectMenuBuilder,
  ChannelType,
  ComponentType,
  type EmbedBuilder,
  LabelBuilder,
  ModalBuilder,
  type ModalSubmitInteraction,
  RoleSelectMenuBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';
import type { TempVoiceCreateSetup } from '../../application/use-cases/manage-channels.use-case.js';
import { sanitizeSingleEmoji } from '../../application/validation/channel-naming.js';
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
  formatBulkDeletedTargetsEmbed,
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

const ENTITY_CONFIG: Record<MgmtEntity, { commandName: string; title: string; label: string }> = {
  cat: { commandName: 'category', title: 'Category Manager', label: 'category' },
  ch: { commandName: 'channel', title: 'Channel Manager', label: 'channel' },
  rl: { commandName: 'role', title: 'Role Manager', label: 'role' },
};

const PRESET_OPTIONS = [
  { label: 'Public (Terbuka)', value: 'public' },
  { label: 'Private (Target Role & Admin)', value: 'private' },
  { label: 'Read-Only (Hanya Baca)', value: 'readonly' },
  { label: 'Staff Only', value: 'staff-only' },
] as const;

export interface MgmtPanelPayload {
  embeds: EmbedBuilder[];
  components: Array<
    ActionRowBuilder<
      ButtonBuilder | ChannelSelectMenuBuilder | RoleSelectMenuBuilder | StringSelectMenuBuilder
    >
  >;
}

export type FastMgmtOutcome =
  | ({ kind: 'update' } & MgmtPanelPayload)
  | { kind: 'modal'; modal: ModalBuilder };

export interface ExtractedModalData {
  text: Record<string, string | null>;
  selects: Record<string, string[]>;
}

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

function textLabel(params: {
  id: string;
  label: string;
  placeholder: string;
  paragraph?: boolean;
  maxLength?: number;
  required?: boolean;
}): LabelBuilder {
  const input = new TextInputBuilder()
    .setCustomId(params.id)
    .setStyle(params.paragraph ? TextInputStyle.Paragraph : TextInputStyle.Short)
    .setPlaceholder(params.placeholder)
    .setRequired(params.required ?? false);
  if (params.maxLength) input.setMaxLength(params.maxLength);

  return new LabelBuilder().setLabel(params.label).setTextInputComponent(input);
}

export function buildManageHubPanel(entity: MgmtEntity, actorId: string): MgmtPanelPayload {
  const cfg = ENTITY_CONFIG[entity];
  const embed = createThemeEmbed('info', cfg.title, GLYPHS.spark).setDescription(
    [
      `${badge(cfg.label)} ${badge('interactive')}`,
      '',
      sectionLabel('pilih aksi'),
      `${GLYPHS.pointer} **Create** ${GLYPHS.dot} Buka form pembuatan ${cfg.label} (AI atau manual)`,
      `${GLYPHS.pointer} **Edit** ${GLYPHS.dot} Buka form edit ${cfg.label} yang sudah ada`,
      `${GLYPHS.pointer} **Delete** ${GLYPHS.dot} Pilih dan hapus ${cfg.label} dari server`,
      '',
      subtext('Klik salah satu tombol di bawah untuk melanjutkan.'),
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

interface CategoryChildOption {
  id: string;
  name: string;
  parentId: string | null;
}

function buildChannelDeleteModal(): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(`${MGMT_PREFIX}ch:m:d`)
    .setTitle('Delete Channels')
    .addLabelComponents(
      new LabelBuilder()
        .setLabel('Pilih Channel untuk Dihapus')
        .setChannelSelectMenuComponent(
          new ChannelSelectMenuBuilder()
            .setCustomId('targets')
            .setPlaceholder('Centang 1 atau lebih channel...')
            .addChannelTypes(
              ChannelType.GuildText,
              ChannelType.GuildVoice,
              ChannelType.GuildAnnouncement,
              ChannelType.GuildForum,
            )
            .setMinValues(1)
            .setMaxValues(25)
            .setRequired(true),
        ),
    );
}

function buildDeleteCategoryPanel(params: {
  actorId: string;
  selectedCategoryIds: string[];
  childChannels: CategoryChildOption[];
  selectedChannelIds: string[];
}): MgmtPanelPayload {
  const catLabel =
    params.selectedCategoryIds.length > 0
      ? params.selectedCategoryIds.map((id) => `<#${id}>`).join(', ')
      : '`Belum dipilih`';
  const chLabel =
    params.selectedChannelIds.length > 0
      ? params.selectedChannelIds.map((id) => `<#${id}>`).join(', ')
      : params.childChannels.length > 0
        ? '`Opsional: centang channel di bawah jika ingin ikut dihapus`'
        : '`Tidak ada channel di category terpilih`';

  const embed = createThemeEmbed('warning', 'Delete Category', GLYPHS.anchor).setDescription(
    [
      `${badge('category')} ${badge('multi-delete')}`,
      '',
      `${GLYPHS.pointer} **Category (${params.selectedCategoryIds.length}):** ${catLabel}`,
      `${GLYPHS.branch} **Channel (${params.selectedChannelIds.length}):** ${chLabel}`,
      '',
      subtext('Pilih 1 atau lebih category, lalu centang channel di dalamnya bila ingin ikut dihapus.'),
    ].join('\n'),
  );

  const categoryMenu = new ChannelSelectMenuBuilder()
    .setCustomId(`${MGMT_PREFIX}cat:st:d:${params.actorId}`)
    .setPlaceholder('Pilih 1 atau lebih category...')
    .addChannelTypes(ChannelType.GuildCategory)
    .setMinValues(1)
    .setMaxValues(10);
  if (params.selectedCategoryIds.length > 0) {
    categoryMenu.setDefaultChannels(...params.selectedCategoryIds.slice(0, 10));
  }

  const rows: MgmtPanelPayload['components'] = [
    new ActionRowBuilder<ChannelSelectMenuBuilder>().addComponents(categoryMenu),
  ];

  if (params.childChannels.length > 0) {
    const visibleChildren = params.childChannels.slice(0, 25);
    const selectedSet = new Set(params.selectedChannelIds);
    const childMenu = new StringSelectMenuBuilder()
      .setCustomId(`${MGMT_PREFIX}cat:sc:d:${params.actorId}`)
      .setPlaceholder('Pilih channel yang ikut dihapus (bisa >1)...')
      .setMinValues(0)
      .setMaxValues(visibleChildren.length)
      .addOptions(
        visibleChildren.map((ch) => ({
          label: ch.name.slice(0, 100),
          value: ch.id,
          default: selectedSet.has(ch.id),
        })),
      );
    rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(childMenu));
  }

  rows.push(
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`${MGMT_PREFIX}cat:do:d:${params.actorId}`)
        .setLabel('Hapus Terpilih')
        .setStyle(ButtonStyle.Danger)
        .setDisabled(params.selectedCategoryIds.length === 0 && params.selectedChannelIds.length === 0),
      new ButtonBuilder()
        .setCustomId(`${MGMT_PREFIX}cat:go:b:${params.actorId}`)
        .setLabel('Kembali')
        .setStyle(ButtonStyle.Secondary),
    ),
  );

  return { embeds: [embed], components: rows };
}

export function extractCategoryDeleteSelections(messageComponents: unknown): {
  categoryIds: string[];
  channelIds: string[];
} {
  if (!Array.isArray(messageComponents)) return { categoryIds: [], channelIds: [] };
  const categoryIds: string[] = [];
  const channelIds: string[] = [];

  for (const row of messageComponents) {
    const rawRow = row as { components?: Array<Record<string, unknown>> };
    for (const comp of rawRow.components ?? []) {
      const customId = String(comp.custom_id ?? comp.customId ?? '');
      if (customId.startsWith(`${MGMT_PREFIX}cat:st:d:`)) {
        const defaults = (comp.default_values ?? comp.defaultValues) as Array<{ id?: string }> | undefined;
        for (const item of defaults ?? []) {
          if (item.id) categoryIds.push(item.id);
        }
      } else if (customId.startsWith(`${MGMT_PREFIX}cat:sc:d:`)) {
        const options = comp.options as Array<{ value?: string; default?: boolean }> | undefined;
        for (const opt of options ?? []) {
          if (opt.default && opt.value) channelIds.push(opt.value);
        }
      }
    }
  }

  return { categoryIds, channelIds };
}

function buildDeletePickerPanel(
  entity: MgmtEntity,
  actorId: string,
  targetId: string,
): MgmtPanelPayload {
  const isRole = entity === 'rl';
  const isCategory = entity === 'cat';
  const targetMention =
    targetId === '0' ? '`Belum dipilih`' : isRole ? `<@&${targetId}>` : `<#${targetId}>`;
  const title = isCategory ? 'Delete Category' : isRole ? 'Delete Role' : 'Delete Channel';
  const label = ENTITY_CONFIG[entity].label;

  const embed = createThemeEmbed('warning', title, GLYPHS.anchor).setDescription(
    [
      `${badge(label)} ${badge('delete')}`,
      '',
      `${GLYPHS.pointer} **Target:** ${targetMention}`,
      '',
      subtext(`Pilih ${label} di bawah lalu klik Hapus ${label} untuk konfirmasi.`),
    ].join('\n'),
  );

  const selectMenu = isRole
    ? new RoleSelectMenuBuilder()
        .setCustomId(`${MGMT_PREFIX}${entity}:st:d:${actorId}`)
        .setPlaceholder('Pilih role yang ingin dihapus...')
        .setMinValues(1)
        .setMaxValues(1)
    : new ChannelSelectMenuBuilder()
        .setCustomId(`${MGMT_PREFIX}${entity}:st:d:${actorId}`)
        .setPlaceholder(
          isCategory ? 'Pilih category yang ingin dihapus...' : 'Pilih channel yang ingin dihapus...',
        )
        .addChannelTypes(
          ...(isCategory
            ? [ChannelType.GuildCategory]
            : [
                ChannelType.GuildText,
                ChannelType.GuildVoice,
                ChannelType.GuildAnnouncement,
                ChannelType.GuildForum,
              ]),
        )
        .setMinValues(1)
        .setMaxValues(1);

  if (targetId !== '0') {
    if (selectMenu instanceof RoleSelectMenuBuilder) {
      selectMenu.setDefaultRoles(targetId);
    } else {
      selectMenu.setDefaultChannels(targetId);
    }
  }

  const selectRow = new ActionRowBuilder<ChannelSelectMenuBuilder | RoleSelectMenuBuilder>().addComponents(
    selectMenu,
  );
  const buttonRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`${MGMT_PREFIX}${entity}:do:d:${actorId}:${targetId}`)
      .setLabel(`Hapus ${isCategory ? 'Category' : isRole ? 'Role' : 'Channel'}`)
      .setStyle(ButtonStyle.Danger)
      .setDisabled(targetId === '0'),
    new ButtonBuilder()
      .setCustomId(`${MGMT_PREFIX}${entity}:go:b:${actorId}`)
      .setLabel('Kembali')
      .setStyle(ButtonStyle.Secondary),
  );

  return { embeds: [embed], components: [selectRow, buttonRow] };
}

function buildCategoryModal(mode: 'c' | 'e'): ModalBuilder {
  const isEdit = mode === 'e';
  const modal = new ModalBuilder()
    .setCustomId(`${MGMT_PREFIX}cat:m:${mode}`)
    .setTitle(isEdit ? 'Edit Category' : 'Create Category');

  if (isEdit) {
    modal.addLabelComponents(
      new LabelBuilder()
        .setLabel('Category Target')
        .setChannelSelectMenuComponent(
          new ChannelSelectMenuBuilder()
            .setCustomId('target')
            .setPlaceholder('Pilih category yang ingin diubah...')
            .addChannelTypes(ChannelType.GuildCategory)
            .setRequired(true),
        ),
    );
  }

  modal.addLabelComponents(
    textLabel({
      id: 'deskripsi',
      label: 'Deskripsi AI (opsional)',
      placeholder: isEdit
        ? 'Contoh: ubah jadi private khusus staff'
        : 'Contoh: category info akses hanya dilihat, isi channel rules & welcome',
      paragraph: true,
      maxLength: 2000,
    }),
    textLabel({
      id: 'name',
      label: 'Nama Category (manual / override AI)',
      placeholder: 'Contoh: Server Information',
      maxLength: 100,
    }),
    new LabelBuilder()
      .setLabel('Preset Akses (opsional)')
      .setStringSelectMenuComponent(
        new StringSelectMenuBuilder()
          .setCustomId('preset')
          .setPlaceholder('Pilih preset akses...')
          .setRequired(false)
          .setMinValues(0)
          .setMaxValues(1)
          .addOptions(...PRESET_OPTIONS),
      ),
    new LabelBuilder()
      .setLabel('Target Role (opsional, default @everyone)')
      .setRoleSelectMenuComponent(
        new RoleSelectMenuBuilder()
          .setCustomId('target_role')
          .setPlaceholder('Pilih role target...')
          .setRequired(false)
          .setMinValues(0)
          .setMaxValues(1),
      ),
  );

  if (!isEdit) {
    modal.addLabelComponents(
      textLabel({
        id: 'perms',
        label: 'Allow / Deny Manual (opsional)',
        placeholder: 'Misal: allow: ViewChannel; deny: SendMessages',
        maxLength: 300,
      }),
    );
  }

  return modal;
}

function buildChannelModal(mode: 'c' | 'e'): ModalBuilder {
  const isEdit = mode === 'e';
  const modal = new ModalBuilder()
    .setCustomId(`${MGMT_PREFIX}ch:m:${mode}`)
    .setTitle(isEdit ? 'Edit Channel' : 'Create Channel');

  if (isEdit) {
    modal.addLabelComponents(
      new LabelBuilder()
        .setLabel('Channel Target')
        .setChannelSelectMenuComponent(
          new ChannelSelectMenuBuilder()
            .setCustomId('target')
            .setPlaceholder('Pilih channel yang ingin diubah...')
            .addChannelTypes(
              ChannelType.GuildText,
              ChannelType.GuildVoice,
              ChannelType.GuildAnnouncement,
              ChannelType.GuildForum,
            )
            .setRequired(true),
        ),
    );
  }

  modal.addLabelComponents(
    textLabel({
      id: 'deskripsi',
      label: 'Deskripsi AI (opsional)',
      placeholder: isEdit
        ? 'Contoh: sinkronisasi akses dengan kategorinya / ubah topik jadi aturan'
        : 'Contoh: channel text rules read-only untuk semua member',
      paragraph: true,
      maxLength: 2000,
    }),
    textLabel({
      id: 'name',
      label: isEdit ? 'Nama / Emoji Baru (opsional)' : 'Nama Channel (manual / override AI)',
      placeholder: isEdit ? 'Contoh: lounge, 🔥 lounge, atau 🔥 saja' : 'Contoh: take role atau 🎮 gaming',
      maxLength: 100,
    }),
  );

  if (!isEdit) {
    modal.addLabelComponents(
      new LabelBuilder()
        .setLabel('Tipe Channel (opsional, default Text)')
        .setStringSelectMenuComponent(
          new StringSelectMenuBuilder()
            .setCustomId('type')
            .setPlaceholder('Pilih tipe channel...')
            .setRequired(false)
            .setMinValues(0)
            .setMaxValues(1)
            .addOptions(
              { label: 'Text Channel', value: 'text' },
              { label: 'Voice Channel', value: 'voice' },
              { label: 'Announcement Channel', value: 'announcement' },
              { label: 'Forum Channel', value: 'forum' },
            ),
        ),
    );
  }

  modal.addLabelComponents(
    new LabelBuilder()
      .setLabel(isEdit ? 'Pindah ke Category (opsional)' : 'Masukkan ke Category (opsional)')
      .setChannelSelectMenuComponent(
        new ChannelSelectMenuBuilder()
          .setCustomId('category')
          .setPlaceholder('Pilih category...')
          .addChannelTypes(ChannelType.GuildCategory)
          .setRequired(false)
          .setMinValues(0)
          .setMaxValues(1),
      ),
  );

  if (isEdit) {
    modal.addLabelComponents(
      new LabelBuilder()
        .setLabel('Aksi Akses / Category (opsional)')
        .setStringSelectMenuComponent(
          new StringSelectMenuBuilder()
            .setCustomId('action')
            .setPlaceholder('Pilih aksi cepat atau preset akses...')
            .setRequired(false)
            .setMinValues(0)
            .setMaxValues(1)
            .addOptions(
              { label: 'Sync Akses dengan Category', value: 'sync' },
              { label: 'Lepas dari Category', value: 'remove_category' },
              { label: 'Akses: Public (Terbuka)', value: 'preset:public' },
              { label: 'Akses: Private', value: 'preset:private' },
              { label: 'Akses: Read-Only', value: 'preset:readonly' },
              { label: 'Akses: Staff Only', value: 'preset:staff-only' },
            ),
        ),
    );
  } else {
    modal.addLabelComponents(
      textLabel({
        id: 'akses',
        label: 'Akses & Topik Manual (opsional)',
        placeholder: 'Misal: readonly | topic: info resmi server',
        maxLength: 500,
      }),
    );
  }

  return modal;
}

function buildRoleModal(mode: 'c' | 'e'): ModalBuilder {
  const isEdit = mode === 'e';
  const modal = new ModalBuilder()
    .setCustomId(`${MGMT_PREFIX}rl:m:${mode}`)
    .setTitle(isEdit ? 'Edit Role' : 'Create Role');

  if (isEdit) {
    modal.addLabelComponents(
      new LabelBuilder()
        .setLabel('Role Target')
        .setRoleSelectMenuComponent(
          new RoleSelectMenuBuilder()
            .setCustomId('target')
            .setPlaceholder('Pilih role yang ingin diubah...')
            .setRequired(true),
        ),
    );
  }

  modal.addLabelComponents(
    textLabel({
      id: 'deskripsi',
      label: 'Deskripsi AI (opsional)',
      placeholder: isEdit
        ? 'Contoh: ubah warna jadi biru langit & tambah ManageMessages'
        : 'Contoh: buat role VIP warna ungu dengan hoist aktif',
      paragraph: true,
      maxLength: 2000,
    }),
    textLabel({
      id: 'name',
      label: isEdit ? 'Nama / Emoji Baru (opsional)' : 'Nama Role (manual / override AI)',
      placeholder: isEdit ? 'Contoh: vip, 🔥 vip, atau 🔥 saja' : 'Contoh: vip member atau 💎 vip',
      maxLength: 100,
    }),
    textLabel({
      id: 'permissions',
      label: 'Permissions (opsional)',
      placeholder: 'admin / mod / member / none atau ViewChannel,ManageMessages',
      maxLength: 300,
    }),
    textLabel({
      id: 'color',
      label: isEdit ? 'Warna Hex / Hoist / Mention (opsional)' : 'Warna Hex (opsional)',
      placeholder: isEdit ? '#A855F7, hoist, mentionable (atau reset)' : 'Contoh: #A855F7 atau reset',
      maxLength: 100,
    }),
  );

  if (!isEdit) {
    modal.addLabelComponents(
      new LabelBuilder()
        .setLabel('Pengaturan Tampilan Role (opsional)')
        .setStringSelectMenuComponent(
          new StringSelectMenuBuilder()
            .setCustomId('options')
            .setPlaceholder('Pilih opsi role...')
            .setRequired(false)
            .setMinValues(0)
            .setMaxValues(2)
            .addOptions(
              { label: 'Tampilkan terpisah di sidebar (Hoist)', value: 'hoist' },
              { label: 'Bisa di-mention semua member', value: 'mentionable' },
            ),
        ),
    );
  }

  return modal;
}

export function isManageFastComponent(customId: string): boolean {
  if (!customId.startsWith(MGMT_PREFIX)) return false;
  const [, entity, action] = customId.split(':');
  if (entity === 'cat' && (action === 'st' || action === 'sc')) return false;
  return action === 'go' || action === 'st';
}

export function isManageAsyncUpdateComponent(customId: string): boolean {
  if (!customId.startsWith(MGMT_PREFIX)) return false;
  const [, entity, action] = customId.split(':');
  return entity === 'cat' && (action === 'st' || action === 'sc');
}

export function tryHandleManageFastInteraction(params: {
  actorId: string;
  memberPermissionBits: bigint | null;
  customId: string;
  values: string[];
  policy: AppUseCases['accessPolicy'];
}): FastMgmtOutcome | null {
  if (!isManageFastComponent(params.customId)) return null;

  const [, rawEntity, action, mode, ownerId] = params.customId.split(':');
  const entity = rawEntity as MgmtEntity;
  assertMgmtAccess(entity, params.actorId, ownerId, params.memberPermissionBits, params.policy);

  if (action === 'go') {
    if (mode === 'b') {
      return { kind: 'update', ...buildManageHubPanel(entity, params.actorId) };
    }
    if (mode === 'c' || mode === 'e') {
      if (entity === 'cat') return { kind: 'modal', modal: buildCategoryModal(mode) };
      if (entity === 'ch') return { kind: 'modal', modal: buildChannelModal(mode) };
      return { kind: 'modal', modal: buildRoleModal(mode) };
    }
    if (mode === 'd') {
      if (entity === 'ch') return { kind: 'modal', modal: buildChannelDeleteModal() };
      if (entity === 'cat') {
        return {
          kind: 'update',
          ...buildDeleteCategoryPanel({
            actorId: params.actorId,
            selectedCategoryIds: [],
            childChannels: [],
            selectedChannelIds: [],
          }),
        };
      }
      return { kind: 'update', ...buildDeletePickerPanel(entity, params.actorId, '0') };
    }
  }

  if (action === 'st') {
    const targetId = params.values[0] ?? '0';
    return { kind: 'update', ...buildDeletePickerPanel(entity, params.actorId, targetId) };
  }

  throw new ValidationError('Komponen manajemen tidak dikenali.');
}

export async function handleManageAsyncUpdateComponent(params: {
  guildId: string;
  actorId: string;
  memberPermissionBits: bigint | null;
  customId: string;
  values: string[];
  messageComponents: unknown;
  useCases: AppUseCases;
}): Promise<MgmtPanelPayload> {
  const [, rawEntity, action, , ownerId] = params.customId.split(':');
  const entity = rawEntity as MgmtEntity;
  assertMgmtAccess(
    entity,
    params.actorId,
    ownerId,
    params.memberPermissionBits,
    params.useCases.accessPolicy,
  );

  const previous = extractCategoryDeleteSelections(params.messageComponents);
  const selectedCategoryIds = action === 'st' ? params.values : previous.categoryIds;
  const childChannels = await params.useCases.manageChannels.listCategoryChildren(
    params.guildId,
    selectedCategoryIds,
  );
  const validChildIds = new Set(childChannels.map((c) => c.id));
  const selectedChannelIds = (action === 'sc' ? params.values : previous.channelIds).filter((id) =>
    validChildIds.has(id),
  );

  return buildDeleteCategoryPanel({
    actorId: params.actorId,
    selectedCategoryIds,
    childChannels,
    selectedChannelIds,
  });
}

export async function handleManageExecuteComponent(params: {
  guildId: string;
  channelId: string | null;
  actorId: string;
  memberPermissionBits: bigint | null;
  customId: string;
  messageComponents?: unknown;
  useCases: AppUseCases;
}): Promise<{ embeds: EmbedBuilder[] }> {
  const [, rawEntity, action, mode, ownerId, targetId = '0'] = params.customId.split(':');
  const entity = rawEntity as MgmtEntity;
  assertMgmtAccess(
    entity,
    params.actorId,
    ownerId,
    params.memberPermissionBits,
    params.useCases.accessPolicy,
  );

  if (action !== 'do' || mode !== 'd') {
    throw new ValidationError('Target penghapusan tidak valid.');
  }

  if (entity === 'cat') {
    const fromMessage = extractCategoryDeleteSelections(params.messageComponents);
    const categoryIds = fromMessage.categoryIds.length > 0 ? fromMessage.categoryIds : targetId !== '0' ? [targetId] : [];
    const { deletedCategories, deletedChannels } =
      await params.useCases.manageChannels.deleteChannelsBulk({
        guildId: params.guildId,
        categoryIds,
        channelIds: fromMessage.channelIds,
        currentChannelId: params.channelId,
      });
    return {
      embeds: [
        formatBulkDeletedTargetsEmbed({
          title: deletedCategories.length > 1 ? 'Categories Deleted' : 'Category Deleted',
          badgeLabel: 'category',
          deletedCategories,
          deletedChannels,
          note: 'Category dan channel terpilih berhasil dihapus permanen.',
        }),
      ],
    };
  }

  if (targetId === '0') {
    throw new ValidationError('Target penghapusan tidak valid.');
  }

  if (entity === 'ch') {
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

function splitNameAndEmoji(raw: string | null): { name: string | null; emoji: string | null } {
  if (!raw?.trim()) return { name: null, emoji: null };
  const trimmed = raw.trim();
  const emoji = sanitizeSingleEmoji(trimmed);
  const remaining = trimmed
    .replace(/\p{Extended_Pictographic}[\u{FE0F}\u{200D}\p{Extended_Pictographic}]*/gu, ' ')
    .trim();
  if (emoji && !remaining) {
    return { name: null, emoji };
  }
  return { name: trimmed, emoji };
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

function parseChannelExtras(raw: string | null): {
  preset: ChannelPreset | null;
  allowRaw: string | null;
  denyRaw: string | null;
  topic: string | null;
} {
  if (!raw?.trim()) {
    return { preset: null, allowRaw: null, denyRaw: null, topic: null };
  }

  let topic: string | null = null;
  const segments = raw
    .split('|')
    .map((s) => s.trim())
    .filter(Boolean);
  const permSegments: string[] = [];

  for (const segment of segments) {
    const topicMatch = segment.match(/^topi[ck]\s*:\s*(.+)$/i);
    if (topicMatch?.[1]) {
      topic = topicMatch[1].trim();
    } else {
      permSegments.push(segment);
    }
  }

  const joined = permSegments.join(' ').trim();
  if (!joined) {
    return { preset: null, allowRaw: null, denyRaw: null, topic };
  }

  const preset = parsePresetOrNull(joined);
  if (preset) {
    return { preset, allowRaw: null, denyRaw: null, topic };
  }

  const allowMatch = joined.match(/allow\s*:\s*([^;|]+)/i);
  const denyMatch = joined.match(/deny\s*:\s*([^;|]+)/i);
  if (allowMatch || denyMatch) {
    return {
      preset: null,
      allowRaw: allowMatch?.[1]?.trim() || null,
      denyRaw: denyMatch?.[1]?.trim() || null,
      topic,
    };
  }

  return { preset: null, allowRaw: joined, denyRaw: null, topic };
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

export function extractModalData(
  interaction: ModalSubmitInteraction | APIModalSubmitInteraction,
): ExtractedModalData {
  const text: Record<string, string | null> = {};
  const selects: Record<string, string[]> = {};

  if ('fields' in interaction && interaction.fields) {
    for (const [id, comp] of interaction.fields.fields) {
      if ('values' in comp && Array.isArray(comp.values)) {
        selects[id] = [...comp.values];
      } else if ('value' in comp && typeof comp.value === 'string') {
        text[id] = comp.value.trim() || null;
      }
    }
    return { text, selects };
  }

  const rows = (interaction as APIModalSubmitInteraction).data.components ?? [];
  for (const row of rows) {
    if (row.type === ComponentType.Label && 'component' in row && row.component) {
      const comp = row.component;
      if ('values' in comp && Array.isArray(comp.values)) {
        selects[comp.custom_id] = [...comp.values];
      } else if ('value' in comp && typeof comp.value === 'string') {
        text[comp.custom_id] = comp.value.trim() || null;
      }
    } else if ('components' in row && Array.isArray(row.components)) {
      for (const item of row.components) {
        if ('custom_id' in item && 'value' in item && typeof item.value === 'string') {
          text[item.custom_id] = item.value.trim() || null;
        }
      }
    }
  }

  return { text, selects };
}

export async function handleManageModalSubmit(params: {
  guildId: string;
  channelId?: string | null;
  everyoneRoleId: string;
  actorId: string;
  memberPermissionBits: bigint | null;
  customId: string;
  data: ExtractedModalData;
  useCases: AppUseCases;
}): Promise<{ embeds: EmbedBuilder[]; tempVoiceSetup?: TempVoiceCreateSetup | null }> {
  const [, rawEntity, action, mode] = params.customId.split(':');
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

  const { text, selects } = params.data;

  if (entity === 'cat') {
    const preset = parsePresetOrNull(selects.preset?.[0] ?? null);
    const targetRoleId = selects.target_role?.[0] ?? null;

    if (mode === 'c') {
      const { allowRaw, denyRaw } = parseChannelExtras(text.perms ?? null);
      const { channels, reasonings, tempVoiceSetup } = await params.useCases.manageChannels.create({
        guildId: params.guildId,
        everyoneRoleId: params.everyoneRoleId,
        descriptionPrompt: text.deskripsi ?? null,
        name: text.name ?? null,
        kind: 'category',
        isCategory: true,
        parentId: null,
        topic: null,
        preset,
        targetRoleId,
        allowRaw,
        denyRaw,
      });
      return { embeds: [formatCreatedChannelsEmbed(channels, reasonings)], tempVoiceSetup };
    }

    const categoryId = selects.target?.[0];
    if (!categoryId) {
      throw new ValidationError('Pilih category yang ingin diedit.');
    }
    const { channel, reasoning } = await params.useCases.manageChannels.edit({
      guildId: params.guildId,
      channelId: categoryId,
      everyoneRoleId: params.everyoneRoleId,
      isCategory: true,
      descriptionPrompt: text.deskripsi ?? null,
      name: text.name ?? null,
      emoji: null,
      parentId: null,
      removeCategory: false,
      topic: null,
      preset,
      targetRoleId,
      allowRaw: null,
      denyRaw: null,
    });
    return { embeds: [formatEditedChannelEmbed(channel, reasoning)] };
  }

  if (entity === 'ch') {
    if (mode === 'd') {
      const channelIds = selects.targets ?? [];
      const { deletedCategories, deletedChannels } =
        await params.useCases.manageChannels.deleteChannelsBulk({
          guildId: params.guildId,
          categoryIds: [],
          channelIds,
          currentChannelId: params.channelId,
        });
      return {
        embeds: [
          formatBulkDeletedTargetsEmbed({
            title: deletedChannels.length === 1 ? 'Channel Deleted' : 'Channels Deleted',
            badgeLabel: deletedChannels.length === 1 ? (deletedChannels[0]?.kind ?? 'channel') : 'channel',
            deletedCategories,
            deletedChannels,
            note: 'Channel terpilih berhasil dihapus permanen.',
          }),
        ],
      };
    }

    if (mode === 'c') {
      const { preset, allowRaw, denyRaw, topic } = parseChannelExtras(text.akses ?? null);
      const { channels, reasonings, tempVoiceSetup } = await params.useCases.manageChannels.create({
        guildId: params.guildId,
        everyoneRoleId: params.everyoneRoleId,
        descriptionPrompt: text.deskripsi ?? null,
        name: text.name ?? null,
        kind: (selects.type?.[0] as ChannelKind | undefined) ?? null,
        isCategory: false,
        parentId: selects.category?.[0] ?? null,
        topic,
        preset,
        targetRoleId: null,
        allowRaw,
        denyRaw,
      });
      return { embeds: [formatCreatedChannelsEmbed(channels, reasonings)], tempVoiceSetup };
    }

    const channelId = selects.target?.[0];
    if (!channelId) {
      throw new ValidationError('Pilih channel yang ingin diedit.');
    }
    const { name, emoji } = splitNameAndEmoji(text.name ?? null);
    const actionChoice = selects.action?.[0] ?? null;
    const syncCategory = actionChoice === 'sync';
    const removeCategory = actionChoice === 'remove_category';
    const preset = actionChoice?.startsWith('preset:')
      ? parsePresetOrNull(actionChoice.slice('preset:'.length))
      : null;

    const { channel, reasoning } = await params.useCases.manageChannels.edit({
      guildId: params.guildId,
      channelId,
      everyoneRoleId: params.everyoneRoleId,
      isCategory: false,
      descriptionPrompt: text.deskripsi ?? null,
      name,
      emoji,
      parentId: selects.category?.[0] ?? null,
      removeCategory,
      syncCategory,
      topic: null,
      preset,
      targetRoleId: null,
      allowRaw: null,
      denyRaw: null,
    });
    return { embeds: [formatEditedChannelEmbed(channel, reasoning)] };
  }

  if (mode === 'c') {
    const selectedOpts = new Set(selects.options ?? []);
    const { name, emoji } = splitNameAndEmoji(text.name ?? null);
    const { roles, reasonings } = await params.useCases.manageRoles.createRoles({
      guildId: params.guildId,
      descriptionPrompt: text.deskripsi ?? null,
      name,
      emoji,
      permissionsRaw: text.permissions ?? null,
      colorRaw: text.color ?? null,
      hoist: selectedOpts.has('hoist') ? true : null,
      mentionable: selectedOpts.has('mentionable') ? true : null,
    });
    return { embeds: [formatCreatedRolesEmbed(roles, reasonings)] };
  }

  const roleId = selects.target?.[0];
  if (!roleId) {
    throw new ValidationError('Pilih role yang ingin diedit.');
  }
  const { name, emoji } = splitNameAndEmoji(text.name ?? null);
  const { colorRaw, hoist, mentionable } = parseRoleColorAndFlags(text.color ?? null);
  const { role, reasoning } = await params.useCases.manageRoles.editRole({
    guildId: params.guildId,
    roleId,
    descriptionPrompt: text.deskripsi ?? null,
    name,
    emoji,
    permissionsRaw: text.permissions ?? null,
    colorRaw,
    hoist,
    mentionable,
  });
  return { embeds: [formatEditedRoleEmbed(role, reasoning)] };
}
