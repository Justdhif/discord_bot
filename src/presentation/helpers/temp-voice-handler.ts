import {
  type EmbedBuilder,
  LabelBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  UserSelectMenuBuilder,
} from 'discord.js';
import type { TempVoiceAction } from '../../application/use-cases/manage-temp-voice.use-case.js';
import { ValidationError } from '../../domain/errors/domain-error.js';
import type { AppUseCases } from '../commands/command-types.js';
import { formatSuccessEmbed } from '../formatters/common.formatter.js';
import type { ExtractedModalData } from './manage-hub-handler.js';

export const TEMP_VOICE_PREFIX = 'tv:';

const MODAL_ACTIONS = new Set(['rename', 'limit', 'permit', 'kick', 'transfer']);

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
