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
  formatDownloaderPanelMessage,
  formatDownloaderResolvedMessage,
  formatDownloaderSetupBuilderMessage,
} from '../formatters/downloader.formatter.js';
import type { PublicEmbedVisuals } from '../theme/bot-theme.js';
import type { ExtractedModalData } from './manage-hub-handler.js';

export const DOWNLOADER_PREFIX = 'dl:';
const DOWNLOADER_SETUP_CAT_PREFIX = 'dl:sc:';
const DOWNLOADER_SETUP_GO_PREFIX = 'dl:sg:';
const DOWNLOADER_MODAL_TRIGGER = 'dl:open';
const DOWNLOADER_MODAL_SUBMIT = 'dl:m:go';
const DOWNLOADER_PICK_PREFIX = 'dl:p:';
const DOWNLOADER_LYRICS_PREFIX = 'dl:l:';
const DOWNLOADER_LYRICS_MODAL_SUBMIT = 'dl:m:lyrics';

const MODAL_SCOPE_META: Record<
  DownloaderChannelScope,
  { title: string; label: string; placeholder: string; submitId: string }
> = {
  spotify: {
    title: 'Spotify & Music Downloader',
    label: 'Link Spotify/YouTube atau Judul Lagu',
    placeholder: 'Link Spotify/YouTube atau contoh: homesick wave to earth',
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

export function isDownloaderPickAction(customId: string): boolean {
  return customId.startsWith(DOWNLOADER_PICK_PREFIX);
}

export function isDownloaderLyricsAction(customId: string): boolean {
  return customId.startsWith(DOWNLOADER_LYRICS_PREFIX);
}

export function isDownloaderLyricsModalSubmit(customId: string): boolean {
  return customId === DOWNLOADER_LYRICS_MODAL_SUBMIT;
}

export async function buildDownloaderLyricsModal(
  customId: string,
  fetchFn: typeof fetch = fetch,
): Promise<ModalBuilder> {
  const raw = customId.slice(DOWNLOADER_LYRICS_PREFIX.length).trim();
  const [track = '', artist = ''] = raw.split('|');
  let lyricsText = '';

  if (track) {
    const endpoint = new URL('https://lrclib.net/api/search');
    endpoint.searchParams.set('track_name', track);
    if (artist) endpoint.searchParams.set('artist_name', artist);
    try {
      const res = await fetchFn(endpoint.toString(), {
        headers: { 'User-Agent': 'dcbot/1.0 (https://github.com/Justdhif/discord_bot)' },
        signal: AbortSignal.timeout(1_900),
      });
      if (res.ok) {
        const items = (await res.json()) as Array<{ plainLyrics?: string | null; syncedLyrics?: string | null }>;
        const first = items.find((item) => item.plainLyrics?.trim() || item.syncedLyrics?.trim());
        const rawLyrics = first?.plainLyrics?.trim() || first?.syncedLyrics?.replace(/\[\d{1,2}:\d{2}(?:\.\d{1,3})?\]\s*/g, '').trim() || '';
        lyricsText = rawLyrics;
      }
    } catch {
      lyricsText = '';
    }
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

export function parseDownloaderPickQuery(customId: string): string {
  const rest = customId.slice(DOWNLOADER_PICK_PREFIX.length);
  const query = rest.replace(/^\d+:/, '').trim();
  if (!query) {
    throw new ValidationError('Pilihan lagu tidak valid.');
  }
  return query;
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

  const messages = await Promise.all(
    targets.map((target, index) => {
      const channel = channels[index]!;
      if (!channel.isSendable()) {
        throw new ValidationError('Channel downloader tidak mendukung pengiriman pesan.');
      }
      return channel.send(
        formatDownloaderPanelMessage(params.guild.name, target.channelId, params.visuals, target.scope),
      );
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
  useCases: AppUseCases;
}): Promise<{
  embeds: EmbedBuilder[];
  components: Array<ActionRowBuilder<ButtonBuilder>>;
  files: Array<{ name: string; data: Uint8Array; contentType: string }>;
}> {
  const scope = params.customId.startsWith('dl:m:')
    ? parseModalScope(params.customId.slice('dl:m:'.length))
    : undefined;
  if (params.customId !== DOWNLOADER_MODAL_SUBMIT && !scope) {
    throw new ValidationError('Form downloader tidak valid.');
  }
  const url = params.data.text.url ?? '';
  const resolved = await params.useCases.manageDownloader.resolveOrSearch({
    guildId: params.guildId,
    channelId: params.channelId,
    url,
    scope,
  });
  return formatDownloaderResolvedMessage(params.guildName, resolved, params.visuals);
}
