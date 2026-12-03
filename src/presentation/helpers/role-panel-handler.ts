import {
  ChannelSelectMenuBuilder,
  ChannelType,
  LabelBuilder,
  ModalBuilder,
  RoleSelectMenuBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
  type REST,
  Routes,
} from 'discord.js';
import type { ManageRolesUseCase } from '../../application/use-cases/manage-roles.use-case.js';
import type { SelfRoleItem } from '../../domain/entities/self-role-panel.js';
import { ValidationError } from '../../domain/errors/domain-error.js';
import type { ExtractedModalData } from './manage-hub-handler.js';

export const ROLE_PANEL_MODAL_ID = 'role-panel:configure';

function textLabel(params: {
  customId: string;
  label: string;
  placeholder: string;
  style: TextInputStyle;
  maxLength: number;
  required: boolean;
}): LabelBuilder {
  return new LabelBuilder()
    .setLabel(params.label)
    .setTextInputComponent(
      new TextInputBuilder()
        .setCustomId(params.customId)
        .setStyle(params.style)
        .setPlaceholder(params.placeholder)
        .setMaxLength(params.maxLength)
        .setRequired(params.required),
    );
}

export function buildRolePanelModal(): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(ROLE_PANEL_MODAL_ID)
    .setTitle('Buat Panel Role')
    .addLabelComponents(
      new LabelBuilder()
        .setLabel('Channel tujuan')
        .setChannelSelectMenuComponent(
          new ChannelSelectMenuBuilder()
            .setCustomId('channel')
            .setPlaceholder('Pilih channel untuk panel...')
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
            .setRequired(true),
        ),
      textLabel({
        customId: 'title',
        label: 'Judul panel',
        placeholder: 'Contoh: Pilih Role Kamu',
        style: TextInputStyle.Short,
        maxLength: 150,
        required: true,
      }),
      new LabelBuilder()
        .setLabel('Role yang tersedia')
        .setRoleSelectMenuComponent(
          new RoleSelectMenuBuilder()
            .setCustomId('roles')
            .setPlaceholder('Single maks. 20 role; Multiple maks. 25 role...')
            .setMinValues(1)
            .setMaxValues(25)
            .setRequired(true),
        ),
      new LabelBuilder()
        .setLabel('Tipe pemilihan')
        .setStringSelectMenuComponent(
          new StringSelectMenuBuilder()
            .setCustomId('mode')
            .setPlaceholder('Pilih tipe pemilihan...')
            .setMinValues(1)
            .setMaxValues(1)
            .addOptions(
              { label: 'Multiple — pilih beberapa role via menu', value: 'multiple' },
              { label: 'Single — pilih satu role via reaction', value: 'single' },
            )
            .setRequired(true),
        ),
      textLabel({
        customId: 'description',
        label: 'Deskripsi panel (opsional)',
        placeholder: 'Jelaskan cara memilih role di panel ini.',
        style: TextInputStyle.Paragraph,
        maxLength: 1000,
        required: false,
      }),
    );
}

export function parseRolePanelModalData(data: ExtractedModalData): {
  channelId: string;
  title: string;
  description: string | null;
  rolesRaw: string;
  mode: 'single' | 'multiple';
} {
  const channelId = data.selects.channel?.[0];
  if (!channelId) throw new ValidationError('Pilih channel tujuan panel.');

  const roleIds = data.selects.roles ?? [];
  if (roleIds.length === 0) throw new ValidationError('Pilih minimal satu role untuk panel.');
  const mode = data.selects.mode?.[0];
  if (mode !== 'single' && mode !== 'multiple') {
    throw new ValidationError('Pilih tipe pemilihan role.');
  }

  return {
    channelId,
    title: data.text.title ?? '',
    description: data.text.description ?? null,
    rolesRaw: roleIds.join(' '),
    mode,
  };
}

export async function prepareRolePanelFromModal(
  guildId: string,
  data: ExtractedModalData,
  manageRoles: ManageRolesUseCase,
) {
  const input = parseRolePanelModalData(data);
  const prepared = await manageRoles.prepareSelfRolePanel({
    guildId,
    title: input.title,
    description: input.description,
    rolesRaw: input.rolesRaw,
    mode: input.mode,
  });
  return { channelId: input.channelId, ...prepared };
}

export async function addSelfRolePanelReactions(
  rest: REST,
  channelId: string,
  messageId: string,
  roles: SelfRoleItem[],
): Promise<void> {
  for (const role of roles) {
    if (!role.emoji) continue;
    await rest.put(
      Routes.channelMessageOwnReaction(channelId, messageId, encodeURIComponent(role.emoji)),
    );
  }
}
