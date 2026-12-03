import {
  type EmbedBuilder,
  type Guild,
  LabelBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  UserSelectMenuBuilder,
} from 'discord.js';
import type { TempVoiceAction } from '../../application/use-cases/manage-temp-voice.use-case.js';
import {
  assertCommandAllowed,
  type CommandAccessPolicy,
} from '../../application/validation/command-access.js';
import {
  PermissionError,
  ValidationError,
} from '../../domain/errors/domain-error.js';
import { COMMAND_REQUIRED_PERMISSIONS } from '../commands/command-permissions.js';
import type { AppUseCases } from '../commands/command-types.js';
import {
  formatTempVoiceControlMessage,
  formatTempVoiceSetupBuilderMessage,
} from '../formatters/admin.formatter.js';
import { formatSuccessEmbed } from '../formatters/common.formatter.js';
import {
  getGatewayBannerVideoFiles,
  type PublicEmbedVisuals,
} from '../theme/bot-theme.js';
import type { ExtractedModalData } from './manage-hub-handler.js';

export const TEMP_VOICE_PREFIX = 'tv:';
const TEMP_VOICE_SETUP_CAT_PREFIX = 'tv:sc:';
const TEMP_VOICE_SETUP_GO_PREFIX = 'tv:sg:';

const MODAL_ACTIONS = new Set(['rename', 'limit', 'permit', 'kick', 'transfer']);

export function isTempVoiceSetupUpdateAction(customId: string): boolean {
  return customId.startsWith(TEMP_VOICE_SETUP_CAT_PREFIX);
}

export function isTempVoiceSetupApplyAction(customId: string): boolean {
  return customId.startsWith(TEMP_VOICE_SETUP_GO_PREFIX);
}

function assertTempVoiceSetupActor(params: {
  actorId: string;
  ownerId: string;
  memberPermissionBits: bigint | null;
  policy: CommandAccessPolicy;
}): void {
  assertCommandAllowed({
    userId: params.actorId,
    memberPermissionBits: params.memberPermissionBits,
    requiredPermissionBit: COMMAND_REQUIRED_PERMISSIONS['setup-voice'] ?? null,
    policy: params.policy,
  });
  if (!params.ownerId || params.actorId !== params.ownerId) {
    throw new PermissionError('Jalankan `/setup-voice` sendiri untuk mengubah konfigurasi ini.');
  }
}

export function applyTempVoiceSetupCategorySelection(params: {
  guildName: string;
  actorId: string;
  memberPermissionBits: bigint | null;
  customId: string;
  values: string[];
  policy: CommandAccessPolicy;
}) {
  const ownerId = params.customId.slice(TEMP_VOICE_SETUP_CAT_PREFIX.length);
  assertTempVoiceSetupActor({
    actorId: params.actorId,
    ownerId,
    memberPermissionBits: params.memberPermissionBits,
    policy: params.policy,
  });
  return formatTempVoiceSetupBuilderMessage(params.guildName, ownerId, params.values[0] ?? null);
}

export function parseTempVoiceSetupApplyCustomId(params: {
  actorId: string;
  memberPermissionBits: bigint | null;
  customId: string;
  policy: CommandAccessPolicy;
}): { categoryId: string | null } {
  const rest = params.customId.slice(TEMP_VOICE_SETUP_GO_PREFIX.length);
  const [ownerId = '', target = 'new'] = rest.split(':');
  assertTempVoiceSetupActor({
    actorId: params.actorId,
    ownerId,
    memberPermissionBits: params.memberPermissionBits,
    policy: params.policy,
  });
  return { categoryId: target && target !== 'new' ? target : null };
}

export async function publishGatewayTempVoicePanel(params: {
  guild: Guild;
  setup: {
    categoryId: string | null;
    hubChannelId: string;
    controlChannelId: string;
  };
  visuals?: PublicEmbedVisuals;
  useCases: AppUseCases;
}): Promise<void> {
  const controlChannel = await params.guild.channels.fetch(params.setup.controlChannelId);
  if (!controlChannel || !controlChannel.isSendable()) {
    throw new ValidationError('Channel kontrol Temp Voice tidak mendukung pengiriman pesan.');
  }
  const panelMsg = await controlChannel.send({
    ...formatTempVoiceControlMessage(params.guild.name, params.setup.hubChannelId, params.visuals),
  });
  const bannerFiles = getGatewayBannerVideoFiles(params.visuals);
  if (bannerFiles.length > 0) await controlChannel.send({ files: bannerFiles });
  await params.useCases.manageTempVoice.saveConfig({
    guildId: params.guild.id,
    hubChannelId: params.setup.hubChannelId,
    categoryId: params.setup.categoryId,
    interfaceChannelId: params.setup.controlChannelId,
    interfaceMessageId: panelMsg.id,
  });
}

export function isTempVoiceModalTrigger(customId: string): boolean {
  if (!customId.startsWith(TEMP_VOICE_PREFIX)) return false;
  const action = customId.slice(TEMP_VOICE_PREFIX.length);
  return MODAL_ACTIONS.has(action);
}

export function buildTempVoiceModal(customId: string): ModalBuilder | null {
  if (!isTempVoiceModalTrigger(customId)) return null;
  const action = customId.slice(TEMP_VOICE_PREFIX.length);

  if (action === 'rename') {
    return new ModalBuilder()
      .setCustomId(`${TEMP_VOICE_PREFIX}m:rename`)
      .setTitle('Ubah Nama Voice Room')
      .addLabelComponents(
        new LabelBuilder()
          .setLabel('Nama Room Baru')
          .setTextInputComponent(
            new TextInputBuilder()
              .setCustomId('name')
              .setStyle(TextInputStyle.Short)
              .setPlaceholder('Contoh: mabar valorant atau santai malam')
              .setMaxLength(80)
              .setRequired(true),
          ),
      );
  }

  if (action === 'limit') {
    return new ModalBuilder()
      .setCustomId(`${TEMP_VOICE_PREFIX}m:limit`)
      .setTitle('Atur Batas Member')
      .addLabelComponents(
        new LabelBuilder()
          .setLabel('Maksimal Member (0 = Unlimited, 1-99)')
          .setTextInputComponent(
            new TextInputBuilder()
              .setCustomId('limit')
              .setStyle(TextInputStyle.Short)
              .setPlaceholder('Contoh: 5 atau 0')
              .setMaxLength(2)
              .setRequired(true),
          ),
      );
  }

  const memberTitleMap: Record<'permit' | 'kick' | 'transfer', string> = {
    permit: 'Izinkan Member Masuk Room',
    kick: 'Kick & Blokir Member dari Room',
    transfer: 'Transfer Kepemilikan Room',
  };
  const typedAction = action as 'permit' | 'kick' | 'transfer';

  return new ModalBuilder()
    .setCustomId(`${TEMP_VOICE_PREFIX}m:${typedAction}`)
    .setTitle(memberTitleMap[typedAction])
    .addLabelComponents(
      new LabelBuilder()
        .setLabel('Pilih Member Target')
        .setUserSelectMenuComponent(
          new UserSelectMenuBuilder()
            .setCustomId('target')
            .setPlaceholder('Pilih member...')
            .setRequired(true)
            .setMinValues(1)
            .setMaxValues(1),
        ),
    );
}

export async function handleTempVoiceComponent(params: {
  guildId: string;
  everyoneRoleId: string;
  actorId: string;
  customId: string;
  useCases: AppUseCases;
}): Promise<{ embeds: EmbedBuilder[] }> {
  const action = params.customId.slice(TEMP_VOICE_PREFIX.length) as TempVoiceAction;
  const result = await params.useCases.manageTempVoice.executeControl({
    guildId: params.guildId,
    everyoneRoleId: params.everyoneRoleId,
    actorId: params.actorId,
    action,
  });
  return { embeds: [formatSuccessEmbed(result.title, result.summary)] };
}

export async function handleTempVoiceModalSubmit(params: {
  guildId: string;
  everyoneRoleId: string;
  actorId: string;
  customId: string;
  data: ExtractedModalData;
  useCases: AppUseCases;
}): Promise<{ embeds: EmbedBuilder[] }> {
  const [, prefixAction, rawAction] = params.customId.split(':');
  if (prefixAction !== 'm' || !rawAction) {
    throw new ValidationError('Form Temp Voice tidak valid.');
  }

  const action = rawAction as TempVoiceAction;
  const { text, selects } = params.data;
  let limit: number | null = null;
  if (action === 'limit') {
    const rawLimit = text.limit ?? '';
    if (!/^\d+$/.test(rawLimit)) {
      throw new ValidationError('Masukkan angka bulat antara `0` hingga `99`.');
    }
    limit = Number(rawLimit);
  }

  const result = await params.useCases.manageTempVoice.executeControl({
    guildId: params.guildId,
    everyoneRoleId: params.everyoneRoleId,
    actorId: params.actorId,
    action,
    name: text.name ?? null,
    limit,
    targetUserId: selects.target?.[0] ?? null,
  });
  return { embeds: [formatSuccessEmbed(result.title, result.summary)] };
}
