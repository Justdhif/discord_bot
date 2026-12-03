import {
  ChannelSelectMenuBuilder,
  ChannelType,
  LabelBuilder,
  ModalBuilder,
  RoleSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';
import type { ManageRolesUseCase } from '../../application/use-cases/manage-roles.use-case.js';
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
            .setPlaceholder('Pilih sampai 25 role...')
            .setMinValues(1)
            .setMaxValues(25)
            .setRequired(true),
        ),
      textLabel({
        customId: 'description',
        label: 'Deskripsi panel (opsional)',
        placeholder: 'Pilih role di bawah ini untuk mengambil atau melepas role.',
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
} {
  const channelId = data.selects.channel?.[0];
  if (!channelId) throw new ValidationError('Pilih channel tujuan panel.');

  const roleIds = data.selects.roles ?? [];
  if (roleIds.length === 0) throw new ValidationError('Pilih minimal satu role untuk panel.');

  return {
    channelId,
    title: data.text.title ?? '',
    description: data.text.description ?? null,
    rolesRaw: roleIds.join(' '),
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
    mode: 'select',
  });
  return { channelId: input.channelId, ...prepared };
}
