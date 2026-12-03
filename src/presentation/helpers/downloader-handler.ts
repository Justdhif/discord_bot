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
import type { DownloaderChannelScope } from '../../domain/entities/downloader.js';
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
import {
  getGatewayBannerVideoFiles,
  type PublicEmbedVisuals,
} from '../theme/bot-theme.js';
import type { ExtractedModalData } from './manage-hub-handler.js';

export const DOWNLOADER_PREFIX = 'dl:';
const DOWNLOADER_SETUP_CAT_PREFIX = 'dl:sc:';
const DOWNLOADER_SETUP_GO_PREFIX = 'dl:sg:';
const DOWNLOADER_MODAL_TRIGGER = 'dl:open';
const DOWNLOADER_MODAL_SUBMIT = 'dl:m:go';
const DOWNLOADER_LYRICS_PREFIX = 'dl:l:';
const DOWNLOADER_LYRICS_BACK_PREFIX = 'dl:b:';
const DOWNLOADER_LYRICS_COPY_PREFIX = 'dl:c:';
const DOWNLOADER_LYRICS_MODAL_SUBMIT = 'dl:m:lyrics';

const MODAL_SCOPE_META: Record<
  DownloaderChannelScope,
  { title: string; label: string; placeholder: string; submitId: string }
> = {
  spotify: {
    title: 'Spotify Music Downloader',
    label: 'Link Lagu Spotify',
    placeholder: 'https://open.spotify.com/track/...',
    submitId: 'dl:m:spotify',
  },
  tiktok: {
    title: 'TikTok Downloader',
    label: 'Link Video / Foto TikTok',
    placeholder: 'https://vt.tiktok.com/... atau https://www.tiktok.com/@.../video/...',
    submitId: 'dl:m:tiktok',
  },
  instagram: {
    title: 'Instagram Downloader',
    label: 'Link Post / Reel / TV Instagram',
    placeholder: 'https://www.instagram.com/reel/... atau /p/...',
    submitId: 'dl:m:instagram',
  },
};

function parseModalScope(raw: string): DownloaderChannelScope | undefined {
  if (raw === 'spotify' || raw === 'tiktok' || raw === 'instagram') return raw;
  return undefined;
}

export function isDownloaderSetupUpdateAction(customId: string): boolean {
  return customId.startsWith(DOWNLOADER_SETUP_CAT_PREFIX);
}

export function isDownloaderSetupApplyAction(customId: string): boolean {
  return customId.startsWith(DOWNLOADER_SETUP_GO_PREFIX);
}

export function isDownloaderModalTrigger(customId: string): boolean {
  return customId === DOWNLOADER_MODAL_TRIGGER || customId.startsWith(`${DOWNLOADER_MODAL_TRIGGER}:`);
}

export function isDownloaderLyricsAction(customId: string): boolean {
  return customId.startsWith(DOWNLOADER_LYRICS_PREFIX);
}

export function isDownloaderLyricsBackAction(customId: string): boolean {
  return customId.startsWith(DOWNLOADER_LYRICS_BACK_PREFIX);
}

export function isDownloaderLyricsCopyAction(customId: string): boolean {
  return customId.startsWith(DOWNLOADER_LYRICS_COPY_PREFIX);
}

export function parseDownloaderLyricsCustomId(customId: string): {
  title: string;
  artist: string | null;
} {
  const prefix = isDownloaderLyricsBackAction(customId)
    ? DOWNLOADER_LYRICS_BACK_PREFIX
    : isDownloaderLyricsCopyAction(customId)
      ? DOWNLOADER_LYRICS_COPY_PREFIX
      : DOWNLOADER_LYRICS_PREFIX;
  const [title = '', artist = ''] = customId.slice(prefix.length).split('|');
  if (!title.trim()) {
    throw new ValidationError('Data lagu untuk mencari lirik tidak valid.');
  }
  return { title: title.trim(), artist: artist.trim() || null };
}

export function isDownloaderLyricsModalSubmit(customId: string): boolean {
  return customId === DOWNLOADER_LYRICS_MODAL_SUBMIT;
}

export async function fetchDownloaderLyrics(
  customId: string,
  fetchFn: typeof fetch = fetch,
): Promise<string | null> {
  const { title, artist } = parseDownloaderLyricsCustomId(customId);
  const endpoint = new URL('https://lrclib.net/api/search');
  endpoint.searchParams.set('track_name', title);
  if (artist) endpoint.searchParams.set('artist_name', artist);
  const res = await fetchFn(endpoint.toString(), {
    headers: { 'User-Agent': 'dcbot/1.0 (https://github.com/Justdhif/discord_bot)' },
    signal: AbortSignal.timeout(1_900),
  });
  if (!res.ok) {
    throw new Error(`Lyrics lookup failed with status ${res.status}.`);
  }
  const items: unknown = await res.json();
  if (!Array.isArray(items)) {
    throw new ValidationError('Format data lirik dari sumber tidak valid.');
  }
  const lyrics = items.find(
    (item): item is { plainLyrics?: string | null; syncedLyrics?: string | null } =>
      typeof item === 'object' &&
      item !== null &&
      (typeof item.plainLyrics === 'string' || typeof item.syncedLyrics === 'string'),
  );
  return (
    lyrics?.plainLyrics?.trim() ||
    lyrics?.syncedLyrics
      ?.replace(/\[\d{1,2}:\d{2}(?:\.\d{1,3})?\]\s*/g, '')
      .trim() ||
    null
  );
}

export async function buildDownloaderLyricsModal(
  customId: string,
  fetchFn: typeof fetch = fetch,
): Promise<ModalBuilder> {
  const { title: track, artist } = parseDownloaderLyricsCustomId(customId);
  let lyricsText: string | null = null;
  try {
    lyricsText = await fetchDownloaderLyrics(customId, fetchFn);
  } catch {
    lyricsText = null;
  }

  const labelTitle = artist ? `Lirik — ${artist}` : 'Lirik Lagu';
  return new ModalBuilder()
    .setCustomId(DOWNLOADER_LYRICS_MODAL_SUBMIT)
    .setTitle((track || 'Lirik Lagu').slice(0, 45))
    .addLabelComponents(
      new LabelBuilder()
        .setLabel(labelTitle.slice(0, 45))
        .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId('lyrics')
            .setStyle(TextInputStyle.Paragraph)
            .setValue((lyricsText || 'Lirik belum ditemukan untuk lagu ini.').slice(0, 4000))
            .setRequired(false),
        ),
    );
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

export function buildDownloaderModal(triggerCustomId = DOWNLOADER_MODAL_TRIGGER): ModalBuilder {
  const scope = triggerCustomId.startsWith(`${DOWNLOADER_MODAL_TRIGGER}:`)
    ? parseModalScope(triggerCustomId.slice(`${DOWNLOADER_MODAL_TRIGGER}:`.length))
    : undefined;
  const meta = scope ? MODAL_SCOPE_META[scope] : null;
  return new ModalBuilder()
    .setCustomId(meta?.submitId ?? DOWNLOADER_MODAL_SUBMIT)
    .setTitle(meta?.title ?? 'Media Downloader')
    .addLabelComponents(
      new LabelBuilder()
        .setLabel(meta?.label ?? 'Link Media atau Judul Lagu + Artis')
        .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId('url')
            .setStyle(TextInputStyle.Short)
            .setPlaceholder(meta?.placeholder ?? 'Link Spotify/YouTube/TikTok/IG atau contoh: homesick wave to earth')
            .setMaxLength(500)
            .setRequired(true),
        ),
    );
}

export async function publishGatewayDownloaderPanel(params: {
  guild: Guild;
  setup: {
    categoryId: string | null;
    spotifyChannelId: string;
    tiktokChannelId: string;
    instagramChannelId: string;
  };
  visuals?: PublicEmbedVisuals;
  useCases: AppUseCases;
}): Promise<void> {
  const targets: Array<{ scope: DownloaderChannelScope; channelId: string }> = [
    { scope: 'spotify', channelId: params.setup.spotifyChannelId },
    { scope: 'tiktok', channelId: params.setup.tiktokChannelId },
    { scope: 'instagram', channelId: params.setup.instagramChannelId },
  ];

  const channels = await Promise.all(
    targets.map((target) => params.guild.channels.fetch(target.channelId)),
  );
  if (channels.some((channel) => !channel || !channel.isSendable())) {
    throw new ValidationError('Salah satu channel downloader tidak mendukung pengiriman pesan.');
  }

  const bannerFiles = getGatewayBannerVideoFiles(params.visuals);
  const messages = await Promise.all(
    targets.map(async (target, index) => {
      const channel = channels[index]!;
      if (!channel.isSendable()) {
        throw new ValidationError('Channel downloader tidak mendukung pengiriman pesan.');
      }
      const message = await channel.send(
        formatDownloaderPanelMessage(
          params.guild.name,
          target.channelId,
          params.visuals,
          target.scope,
        ),
      );
      if (bannerFiles.length > 0) await channel.send({ files: bannerFiles });
      return message;
    }),
  );

  await params.useCases.manageDownloader.saveConfig({
    guildId: params.guild.id,
    categoryId: params.setup.categoryId,
    channelId: params.setup.spotifyChannelId,
    panelMessageId: messages[0]!.id,
    spotifyChannelId: params.setup.spotifyChannelId,
    tiktokChannelId: params.setup.tiktokChannelId,
    instagramChannelId: params.setup.instagramChannelId,
  });
}

export async function handleDownloaderModalSubmit(params: {
  guildId: string;
  guildName: string;
  channelId: string | null;
  customId: string;
  data: ExtractedModalData;
  visuals?: PublicEmbedVisuals;
  maxAttachmentBytes?: number;
  useCases: AppUseCases;
}): Promise<{
  embeds: EmbedBuilder[];
  components: Array<ActionRowBuilder<ButtonBuilder>>;
  files: Array<{ name: string; data: Uint8Array; contentType: string }>;
  attachmentDownloadLabel: string | null;
}> {
  const scope = params.customId.startsWith('dl:m:')
    ? parseModalScope(params.customId.slice('dl:m:'.length))
    : undefined;
  if (params.customId !== DOWNLOADER_MODAL_SUBMIT && !scope) {
    throw new ValidationError('Form downloader tidak valid.');
  }
  const url = params.data.text.url ?? '';
  const result = await params.useCases.manageDownloader.download({
    guildId: params.guildId,
    channelId: params.channelId,
    url,
    scope,
    maxAttachmentBytes: params.maxAttachmentBytes,
  });
  return formatDownloadedMediaMessage(result, params.visuals);
}
