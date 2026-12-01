import {
  type ActionRowBuilder,
  type ButtonBuilder,
  type EmbedBuilder,
  type Guild,
  LabelBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';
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
  formatDownloadedMediaMessage,
  formatDownloaderPanelMessage,
  formatDownloaderSetupBuilderMessage,
} from '../formatters/downloader.formatter.js';
import type { PublicEmbedVisuals } from '../theme/bot-theme.js';
import type { ExtractedModalData } from './manage-hub-handler.js';

export const DOWNLOADER_PREFIX = 'dl:';
const DOWNLOADER_SETUP_CAT_PREFIX = 'dl:sc:';
const DOWNLOADER_SETUP_GO_PREFIX = 'dl:sg:';
const DOWNLOADER_MODAL_TRIGGER = 'dl:open';
const DOWNLOADER_MODAL_SUBMIT = 'dl:m:go';

export function isDownloaderSetupUpdateAction(customId: string): boolean {
  return customId.startsWith(DOWNLOADER_SETUP_CAT_PREFIX);
}

export function isDownloaderSetupApplyAction(customId: string): boolean {
  return customId.startsWith(DOWNLOADER_SETUP_GO_PREFIX);
}

export function isDownloaderModalTrigger(customId: string): boolean {
  return customId === DOWNLOADER_MODAL_TRIGGER;
}

function assertDownloaderSetupActor(params: {
  actorId: string;
  ownerId: string;
  memberPermissionBits: bigint | null;
  policy: CommandAccessPolicy;
}): void {
  assertCommandAllowed({
    userId: params.actorId,
    memberPermissionBits: params.memberPermissionBits,
    requiredPermissionBit: COMMAND_REQUIRED_PERMISSIONS['setup-downloader'] ?? null,
    policy: params.policy,
  });
  if (!params.ownerId || params.actorId !== params.ownerId) {
    throw new PermissionError('Jalankan `/setup-downloader` sendiri untuk mengubah konfigurasi ini.');
  }
}

export function applyDownloaderSetupCategorySelection(params: {
  guildName: string;
  actorId: string;
  memberPermissionBits: bigint | null;
  customId: string;
  values: string[];
  policy: CommandAccessPolicy;
}) {
  const ownerId = params.customId.slice(DOWNLOADER_SETUP_CAT_PREFIX.length);
  assertDownloaderSetupActor({
    actorId: params.actorId,
    ownerId,
    memberPermissionBits: params.memberPermissionBits,
    policy: params.policy,
  });
  return formatDownloaderSetupBuilderMessage(params.guildName, ownerId, params.values[0] ?? null);
}

export function parseDownloaderSetupApplyCustomId(params: {
  actorId: string;
  memberPermissionBits: bigint | null;
  customId: string;
  policy: CommandAccessPolicy;
}): { categoryId: string | null } {
  const rest = params.customId.slice(DOWNLOADER_SETUP_GO_PREFIX.length);
  const [ownerId = '', target = 'new'] = rest.split(':');
  assertDownloaderSetupActor({
    actorId: params.actorId,
    ownerId,
    memberPermissionBits: params.memberPermissionBits,
    policy: params.policy,
  });
  return { categoryId: target && target !== 'new' ? target : null };
}

export function buildDownloaderModal(): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(DOWNLOADER_MODAL_SUBMIT)
    .setTitle('Media Downloader')
    .addLabelComponents(
      new LabelBuilder()
        .setLabel('Link Media atau Judul Lagu + Artis')
        .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId('url')
            .setStyle(TextInputStyle.Short)
            .setPlaceholder('Link Spotify/YouTube/TikTok/IG atau contoh: homesick wave to earth')
            .setMaxLength(500)
            .setRequired(true),
        ),
    );
}

export async function publishGatewayDownloaderPanel(params: {
  guild: Guild;
  setup: {
    categoryId: string | null;
    channelId: string;
  };
  visuals?: PublicEmbedVisuals;
  useCases: AppUseCases;
}): Promise<void> {
  const targetChannel = await params.guild.channels.fetch(params.setup.channelId);
  if (!targetChannel || !targetChannel.isSendable()) {
    throw new ValidationError('Channel downloader tidak mendukung pengiriman pesan.');
  }
  const panelMsg = await targetChannel.send(
    formatDownloaderPanelMessage(params.guild.name, params.setup.channelId, params.visuals),
  );
  await params.useCases.manageDownloader.saveConfig({
    guildId: params.guild.id,
    categoryId: params.setup.categoryId,
    channelId: params.setup.channelId,
    panelMessageId: panelMsg.id,
  });
}

export async function handleDownloaderModalSubmit(params: {
  guildId: string;
  channelId: string | null;
  customId: string;
  data: ExtractedModalData;
  visuals?: PublicEmbedVisuals;
  useCases: AppUseCases;
}): Promise<{
  embeds: EmbedBuilder[];
  components: Array<ActionRowBuilder<ButtonBuilder>>;
  files: Array<{ name: string; data: Uint8Array; contentType: string }>;
}> {
  if (params.customId !== DOWNLOADER_MODAL_SUBMIT) {
    throw new ValidationError('Form downloader tidak valid.');
  }
  const url = params.data.text.url ?? '';
  const result = await params.useCases.manageDownloader.download({
    guildId: params.guildId,
    channelId: params.channelId,
    url,
  });
  return formatDownloadedMediaMessage(result, params.visuals);
}
