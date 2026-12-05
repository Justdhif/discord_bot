import {
  ActionRowBuilder,
  ButtonBuilder,
  LabelBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';
import {
  getSocialPlatformLabel,
  isSocialPlatform,
  SOCIAL_PLATFORMS,
} from '../../domain/entities/social-notifier.js';
import type { SocialNotifierProfile } from '../../domain/entities/social-notifier.js';
import type { CommandAccessPolicy } from '../../application/validation/command-access.js';
import { PermissionError, ValidationError } from '../../domain/errors/domain-error.js';
import type { ExtractedModalData } from './manage-hub-handler.js';
import type { AppUseCases } from '../commands/command-types.js';
import { COMMAND_REQUIRED_PERMISSIONS } from '../commands/command-permissions.js';
import { assertCommandAllowed } from '../../application/validation/command-access.js';
import {
  formatNotifierAnnouncement,
  formatNotifierChangeEmbed,
  formatNotifierDeletedEmbed,
  formatNotifierPanelEmbed,
} from '../formatters/notifier.formatter.js';
import { createInteractiveButton } from '../theme/button-theme.js';

export const NOTIFIER_PREFIX = 'notifier:';

export function buildNotifierPanel(params: {
  actorId: string;
  channelId: string;
  profiles: SocialNotifierProfile[];
}): {
  embeds: [ReturnType<typeof formatNotifierPanelEmbed>];
  components: [ActionRowBuilder<ButtonBuilder>];
} {
  const active = new Set(params.profiles.map((profile) => profile.platform));
  const activeToken = [...active].join(',') || '-';
  const canAdd = SOCIAL_PLATFORMS.some((platform) => !active.has(platform.value));
  const hasProfiles = params.profiles.length > 0;
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    createInteractiveButton(
      `${NOTIFIER_PREFIX}add:${params.actorId}:${activeToken}`,
      '➕',
      'Add',
    ).setDisabled(!canAdd),
    createInteractiveButton(
      `${NOTIFIER_PREFIX}edit:${params.actorId}:${activeToken}`,
      '✏️',
      'Edit',
    ).setDisabled(!hasProfiles),
    createInteractiveButton(
      `${NOTIFIER_PREFIX}delete:${params.actorId}:${activeToken}`,
      '🗑️',
      'Delete',
    ).setDisabled(!hasProfiles),
  );

  return {
    embeds: [formatNotifierPanelEmbed(params.channelId, params.profiles)],
    components: [row],
  };
}

function assertNotifierAccess(params: {
  actorId: string;
  ownerId: string;
  memberPermissionBits: bigint | null;
  policy: AppUseCases['accessPolicy'];
}): void {
  assertCommandAllowed({
    userId: params.actorId,
    memberPermissionBits: params.memberPermissionBits,
    requiredPermissionBit: COMMAND_REQUIRED_PERMISSIONS.notifier ?? null,
    policy: params.policy,
  });
  if (params.actorId !== params.ownerId) {
    throw new PermissionError('Jalankan `/notifier` sendiri untuk menggunakan panel ini.');
  }
}

function buildNotifierModal(
  action: 'add' | 'edit' | 'delete',
  actorId: string,
  activePlatforms: string[],
): ModalBuilder {
  const active = new Set(activePlatforms);
  const platforms =
    action === 'add'
      ? SOCIAL_PLATFORMS.filter((platform) => !active.has(platform.value))
      : SOCIAL_PLATFORMS.filter((platform) => active.has(platform.value));
  const select = new StringSelectMenuBuilder()
    .setCustomId('platforms')
    .setPlaceholder(action === 'delete' ? 'Pilih platform yang dihapus...' : 'Pilih platform...')
    .setRequired(true)
    .setMinValues(1)
    .setMaxValues(action === 'delete' ? platforms.length : 1)
    .addOptions(
      platforms.map((platform) => ({
        label: platform.label,
        value: platform.value,
      })),
    );

  const modal = new ModalBuilder()
    .setCustomId(`${NOTIFIER_PREFIX}submit:${action}:${actorId}`)
    .setTitle(
      action === 'add'
        ? 'Add Social Profile'
        : action === 'edit'
          ? 'Edit Social Profile'
          : 'Delete Social Profiles',
    )
    .addLabelComponents(
      new LabelBuilder()
        .setLabel(action === 'delete' ? 'Platform yang dihapus' : 'Platform media sosial')
        .setStringSelectMenuComponent(select),
    );

  if (action !== 'delete') {
    modal.addLabelComponents(
      new LabelBuilder()
        .setLabel('Link profil')
        .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId('profile_url')
            .setStyle(TextInputStyle.Short)
            .setPlaceholder('https://...')
            .setRequired(true)
            .setMaxLength(1800),
        ),
    );
  }

  return modal;
}

export function handleNotifierButton(params: {
  actorId: string;
  memberPermissionBits: bigint | null;
  customId: string;
  policy: CommandAccessPolicy;
}): ModalBuilder | null {
  const match = params.customId.match(/^notifier:(add|edit|delete):([^:]+):([a-z,]+|-)$/);
  if (!match) return null;

  const action = match[1] as 'add' | 'edit' | 'delete';
  const ownerId = match[2]!;
  const activePlatforms = match[3] === '-' ? [] : match[3]!.split(',');
  if (activePlatforms.some((platform) => !isSocialPlatform(platform))) {
    throw new ValidationError(
      'Pilihan platform pada panel notifier tidak valid. Jalankan `/notifier` kembali.',
    );
  }
  assertNotifierAccess({
    actorId: params.actorId,
    ownerId,
    memberPermissionBits: params.memberPermissionBits,
    policy: params.policy,
  });

  if (action !== 'add' && activePlatforms.length === 0) {
    throw new ValidationError('Belum ada profil yang dapat diedit atau dihapus.');
  }
  if (action === 'add' && activePlatforms.length === SOCIAL_PLATFORMS.length) {
    throw new ValidationError('Semua platform sudah terdaftar.');
  }

  return buildNotifierModal(action, params.actorId, activePlatforms);
}

export async function handleNotifierModalSubmit(params: {
  guildId: string;
  actorId: string;
  memberPermissionBits: bigint | null;
  customId: string;
  data: ExtractedModalData;
  useCases: AppUseCases;
}): Promise<ReturnType<typeof formatNotifierDeletedEmbed> | ReturnType<typeof formatNotifierChangeEmbed>> {
  const match = params.customId.match(/^notifier:submit:(add|edit|delete):([^:]+)$/);
  if (!match) {
    throw new ValidationError('Form notifier tidak dikenali. Jalankan `/notifier` kembali.');
  }

  const action = match[1] as 'add' | 'edit' | 'delete';
  assertNotifierAccess({
    actorId: params.actorId,
    ownerId: match[2]!,
    memberPermissionBits: params.memberPermissionBits,
    policy: params.useCases.accessPolicy,
  });

  const selected = params.data.selects.platforms ?? [];
  if (action === 'delete') {
    const deleted = await params.useCases.manageSocialNotifier.deleteProfiles(
      params.guildId,
      selected,
    );
    return formatNotifierDeletedEmbed(deleted.map(getSocialPlatformLabel));
  }

  if (selected.length !== 1 || !isSocialPlatform(selected[0]!)) {
    throw new ValidationError('Pilih satu platform media sosial.');
  }

  const profileUrl = params.data.text.profile_url;
  if (!profileUrl) {
    throw new ValidationError('Link profil wajib diisi.');
  }

  const profile =
    action === 'add'
      ? await params.useCases.manageSocialNotifier.addProfile({
          guildId: params.guildId,
          platform: selected[0],
          profileUrl,
        })
      : await params.useCases.manageSocialNotifier.editProfile({
          guildId: params.guildId,
          platform: selected[0],
          profileUrl,
        });

  const platformLabel = getSocialPlatformLabel(profile.platform);
  let channelId: string;
  try {
    channelId = await params.useCases.manageSocialNotifier.broadcast(
      params.guildId,
      formatNotifierAnnouncement(
        platformLabel,
        profile.profileUrl,
        action === 'add' ? 'added' : 'updated',
      ),
    );
  } catch (error) {
    console.error('Notifier profile saved but broadcast failed:', error);
    throw new ValidationError(
      'Link tersimpan, tetapi broadcast @everyone gagal. Periksa izin bot pada channel lalu gunakan Edit untuk mencoba lagi.',
    );
  }
  return formatNotifierChangeEmbed(
    platformLabel,
    profile.profileUrl,
    action === 'add' ? 'added' : 'updated',
    channelId,
  );
}
