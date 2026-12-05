import {
  type APIApplicationCommandInteractionDataOption,
  type APIAttachment,
  type APIChatInputApplicationCommandInteraction,
  type APIGuild,
  type APIInteraction,
  type APIMessageApplicationCommandInteraction,
  type APIMessageComponentInteraction,
  type APIModalSubmitInteraction,
  type APIRole,
  type APIUser,
  ApplicationCommandType,
  ComponentType,
  type EmbedBuilder,
  InteractionResponseType,
  InteractionType,
  MessageFlags,
  REST,
  Routes,
} from 'discord.js';
import {
  assertCommandAllowed,
  type CommandAccessPolicy,
} from '../../application/validation/command-access.js';
import { DEFAULT_STATS_METRICS } from '../../application/validation/server-stats-metrics.js';
import {
  type DownloaderChannelScope,
  resolveGuildAttachmentLimitBytes,
} from '../../domain/entities/downloader.js';
import type { GreetingSlot } from '../../domain/entities/daily-greeting.js';
import type { RoleNicknameTagSource } from '../../application/use-cases/manage-role-nicknames.use-case.js';
import type { NicknameTagPosition } from '../../domain/entities/role-nickname.js';
import {
  PermissionError,
  ValidationError,
} from '../../domain/errors/domain-error.js';
import type {
  CleanupScope,
  ServerStatMetric,
} from '../../domain/services/discord-gateway.js';
import {
  COMMAND_REQUIRED_PERMISSIONS,
  PUBLIC_SLASH_COMMANDS,
} from '../commands/command-permissions.js';
import type { AppUseCases } from '../commands/command-types.js';
import {
  formatCleanupResultEmbed,
  formatKickEmbed,
  formatSelfRolePanelMessage,
  formatServerStatsEmbed,
  formatSetupStatusEmbed,
  formatEmbedBannerUpdatedEmbed,
  formatRoleNicknameListEmbed,
  formatRoleNicknameRemovedEmbed,
  formatRoleNicknameRuleEmbed,
  formatStatsBuilderMessage,
  formatTempVoiceControlMessage,
  formatTempVoiceSetupBuilderMessage,
  SELF_ROLE_BUTTON_PREFIX,
  SELF_ROLE_SELECT_ID,
  STATS_BUILDER_PREFIX,
} from '../formatters/admin.formatter.js';
import {
  formatErrorEmbed,
  formatSuccessEmbed,
} from '../formatters/common.formatter.js';
import {
  formatCopyableMessageEmbed,
} from '../formatters/send-message.formatter.js';
import {
  formatDownloadedMediaMessage,
  formatDownloaderPanelMessage,
  formatDownloaderSetupBuilderMessage,
} from '../formatters/downloader.formatter.js';
import {
  buildSendMessageModal,
  handleSendMessageModalSubmit,
  SEND_MESSAGE_COPY_ID,
  SEND_MESSAGE_MODAL_ID,
} from '../helpers/send-message-handler.js';
import { createLinkButton } from '../theme/button-theme.js';
import { formatDailyGreetingConfigEmbed } from '../formatters/greeting.formatter.js';
import {
  formatVerifyPanelMessage,
  formatVerifySuccessEmbed,
} from '../formatters/member.formatter.js';
import { formatAmPremiumPanelMessage } from '../formatters/am-premium.formatter.js';
import {
  AM_PREFIX,
  buildAmPremiumModal,
  handleAmPremiumModalSubmit,
  isAmPremiumModalTrigger,
} from '../helpers/am-premium-handler.js';
import { parseVerifyMessageTarget } from '../commands/moderation.command.js';
import { sendGreetingBannerMessage } from '../helpers/daily-greeting-dispatcher.js';
import {
  buildManageHubPanel,
  extractModalData,
  handleManageAsyncUpdateComponent,
  handleManageExecuteComponent,
  handleManageModalSubmit,
  isManageAsyncUpdateComponent,
  isManageFastComponent,
  MGMT_PREFIX,
  type MgmtEntity,
  tryHandleManageFastInteraction,
} from '../helpers/manage-hub-handler.js';
import {
  addSelfRolePanelReactions,
  buildRolePanelModal,
  prepareRolePanelFromModal,
  ROLE_PANEL_MODAL_ID,
} from '../helpers/role-panel-handler.js';
import {
  buildNotifierPanel,
  handleNotifierButton,
  handleNotifierModalSubmit,
  NOTIFIER_PREFIX,
} from '../helpers/notifier-handler.js';
import {
  applyStatsBuilderUiSelection,
  handleStatsBuilderComponent,
  isStatsUpdateAction,
} from '../helpers/stats-builder-handler.js';
import {
  applyDownloaderSetupCategorySelection,
  buildDownloaderModal,
  DOWNLOADER_PREFIX,
  fetchDownloaderLyrics,
  handleDownloaderModalSubmit,
  isDownloaderLyricsAction,
  isDownloaderLyricsBackAction,
  isDownloaderLyricsCopyAction,
  isDownloaderLyricsModalSubmit,
  isDownloaderModalTrigger,
  isDownloaderSetupApplyAction,
  isDownloaderSetupUpdateAction,
  parseDownloaderLyricsCustomId,
  parseDownloaderSetupApplyCustomId,
} from '../helpers/downloader-handler.js';
import {
  applyTempVoiceSetupCategorySelection,
  buildTempVoiceModal,
  handleTempVoiceComponent,
  handleTempVoiceModalSubmit,
  isTempVoiceModalTrigger,
  isTempVoiceSetupApplyAction,
  isTempVoiceSetupUpdateAction,
  parseTempVoiceSetupApplyCustomId,
  TEMP_VOICE_PREFIX,
} from '../helpers/temp-voice-handler.js';
import {
  type EmbedBannerConfigSource,
  type PublicEmbedVisuals,
  resolveMemberRoleVisuals,
  type RoleVisualSource,
} from '../theme/bot-theme.js';
import {
  formatDownloaderLyricsCopyMessage,
  formatDownloaderLyricsMessage,
  restoreDownloaderMessageSnapshot,
} from '../formatters/downloader.formatter.js';

export interface HttpInteractionPayload {
  embeds: Array<ReturnType<EmbedBuilder['toJSON']>>;
  content?: string | null;
  components?: unknown[];
  attachments?: Array<{ id: string; filename: string; description?: string | null }>;
  files?: Array<{ name: string; data: Uint8Array; contentType?: string }>;
  attachmentDownloadLabel?: string | null;
  flags?: number;
}

function readGuildLabelFromMessage(interaction: APIInteraction): string {
  if ('guild' in interaction && interaction.guild && 'name' in interaction.guild) {
    const guildName = (interaction.guild as { name?: unknown }).name;
    if (typeof guildName === 'string' && guildName.trim()) return guildName.trim();
  }
  if (
    interaction.type === InteractionType.MessageComponent &&
    interaction.message?.embeds?.[0]?.description
  ) {
    const match = interaction.message.embeds[0].description.match(/^\[ ([^\]]+) \]/);
    if (match?.[1]) return match[1];
  }
  return 'Server Stats';
}

const COMMAND_TO_MGMT_ENTITY: Record<string, MgmtEntity> = {
  category: 'cat',
  channel: 'ch',
  role: 'rl',
};

export function tryExecuteFastHttpInteraction(
  interaction: APIInteraction,
  policy: CommandAccessPolicy,
): {
  type: InteractionResponseType;
  data: {
    embeds?: Array<ReturnType<EmbedBuilder['toJSON']>>;
    components?: unknown[];
    flags?: number;
    custom_id?: string;
    title?: string;
  };
} | null {
  try {
    if (
      interaction.type === InteractionType.ApplicationCommand &&
      interaction.data.name === 'send-message'
    ) {
      const guildId = interaction.guild_id;
      const member = interaction.member;
      if (!guildId || !member) {
        throw new ValidationError('Command ini hanya dapat dijalankan di dalam server.');
      }
      assertCommandAllowed({
        userId: member.user.id,
        memberPermissionBits: member.permissions ? BigInt(member.permissions) : null,
        requiredPermissionBit: COMMAND_REQUIRED_PERMISSIONS['send-message'] ?? null,
        policy,
      });
      const modal = buildSendMessageModal().toJSON();
      return {
        type: InteractionResponseType.Modal,
        data: {
          custom_id: modal.custom_id,
          title: modal.title,
          components: modal.components,
        },
      };
    }

    if (
      interaction.type === InteractionType.MessageComponent &&
      interaction.data.component_type === ComponentType.Button &&
      interaction.data.custom_id.startsWith(NOTIFIER_PREFIX)
    ) {
      const userId = interaction.member?.user.id ?? interaction.user?.id;
      if (!userId || !interaction.guild_id) {
        throw new ValidationError('Interaksi ini hanya dapat digunakan di dalam server.');
      }
      const modal = handleNotifierButton({
        actorId: userId,
        memberPermissionBits: interaction.member?.permissions
          ? BigInt(interaction.member.permissions)
          : null,
        customId: interaction.data.custom_id,
        policy,
      });
      if (modal) {
        const modalJson = modal.toJSON();
        return {
          type: InteractionResponseType.Modal,
          data: {
            custom_id: modalJson.custom_id,
            title: modalJson.title,
            components: modalJson.components,
          },
        };
      }
    }

    if (
      interaction.type === InteractionType.ApplicationCommand &&
      interaction.data.name in COMMAND_TO_MGMT_ENTITY
    ) {
      const entity = COMMAND_TO_MGMT_ENTITY[interaction.data.name]!;
      const guildId = interaction.guild_id;
      const member = interaction.member;
      if (!guildId || !member) {
        throw new ValidationError('Command ini hanya dapat dijalankan di dalam server.');
      }
      assertCommandAllowed({
        userId: member.user.id,
        memberPermissionBits: member.permissions ? BigInt(member.permissions) : null,
        requiredPermissionBit: COMMAND_REQUIRED_PERMISSIONS[interaction.data.name] ?? null,
        policy,
      });

      const panel = buildManageHubPanel(entity, member.user.id);
      return {
        type: InteractionResponseType.ChannelMessageWithSource,
        data: {
          embeds: panel.embeds.map((e) => e.toJSON()),
          components: panel.components.map((c) => c.toJSON()),
          flags: MessageFlags.Ephemeral,
        },
      };
    }

    if (
      interaction.type === InteractionType.ApplicationCommand &&
      interaction.data.name === 'role-panel'
    ) {
      const guildId = interaction.guild_id;
      const member = interaction.member;
      if (!guildId || !member) {
        throw new ValidationError('Command ini hanya dapat dijalankan di dalam server.');
      }
      assertCommandAllowed({
        userId: member.user.id,
        memberPermissionBits: member.permissions ? BigInt(member.permissions) : null,
        requiredPermissionBit: COMMAND_REQUIRED_PERMISSIONS['role-panel'] ?? null,
        policy,
      });

      const modal = buildRolePanelModal().toJSON();
      return {
        type: InteractionResponseType.Modal,
        data: {
          custom_id: modal.custom_id,
          title: modal.title,
          components: modal.components,
        },
      };
    }

    if (
      interaction.type === InteractionType.ApplicationCommand &&
      interaction.data.name === 'setup-stats'
    ) {
      const guildId = interaction.guild_id;
      const member = interaction.member;
      if (!guildId || !member) {
        throw new ValidationError('Command ini hanya dapat dijalankan di dalam server.');
      }
      assertCommandAllowed({
        userId: member.user.id,
        memberPermissionBits: member.permissions ? BigInt(member.permissions) : null,
        requiredPermissionBit: COMMAND_REQUIRED_PERMISSIONS['setup-stats'] ?? null,
        policy,
      });

      const chat = interaction as APIChatInputApplicationCommandInteraction;
      const options = new OptionReader(chat.data.options, chat.data.resolved?.users);
      const initialRoleId = options.getSnowflake('role');
      const initialMetrics: ServerStatMetric[] = initialRoleId
        ? [...DEFAULT_STATS_METRICS, 'role_members']
        : [...DEFAULT_STATS_METRICS];
      const panel = formatStatsBuilderMessage(
        readGuildLabelFromMessage(interaction),
        member.user.id,
        initialMetrics,
        initialRoleId,
      );

      return {
        type: InteractionResponseType.ChannelMessageWithSource,
        data: {
          embeds: panel.embeds.map((e) => e.toJSON()),
          components: panel.components.map((c) => c.toJSON()),
          flags: MessageFlags.Ephemeral,
        },
      };
    }

    if (
      interaction.type === InteractionType.MessageComponent &&
      isManageFastComponent(interaction.data?.custom_id ?? '')
    ) {
      const userId = interaction.member?.user.id ?? interaction.user?.id;
      if (!interaction.guild_id || !userId) {
        throw new ValidationError('Interaksi ini hanya dapat digunakan di dalam server.');
      }
      const values = 'values' in interaction.data ? interaction.data.values : [];
      const memberPerms = interaction.member?.permissions
        ? BigInt(interaction.member.permissions)
        : null;
      const outcome = tryHandleManageFastInteraction({
        actorId: userId,
        memberPermissionBits: memberPerms,
        customId: interaction.data.custom_id,
        values,
        policy,
      });
      if (outcome?.kind === 'modal') {
        const modalJson = outcome.modal.toJSON();
        return {
          type: InteractionResponseType.Modal,
          data: {
            custom_id: modalJson.custom_id,
            title: modalJson.title,
            components: modalJson.components,
          },
        };
      }
      if (outcome?.kind === 'update') {
        return {
          type: InteractionResponseType.UpdateMessage,
          data: {
            embeds: outcome.embeds.map((e) => e.toJSON()),
            components: outcome.components.map((c) => c.toJSON()),
          },
        };
      }
    }

    if (
      interaction.type === InteractionType.MessageComponent &&
      isTempVoiceModalTrigger(interaction.data?.custom_id ?? '')
    ) {
      const userId = interaction.member?.user.id ?? interaction.user?.id;
      if (!interaction.guild_id || !userId) {
        throw new ValidationError('Interaksi ini hanya dapat digunakan di dalam server.');
      }
      const modal = buildTempVoiceModal(interaction.data.custom_id);
      if (modal) {
        const modalJson = modal.toJSON();
        return {
          type: InteractionResponseType.Modal,
          data: {
            custom_id: modalJson.custom_id,
            title: modalJson.title,
            components: modalJson.components,
          },
        };
      }
    }

    if (
      interaction.type === InteractionType.MessageComponent &&
      isAmPremiumModalTrigger(interaction.data?.custom_id ?? '')
    ) {
      const userId = interaction.member?.user.id ?? interaction.user?.id;
      if (!interaction.guild_id || !userId) {
        throw new ValidationError('Interaksi ini hanya dapat digunakan di dalam server.');
      }
      const modalJson = buildAmPremiumModal(interaction.data.custom_id).toJSON();
      return {
        type: InteractionResponseType.Modal,
        data: {
          custom_id: modalJson.custom_id,
          title: modalJson.title,
          components: modalJson.components,
        },
      };
    }

    if (
      interaction.type === InteractionType.ModalSubmit &&
      isDownloaderLyricsModalSubmit(interaction.data?.custom_id ?? '')
    ) {
      return { type: InteractionResponseType.DeferredMessageUpdate, data: {} };
    }

    if (
      interaction.type === InteractionType.MessageComponent &&
      isDownloaderModalTrigger(interaction.data?.custom_id ?? '')
    ) {
      const userId = interaction.member?.user.id ?? interaction.user?.id;
      if (!interaction.guild_id || !userId) {
        throw new ValidationError('Interaksi ini hanya dapat digunakan di dalam server.');
      }
      const modalJson = buildDownloaderModal(interaction.data?.custom_id ?? '').toJSON();
      return {
        type: InteractionResponseType.Modal,
        data: {
          custom_id: modalJson.custom_id,
          title: modalJson.title,
          components: modalJson.components,
        },
      };
    }

    if (
      interaction.type === InteractionType.MessageComponent &&
      isDownloaderSetupUpdateAction(interaction.data?.custom_id ?? '')
    ) {
      const userId = interaction.member?.user.id ?? interaction.user?.id;
      if (!interaction.guild_id || !userId) {
        throw new ValidationError('Interaksi ini hanya dapat digunakan di dalam server.');
      }
      const memberPerms = interaction.member?.permissions
        ? BigInt(interaction.member.permissions)
        : null;
      const values = 'values' in interaction.data ? interaction.data.values : [];
      const panel = applyDownloaderSetupCategorySelection({
        guildName: readGuildLabelFromMessage(interaction),
        actorId: userId,
        memberPermissionBits: memberPerms,
        customId: interaction.data.custom_id,
        values,
        policy,
      });
      return {
        type: InteractionResponseType.UpdateMessage,
        data: {
          embeds: panel.embeds.map((e) => e.toJSON()),
          components: panel.components.map((c) => c.toJSON()),
        },
      };
    }

    if (
      interaction.type === InteractionType.MessageComponent &&
      isTempVoiceSetupUpdateAction(interaction.data?.custom_id ?? '')
    ) {
      const userId = interaction.member?.user.id ?? interaction.user?.id;
      if (!interaction.guild_id || !userId) {
        throw new ValidationError('Interaksi ini hanya dapat digunakan di dalam server.');
      }
      const memberPerms = interaction.member?.permissions
        ? BigInt(interaction.member.permissions)
        : null;
      const values = 'values' in interaction.data ? interaction.data.values : [];
      const panel = applyTempVoiceSetupCategorySelection({
        guildName: readGuildLabelFromMessage(interaction),
        actorId: userId,
        memberPermissionBits: memberPerms,
        customId: interaction.data.custom_id,
        values,
        policy,
      });
      return {
        type: InteractionResponseType.UpdateMessage,
        data: {
          embeds: panel.embeds.map((e) => e.toJSON()),
          components: panel.components.map((c) => c.toJSON()),
        },
      };
    }

    if (
      interaction.type === InteractionType.MessageComponent &&
      isStatsUpdateAction(interaction.data?.custom_id ?? '')
    ) {
      const userId = interaction.member?.user.id ?? interaction.user?.id;
      if (!interaction.guild_id || !userId) {
        throw new ValidationError('Interaksi ini hanya dapat digunakan di dalam server.');
      }
      const memberPerms = interaction.member?.permissions
        ? BigInt(interaction.member.permissions)
        : null;
      assertCommandAllowed({
        userId,
        memberPermissionBits: memberPerms,
        requiredPermissionBit: COMMAND_REQUIRED_PERMISSIONS['setup-stats'] ?? null,
        policy,
      });

      const values = 'values' in interaction.data ? interaction.data.values : [];
      const panel = applyStatsBuilderUiSelection({
        guildName: readGuildLabelFromMessage(interaction),
        actorId: userId,
        customId: interaction.data.custom_id,
        values,
      });

      return {
        type: InteractionResponseType.UpdateMessage,
        data: {
          embeds: panel.embeds.map((e) => e.toJSON()),
          components: panel.components.map((c) => c.toJSON()),
        },
      };
    }

    return null;
  } catch (error) {
    if (error instanceof PermissionError || error instanceof ValidationError) {
      return {
        type: InteractionResponseType.ChannelMessageWithSource,
        data: {
          embeds: [formatErrorEmbed(error).toJSON()],
          flags: MessageFlags.Ephemeral,
        },
      };
    }
    throw error;
  }
}

export function isEphemeralHttpInteraction(interaction: APIInteraction): boolean {
  if (interaction.type === InteractionType.MessageComponent) {
    return true;
  }
  if (interaction.type === InteractionType.ApplicationCommand) {
    return !PUBLIC_SLASH_COMMANDS.has(interaction.data.name);
  }
  if (
    interaction.type === InteractionType.ModalSubmit &&
    interaction.data.custom_id.startsWith(DOWNLOADER_PREFIX)
  ) {
    return false;
  }
  return true;
}

export function resolveInitialHttpAck(interaction: APIInteraction): {
  type: InteractionResponseType;
  data?: { flags: number };
} {
  if (
    interaction.type === InteractionType.MessageComponent &&
    (isStatsUpdateAction(interaction.data?.custom_id ?? '') ||
      isTempVoiceSetupUpdateAction(interaction.data?.custom_id ?? '') ||
      isDownloaderSetupUpdateAction(interaction.data?.custom_id ?? '') ||
    isDownloaderLyricsAction(interaction.data?.custom_id ?? '') ||
    isDownloaderLyricsBackAction(interaction.data?.custom_id ?? '') ||
      isManageAsyncUpdateComponent(interaction.data?.custom_id ?? ''))
  ) {
    return { type: InteractionResponseType.DeferredMessageUpdate };
  }

  const ephemeral = isEphemeralHttpInteraction(interaction);
  return {
    type: InteractionResponseType.DeferredChannelMessageWithSource,
    data: ephemeral ? { flags: MessageFlags.Ephemeral } : undefined,
  };
}

class OptionReader {
  private readonly byName = new Map<string, APIApplicationCommandInteractionDataOption>();
  private readonly subcommandName: string | null = null;

  constructor(
    options: APIApplicationCommandInteractionDataOption[] | undefined,
    private readonly resolvedUsers: Record<string, APIUser> = {},
    private readonly resolvedAttachments: Record<string, APIAttachment> = {},
  ) {
    const first = options?.[0];
    if (first && first.type === 1 && 'options' in first) {
      this.subcommandName = first.name;
      for (const opt of first.options ?? []) {
        this.byName.set(opt.name, opt);
      }
      return;
    }
    for (const opt of options ?? []) {
      this.byName.set(opt.name, opt);
    }
  }

  getSubcommand(): string {
    if (!this.subcommandName) {
      throw new ValidationError('Subcommand wajib dipilih.');
    }
    return this.subcommandName;
  }

  private getRawValue(name: string): unknown {
    const opt = this.byName.get(name);
    return opt && 'value' in opt ? opt.value : undefined;
  }

  getString(name: string): string | null {
    const value = this.getRawValue(name);
    return typeof value === 'string' ? value : null;
  }

  getRequiredString(name: string): string {
    const val = this.getString(name);
    if (val === null) {
      throw new ValidationError(`Opsi \`${name}\` wajib diisi.`);
    }
    return val;
  }

  getBoolean(name: string): boolean | null {
    const value = this.getRawValue(name);
    return typeof value === 'boolean' ? value : null;
  }

  getAttachment(name: string): { url: string; contentType: string | null } | null {
    const id = this.getSnowflake(name);
    const attachment = id ? this.resolvedAttachments[id] : undefined;
    if (!attachment) return null;
    return { url: attachment.url, contentType: attachment.content_type ?? null };
  }

  getSnowflake(name: string): string | null {
    const value = this.getRawValue(name);
    return typeof value === 'string' ? value : null;
  }

  getRequiredSnowflake(name: string): string {
    const val = this.getSnowflake(name);
    if (!val) {
      throw new ValidationError(`Opsi \`${name}\` wajib diisi.`);
    }
    return val;
  }

  getResolvedUser(name: string): APIUser | null {
    const userId = this.getSnowflake(name);
    if (!userId) return null;
    return this.resolvedUsers[userId] ?? null;
  }
}

function formatUserTag(user: APIUser): string {
  return user.discriminator === '0' ? user.username : `${user.username}#${user.discriminator}`;
}

function buildUserAvatarUrl(user: APIUser): string {
  if (user.avatar) {
    const ext = user.avatar.startsWith('a_') ? 'gif' : 'png';
    return `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.${ext}?size=256`;
  }
  const index = Number((BigInt(user.id) >> 22n) % 6n);
  return `https://cdn.discordapp.com/embed/avatars/${index}.png`;
}

export interface HttpInteractionRuntime {
  rest: REST;
  useCases: AppUseCases;
}

async function fetchGuildSummary(
  rest: REST,
  guildId: string,
): Promise<{ name: string; iconUrl: string | null; premiumTier: number }> {
  const guild = (await rest.get(Routes.guild(guildId)).catch(() => null)) as APIGuild | null;
  if (!guild) return { name: 'Server', iconUrl: null, premiumTier: 0 };
  const iconUrl = guild.icon
    ? `https://cdn.discordapp.com/icons/${guild.id}/${guild.icon}.${guild.icon.startsWith('a_') ? 'gif' : 'png'}?size=256`
    : null;
  return { name: guild.name, iconUrl, premiumTier: guild.premium_tier ?? 0 };
}

async function fetchHttpPublicVisuals(
  rest: REST,
  guildId: string,
  member: { user: APIUser; roles?: readonly string[] },
  guildInfo: { name: string; iconUrl: string | null },
  configureGuild?: EmbedBannerConfigSource,
): Promise<PublicEmbedVisuals> {
  const [rawRoles, guildConfig] = await Promise.all([
    rest.get(Routes.guildRoles(guildId)).catch(() => null),
    configureGuild ? configureGuild.getConfig(guildId).catch(() => null) : Promise.resolve(null),
  ]);
  const memberRoleIds = new Set(member.roles ?? []);
  const memberRoles: RoleVisualSource[] = Array.isArray(rawRoles)
    ? (rawRoles as APIRole[])
        .filter((r) => memberRoleIds.has(r.id))
        .map((r) => ({
          id: r.id,
          name: r.name,
          position: r.position,
          color: r.color,
          icon: r.icon ?? null,
          unicodeEmoji: r.unicode_emoji ?? null,
        }))
    : [];

  const { roleIconUrl, roleColorHex } = resolveMemberRoleVisuals(memberRoles, guildId);

  return {
    actorId: member.user.id,
    actorUsername: member.user.username,
    actorAvatarUrl: buildUserAvatarUrl(member.user),
    roleIconUrl,
    roleColorHex,
    guildIconUrl: guildInfo.iconUrl,
    bannerImageUrl: guildConfig?.embedBannerUrl ?? null,
  };
}

async function sendChannelPayload(
  rest: REST,
  channelId: string,
  payload: {
    embeds?: EmbedBuilder[];
    components?: Array<{ toJSON(): unknown }>;
    files?: Array<{ name: string; data: Uint8Array; contentType?: string }>;
  },
): Promise<{ id: string }> {
  const sent = (await rest.post(Routes.channelMessages(channelId), {
    body: {
      ...(payload.embeds ? { embeds: payload.embeds.map((e) => e.toJSON()) } : {}),
      ...(payload.components ? { components: payload.components.map((c) => c.toJSON()) } : {}),
    },
    files: payload.files?.map((file) => ({
      ...file,
      data: Buffer.from(file.data),
    })),
  })) as { id: string };
  return sent;
}

async function publishHttpTempVoicePanel(params: {
  runtime: HttpInteractionRuntime;
  guildId: string;
  guildInfo: { name: string; iconUrl: string | null };
  member: { user: APIUser; roles?: readonly string[] } | undefined;
  setup: {
    categoryId: string | null;
    hubChannelId: string;
    controlChannelId: string;
  };
}): Promise<void> {
  const visuals = params.member
    ? await fetchHttpPublicVisuals(
        params.runtime.rest,
        params.guildId,
        params.member,
        params.guildInfo,
        params.runtime.useCases.configureGuild,
      )
    : undefined;
  const sent = await sendChannelPayload(
    params.runtime.rest,
    params.setup.controlChannelId,
    formatTempVoiceControlMessage(
      params.guildInfo.name,
      params.setup.hubChannelId,
      visuals,
    ),
  );
  await params.runtime.useCases.manageTempVoice.saveConfig({
    guildId: params.guildId,
    hubChannelId: params.setup.hubChannelId,
    categoryId: params.setup.categoryId,
    interfaceChannelId: params.setup.controlChannelId,
    interfaceMessageId: sent.id,
  });
}

async function publishHttpDownloaderPanel(params: {
  runtime: HttpInteractionRuntime;
  guildId: string;
  guildInfo: { name: string; iconUrl: string | null };
  member: { user: APIUser; roles?: readonly string[] } | undefined;
  setup: {
    categoryId: string | null;
    spotifyChannelId: string;
    tiktokChannelId: string;
    instagramChannelId: string;
  };
}): Promise<void> {
  const visuals = params.member
    ? await fetchHttpPublicVisuals(
        params.runtime.rest,
        params.guildId,
        params.member,
        params.guildInfo,
        params.runtime.useCases.configureGuild,
      )
    : undefined;
  const targets: Array<{ scope: DownloaderChannelScope; channelId: string }> = [
    { scope: 'spotify', channelId: params.setup.spotifyChannelId },
    { scope: 'tiktok', channelId: params.setup.tiktokChannelId },
    { scope: 'instagram', channelId: params.setup.instagramChannelId },
  ];
  const sentMessages = await Promise.all(
    targets.map((target) =>
      sendChannelPayload(
        params.runtime.rest,
        target.channelId,
        formatDownloaderPanelMessage(
          params.guildInfo.name,
          target.channelId,
          visuals,
          target.scope,
        ),
      ),
    ),
  );
  await params.runtime.useCases.manageDownloader.saveConfig({
    guildId: params.guildId,
    categoryId: params.setup.categoryId,
    channelId: params.setup.spotifyChannelId,
    panelMessageId: sentMessages[0]!.id,
    spotifyChannelId: params.setup.spotifyChannelId,
    tiktokChannelId: params.setup.tiktokChannelId,
    instagramChannelId: params.setup.instagramChannelId,
  });
}

async function handleChatCommand(
  interaction: APIChatInputApplicationCommandInteraction,
  runtime: HttpInteractionRuntime,
): Promise<HttpInteractionPayload> {
  const guildId = interaction.guild_id;
  const member = interaction.member;
  if (!guildId || !member) {
    throw new ValidationError('Command ini hanya dapat dijalankan di dalam server.');
  }

  const commandName = interaction.data.name;
  assertCommandAllowed({
    userId: member.user.id,
    memberPermissionBits: interaction.member?.permissions ? BigInt(interaction.member.permissions) : null,
    requiredPermissionBit: COMMAND_REQUIRED_PERMISSIONS[commandName] ?? null,
    policy: runtime.useCases.accessPolicy,
  });

  const actor = member.user;
  const options = new OptionReader(
    interaction.data.options,
    interaction.data.resolved?.users,
    interaction.data.resolved?.attachments,
  );
  const { useCases, rest } = runtime;

  if (commandName === 'notifier') {
    const { channelId, profiles } = await useCases.manageSocialNotifier.open(
      guildId,
      options.getSnowflake('channel'),
    );
    const panel = buildNotifierPanel({
      actorId: actor.id,
      channelId,
      profiles,
    });
    return {
      embeds: panel.embeds.map((embed) => embed.toJSON()),
      components: panel.components.map((component) => component.toJSON()),
    };
  }

  if (commandName === 'setup-banner') {
    const updated = await useCases.configureGuild.updateEmbedBanner({
      guildId,
      url: options.getString('url'),
      attachment: options.getAttachment('file'),
      reset: options.getBoolean('reset'),
    });
    return {
      embeds: [formatEmbedBannerUpdatedEmbed(updated.embedBannerUrl).toJSON()],
    };
  }

  if (commandName === 'setup-verify') {
    const channelId = options.getRequiredSnowflake('channel');
    const roleId = options.getRequiredSnowflake('role');
    const title = options.getString('title');
    const description = options.getString('description');

    const [guildInfo, { roleName }] = await Promise.all([
      fetchGuildSummary(rest, guildId),
      useCases.configureGuild.setVerifyConfig(guildId, channelId, roleId),
    ]);
    const visuals = await fetchHttpPublicVisuals(rest, guildId, member, guildInfo, useCases.configureGuild);

    await sendChannelPayload(
      rest,
      channelId,
      formatVerifyPanelMessage(guildInfo.name, roleId, title, description, visuals),
    );
    return {
      embeds: [
        formatSuccessEmbed(
          'Verification Ready',
          `Panel verifikasi dikirim ke <#${channelId}> untuk role **${roleName}**.`,
        ).toJSON(),
      ],
    };
  }

  if (commandName === 'setup-stats') {
    const initialRoleId = options.getSnowflake('role');
    const initialMetrics: ServerStatMetric[] = initialRoleId
      ? [...DEFAULT_STATS_METRICS, 'role_members']
      : [...DEFAULT_STATS_METRICS];
    const guildInfo = await fetchGuildSummary(rest, guildId);
    const panel = formatStatsBuilderMessage(guildInfo.name, member.user.id, initialMetrics, initialRoleId);
    return {
      embeds: panel.embeds.map((e) => e.toJSON()),
      components: panel.components.map((c) => c.toJSON()),
    };
  }

  if (commandName === 'update-stats') {
    const result = await useCases.configureGuild.updateServerStats(guildId);
    return {
      embeds: [
        formatSuccessEmbed(
          'Stats Updated',
          `${result.updatedChannels} dari ${result.checkedChannels} counter voice channel diperbarui.`,
        ).toJSON(),
      ],
    };
  }

  if (commandName === 'setup-status') {
    const [guildInfo, config] = await Promise.all([
      fetchGuildSummary(rest, guildId),
      useCases.configureGuild.getConfig(guildId),
    ]);
    return { embeds: [formatSetupStatusEmbed(guildInfo.name, config).toJSON()] };
  }

  if (commandName === 'setup-voice') {
    const parentId = options.getSnowflake('category');
    const hubName = options.getString('hub_name');
    const controlChannelId = options.getSnowflake('control_channel');

    if (!parentId && !hubName && !controlChannelId) {
      const guildInfo = await fetchGuildSummary(rest, guildId);
      const panel = formatTempVoiceSetupBuilderMessage(guildInfo.name, member.user.id, null);
      return {
        embeds: panel.embeds.map((e) => e.toJSON()),
        components: panel.components.map((c) => c.toJSON()),
      };
    }

    const [guildInfo, setupResult] = await Promise.all([
      fetchGuildSummary(rest, guildId),
      useCases.manageTempVoice.setupVoiceChannels({
        guildId,
        everyoneRoleId: guildId,
        parentId,
        hubName,
        controlChannelId,
      }),
    ]);
    await publishHttpTempVoicePanel({
      runtime,
      guildId,
      guildInfo,
      member,
      setup: setupResult,
    });
    return {
      embeds: [
        formatSuccessEmbed(
          'Temp Voice Ready',
          `Hub <#${setupResult.hubChannelId}> (\`${setupResult.hubName}\`) & panel kontrol di <#${setupResult.controlChannelId}> siap digunakan.`,
        ).toJSON(),
      ],
    };
  }

  if (commandName === 'setup-greeting') {
    const config = await useCases.manageDailyGreetings.configure({
      guildId,
      channelId: options.getSnowflake('channel'),
      morningTime: options.getString('morning_time'),
      nightTime: options.getString('night_time'),
      timezone: options.getString('timezone'),
      enabled: options.getBoolean('enabled'),
    });

    const guildInfo = await fetchGuildSummary(rest, guildId);
    const preview = options.getString('preview') as GreetingSlot | null;
    if (preview) {
      if (!config.channelId) {
        throw new ValidationError('Pilih opsi `channel` terlebih dahulu untuk mengirim preview salam.');
      }
      await sendGreetingBannerMessage({
        rest,
        channelId: config.channelId,
        slot: preview,
        hhmm: preview === 'morning' ? config.morningTime : config.nightTime,
        timezone: config.timezone,
        guildName: guildInfo.name,
      });
    }

    return {
      embeds: [formatDailyGreetingConfigEmbed(guildInfo.name, config, preview).toJSON()],
    };
  }

  if (commandName === 'setup-downloader') {
    const parentId = options.getSnowflake('category');

    if (!parentId) {
      const guildInfo = await fetchGuildSummary(rest, guildId);
      const panel = formatDownloaderSetupBuilderMessage(guildInfo.name, member.user.id, null);
      return {
        embeds: panel.embeds.map((e) => e.toJSON()),
        components: panel.components.map((c) => c.toJSON()),
      };
    }

    const [guildInfo, setupResult] = await Promise.all([
      fetchGuildSummary(rest, guildId),
      useCases.manageDownloader.setupChannels({
        guildId,
        parentId,
      }),
    ]);
    await publishHttpDownloaderPanel({
      runtime,
      guildId,
      guildInfo,
      member,
      setup: setupResult,
    });
    return {
      embeds: [
        formatSuccessEmbed(
          'Media Downloader Ready',
          `Category <#${setupResult.categoryId}> siap dengan 3 channel khusus:\n• <#${setupResult.spotifyChannelId}> (\`/play\`)\n• <#${setupResult.tiktokChannelId}> (\`/tiktok\`)\n• <#${setupResult.instagramChannelId}> (\`/instagram\`)`,
        ).toJSON(),
      ],
    };
  }

  if (commandName === 'setup-ampremium') {
    const channelId = options.getSnowflake('channel');
    const categoryId = options.getSnowflake('category');
    const [guildInfo, setupResult] = await Promise.all([
      fetchGuildSummary(rest, guildId),
      useCases.manageAmPremium.setupPanelChannel({
        guildId,
        channelId,
        categoryId,
      }),
    ]);
    const visuals = await fetchHttpPublicVisuals(
      rest,
      guildId,
      member,
      guildInfo,
      useCases.configureGuild,
    );
    await sendChannelPayload(
      rest,
      setupResult.channelId,
      formatAmPremiumPanelMessage(guildInfo.name, visuals),
    );
    const statusText = setupResult.created
      ? `Channel baru <#${setupResult.channelId}> berhasil dibuat dan panel AM Premium Generator sudah dikirim.`
      : `Panel AM Premium Generator berhasil dikirim ke <#${setupResult.channelId}>.`;
    return {
      embeds: [formatSuccessEmbed('AM Premium Panel Ready', statusText).toJSON()],
    };
  }

  if (commandName === 'setup-nickname') {
    const sub = options.getSubcommand();
    if (sub === 'set') {
      const rule = await useCases.manageRoleNicknames.setRule({
        guildId,
        roleId: options.getRequiredSnowflake('role'),
        position: options.getRequiredString('position') as NicknameTagPosition,
        source: (options.getString('source') as RoleNicknameTagSource | null) ?? 'custom',
        tag: options.getString('tag'),
      });
      return { embeds: [formatRoleNicknameRuleEmbed(rule).toJSON()] };
    }
    if (sub === 'remove') {
      const roleId = options.getRequiredSnowflake('role');
      await useCases.manageRoleNicknames.removeRule(guildId, roleId);
      return { embeds: [formatRoleNicknameRemovedEmbed(roleId).toJSON()] };
    }
    if (sub === 'list') {
      const rules = await useCases.manageRoleNicknames.listRules(guildId);
      return { embeds: [formatRoleNicknameListEmbed(rules).toJSON()] };
    }
    const targetUserId = options.getRequiredSnowflake('user');
    const updated = await useCases.manageRoleNicknames.syncMember(guildId, targetUserId);
    return {
      embeds: [
        formatSuccessEmbed(
          'Nickname Synced',
          updated
            ? `Nickname <@${targetUserId}> berhasil diperbarui sesuai aturan role.`
            : `Nickname <@${targetUserId}> sudah sesuai (atau tidak dapat diubah oleh bot).`,
        ).toJSON(),
      ],
    };
  }

  if (commandName in COMMAND_TO_MGMT_ENTITY) {
    const panel = buildManageHubPanel(COMMAND_TO_MGMT_ENTITY[commandName]!, member.user.id);
    return {
      embeds: panel.embeds.map((e) => e.toJSON()),
      components: panel.components.map((c) => c.toJSON()),
    };
  }

  if (commandName === 'cleanup-server') {
    const result = await useCases.manageChannels.cleanup({
      guildId,
      scope: options.getString('scope') as CleanupScope | null,
      categoryId: options.getSnowflake('category'),
      currentChannelId: interaction.channel_id ?? null,
      keepCurrent: options.getBoolean('keep_current'),
      confirm: options.getBoolean('confirm') ?? false,
    });
    return { embeds: [formatCleanupResultEmbed(result).toJSON()] };
  }

  if (commandName === 'give-role' || commandName === 'take-role') {
    const targetUserId = options.getRequiredSnowflake('member');
    const roleId = options.getRequiredSnowflake('role');
    const actorTag = formatUserTag(actor);

    if (commandName === 'give-role') {
      const { changed, roleName } = await useCases.manageRoles.giveRole(
        guildId,
        targetUserId,
        roleId,
        actorTag,
      );
      if (changed) {
        await useCases.manageRoleNicknames?.syncMember(guildId, targetUserId).catch(() => {});
      }
      const summary = changed
        ? `Role **${roleName}** diberikan kepada <@${targetUserId}>.`
        : `<@${targetUserId}> sudah memiliki role **${roleName}**.`;
      return { embeds: [formatSuccessEmbed('Role Assigned', summary).toJSON()] };
    }

    const { changed, roleName } = await useCases.manageRoles.takeRole(
      guildId,
      targetUserId,
      roleId,
      actorTag,
    );
    if (changed) {
      await useCases.manageRoleNicknames?.syncMember(guildId, targetUserId).catch(() => {});
    }
    const summary = changed
      ? `Role **${roleName}** dicabut dari <@${targetUserId}>.`
      : `<@${targetUserId}> memang tidak memiliki role **${roleName}**.`;
    return { embeds: [formatSuccessEmbed('Role Removed', summary).toJSON()] };
  }

  if (commandName === 'role-panel') {
    const channelId = options.getRequiredSnowflake('channel');
    const title = options.getRequiredString('title');
    const rolesRaw = options.getRequiredString('roles');
    const description = options.getString('description');

    const [guildInfo, prepared] = await Promise.all([
      fetchGuildSummary(rest, guildId),
      useCases.manageRoles.prepareSelfRolePanel({
        guildId,
        title,
        description,
        rolesRaw,
        mode: 'select',
      }),
    ]);
    const visuals = await fetchHttpPublicVisuals(rest, guildId, member, guildInfo, useCases.configureGuild);

    const sent = await sendChannelPayload(
      rest,
      channelId,
      {
        ...formatSelfRolePanelMessage({
          guildName: guildInfo.name,
          title: prepared.title,
          description: prepared.description,
          mode: prepared.mode,
          roles: prepared.roles,
          visuals,
        }),
      },
    );

    await useCases.manageRoles.saveSelfRolePanel({
      guildId,
      channelId,
      messageId: sent.id,
      title: prepared.title,
      description: prepared.description,
      mode: prepared.mode,
      roles: prepared.roles,
    });

    return {
      embeds: [
        formatSuccessEmbed(
          'Self-Role Panel Posted',
          `Panel **${prepared.title}** (\`${prepared.roles.length}\` role) berhasil dikirim ke <#${channelId}>.`,
        ).toJSON(),
      ],
    };
  }

  if (commandName === 'server-stats') {
    const targetRoleId = options.getSnowflake('role');
    const [guildInfo, counts] = await Promise.all([
      fetchGuildSummary(rest, guildId),
      useCases.configureGuild.getServerStatsSnapshot(guildId, targetRoleId),
    ]);
    const visuals = await fetchHttpPublicVisuals(rest, guildId, member, guildInfo, useCases.configureGuild);
    return {
      embeds: [formatServerStatsEmbed(counts, undefined, visuals).toJSON()],
    };
  }

  const DOWNLOADER_COMMAND_SCOPE: Record<string, DownloaderChannelScope | undefined> = {
    play: 'spotify',
    tiktok: 'tiktok',
    instagram: 'instagram',
    download: undefined,
  };

  if (commandName in DOWNLOADER_COMMAND_SCOPE) {
    const scope = DOWNLOADER_COMMAND_SCOPE[commandName];
    const url =
      scope === 'tiktok' || scope === 'instagram'
        ? options.getRequiredString('url')
        : (options.getString('query') ?? options.getRequiredString('url'));
    const guildInfo = await fetchGuildSummary(rest, guildId);
    const [result, visuals] = await Promise.all([
      useCases.manageDownloader.download({
        guildId,
        channelId: interaction.channel_id ?? null,
        url,
        scope,
        maxAttachmentBytes: resolveGuildAttachmentLimitBytes(guildInfo.premiumTier),
      }),
      fetchHttpPublicVisuals(rest, guildId, member, guildInfo, useCases.configureGuild),
    ]);
    const formatted = formatDownloadedMediaMessage(result, visuals);
    return {
      embeds: formatted.embeds.map((e) => e.toJSON()),
      components: formatted.components.map((c) => c.toJSON()),
      files: formatted.files,
      attachmentDownloadLabel: formatted.attachmentDownloadLabel,
    };
  }

  if (commandName === 'kick') {
    const target = options.getResolvedUser('member');
    const targetId = target?.id ?? options.getRequiredSnowflake('member');
    const [guildInfo, { reason }] = await Promise.all([
      fetchGuildSummary(rest, guildId),
      useCases.moderateMember.kick({
        guildId,
        actorId: actor.id,
        targetId,
        reason: options.getString('reason'),
      }),
    ]);
    const visuals = await fetchHttpPublicVisuals(rest, guildId, member, guildInfo, useCases.configureGuild);
    const targetTag = target ? formatUserTag(target) : targetId;
    return {
      embeds: [formatKickEmbed(targetTag, targetId, actor.id, reason, visuals).toJSON()],
    };
  }

  if (commandName === 'verify') {
    const target = options.getResolvedUser('user');
    const targetId = target?.id ?? options.getRequiredSnowflake('user');
    if (target?.bot) {
      throw new ValidationError('Bot tidak memerlukan verifikasi member.');
    }
    const msgTarget = parseVerifyMessageTarget(
      options.getString('message'),
      interaction.channel_id ?? null,
    );
    const result = await useCases.verifyMember.verify(guildId, targetId);
    await useCases.manageRoleNicknames?.syncMember(guildId, targetId).catch(() => {});
    const reacted = msgTarget
      ? await reactCheckOnHttpMessage(rest, msgTarget.channelId, msgTarget.messageId)
      : false;

    return {
      embeds: [formatVerifySuccessEmbed(targetId, result, reacted).toJSON()],
    };
  }

  throw new ValidationError(`Command \`/${commandName}\` tidak dikenali.`);
}

async function handleComponentInteraction(
  interaction: APIMessageComponentInteraction,
  runtime: HttpInteractionRuntime,
): Promise<HttpInteractionPayload> {
  const guildId = interaction.guild_id;
  const userId = interaction.member?.user.id ?? interaction.user?.id;
  if (!guildId || !userId) {
    throw new ValidationError('Interaksi ini hanya dapat digunakan di dalam server.');
  }

  const customId = interaction.data.custom_id;
  if (
    interaction.data.component_type === ComponentType.Button &&
    customId === SEND_MESSAGE_COPY_ID
  ) {
    return {
      embeds: [formatCopyableMessageEmbed(interaction.message.content).toJSON()],
    };
  }

  if (
    isDownloaderLyricsAction(customId) ||
    isDownloaderLyricsBackAction(customId) ||
    isDownloaderLyricsCopyAction(customId)
  ) {
    const { title, artist } = parseDownloaderLyricsCustomId(customId);
    if (isDownloaderLyricsCopyAction(customId)) {
      const lyrics = await fetchDownloaderLyrics(customId);
      return {
        embeds: [formatDownloaderLyricsCopyMessage(title, lyrics).toJSON()],
      };
    }

    if (isDownloaderLyricsBackAction(customId)) {
      const snapshot = await runtime.useCases.manageDownloader.getMessageSnapshot(
        interaction.message.id,
      );
      if (!snapshot) {
        throw new ValidationError('Kartu downloader sudah kedaluwarsa. Jalankan ulang unduhan lagu.');
      }
      const original = restoreDownloaderMessageSnapshot(snapshot);
      return {
        content: original.content,
        embeds: original.embeds.map((embed) => embed.toJSON()),
        components: original.components.map((component) => component.toJSON()),
        attachments: original.attachments,
      };
    }

    await runtime.useCases.manageDownloader.saveMessageSnapshot(interaction.message.id, {
      content: interaction.message.content || null,
      embeds: interaction.message.embeds,
      components: interaction.message.components ?? [],
      attachments:
        interaction.message.attachments?.map((attachment) => ({
          id: attachment.id,
          filename: attachment.filename,
          description: attachment.description,
        })) ?? [],
    });
    const lyrics = await fetchDownloaderLyrics(customId);
    const view = formatDownloaderLyricsMessage(title, artist, lyrics);
    return {
      content: interaction.message.content || null,
      embeds: view.embeds.map((embed) => embed.toJSON()),
      components: view.components.map((component) => component.toJSON()),
      attachments:
        interaction.message.attachments?.map((attachment) => ({
          id: attachment.id,
          filename: attachment.filename,
          description: attachment.description,
        })) ?? [],
    };
  }

  if (customId.startsWith(MGMT_PREFIX)) {
    const memberPerms = interaction.member?.permissions
      ? BigInt(interaction.member.permissions)
      : null;
    if (isManageFastComponent(customId)) {
      const values = 'values' in interaction.data ? interaction.data.values : [];
      const fast = tryHandleManageFastInteraction({
        actorId: userId,
        memberPermissionBits: memberPerms,
        customId,
        values,
        policy: runtime.useCases.accessPolicy,
      });
      if (fast?.kind === 'update') {
        return {
          embeds: fast.embeds.map((e) => e.toJSON()),
          components: fast.components.map((c) => c.toJSON()),
        };
      }
    }

    if (isManageAsyncUpdateComponent(customId)) {
      const values = 'values' in interaction.data ? interaction.data.values : [];
      const updated = await handleManageAsyncUpdateComponent({
        guildId,
        actorId: userId,
        memberPermissionBits: memberPerms,
        customId,
        values,
        messageComponents: interaction.message?.components,
        useCases: runtime.useCases,
      });
      return {
        embeds: updated.embeds.map((e) => e.toJSON()),
        components: updated.components.map((c) => c.toJSON()),
      };
    }

    const result = await handleManageExecuteComponent({
      guildId,
      channelId: interaction.channel_id ?? null,
      actorId: userId,
      memberPermissionBits: memberPerms,
      customId,
      messageComponents: interaction.message?.components,
      useCases: runtime.useCases,
    });
    return { embeds: result.embeds.map((e) => e.toJSON()) };
  }

  if (isDownloaderSetupUpdateAction(customId)) {
    const guildInfo = await fetchGuildSummary(runtime.rest, guildId);
    const values = 'values' in interaction.data ? interaction.data.values : [];
    const memberPerms = interaction.member?.permissions
      ? BigInt(interaction.member.permissions)
      : null;
    const panel = applyDownloaderSetupCategorySelection({
      guildName: guildInfo.name,
      actorId: userId,
      memberPermissionBits: memberPerms,
      customId,
      values,
      policy: runtime.useCases.accessPolicy,
    });
    return {
      embeds: panel.embeds.map((e) => e.toJSON()),
      components: panel.components.map((c) => c.toJSON()),
    };
  }

  if (isDownloaderSetupApplyAction(customId)) {
    const memberPerms = interaction.member?.permissions
      ? BigInt(interaction.member.permissions)
      : null;
    const { categoryId } = parseDownloaderSetupApplyCustomId({
      actorId: userId,
      memberPermissionBits: memberPerms,
      customId,
      policy: runtime.useCases.accessPolicy,
    });
    const [guildInfo, setupResult] = await Promise.all([
      fetchGuildSummary(runtime.rest, guildId),
      runtime.useCases.manageDownloader.setupChannels({
        guildId,
        parentId: categoryId,
      }),
    ]);
    await publishHttpDownloaderPanel({
      runtime,
      guildId,
      guildInfo,
      member: interaction.member,
      setup: setupResult,
    });
    return {
      embeds: [
        formatSuccessEmbed(
          'Media Downloader Ready',
          `Category <#${setupResult.categoryId}> siap dengan 3 channel khusus:\n• <#${setupResult.spotifyChannelId}> (\`/play\`)\n• <#${setupResult.tiktokChannelId}> (\`/tiktok\`)\n• <#${setupResult.instagramChannelId}> (\`/instagram\`)`,
        ).toJSON(),
      ],
    };
  }

  if (isTempVoiceSetupUpdateAction(customId)) {
    const guildInfo = await fetchGuildSummary(runtime.rest, guildId);
    const values = 'values' in interaction.data ? interaction.data.values : [];
    const memberPerms = interaction.member?.permissions
      ? BigInt(interaction.member.permissions)
      : null;
    const panel = applyTempVoiceSetupCategorySelection({
      guildName: guildInfo.name,
      actorId: userId,
      memberPermissionBits: memberPerms,
      customId,
      values,
      policy: runtime.useCases.accessPolicy,
    });
    return {
      embeds: panel.embeds.map((e) => e.toJSON()),
      components: panel.components.map((c) => c.toJSON()),
    };
  }

  if (isTempVoiceSetupApplyAction(customId)) {
    const memberPerms = interaction.member?.permissions
      ? BigInt(interaction.member.permissions)
      : null;
    const { categoryId } = parseTempVoiceSetupApplyCustomId({
      actorId: userId,
      memberPermissionBits: memberPerms,
      customId,
      policy: runtime.useCases.accessPolicy,
    });
    const [guildInfo, setupResult] = await Promise.all([
      fetchGuildSummary(runtime.rest, guildId),
      runtime.useCases.manageTempVoice.setupVoiceChannels({
        guildId,
        everyoneRoleId: guildId,
        parentId: categoryId,
        hubName: null,
        controlChannelId: null,
      }),
    ]);
    await publishHttpTempVoicePanel({
      runtime,
      guildId,
      guildInfo,
      member: interaction.member,
      setup: setupResult,
    });
    return {
      embeds: [
        formatSuccessEmbed(
          'Temp Voice Ready',
          `Hub <#${setupResult.hubChannelId}> (\`${setupResult.hubName}\`) & panel kontrol di <#${setupResult.controlChannelId}> siap digunakan.`,
        ).toJSON(),
      ],
    };
  }

  if (customId.startsWith(TEMP_VOICE_PREFIX)) {
    const result = await handleTempVoiceComponent({
      guildId,
      everyoneRoleId: guildId,
      actorId: userId,
      customId,
      useCases: runtime.useCases,
    });
    return { embeds: result.embeds.map((e) => e.toJSON()) };
  }

  if (customId.startsWith(STATS_BUILDER_PREFIX)) {
    const guildInfo = await fetchGuildSummary(runtime.rest, guildId);
    const values = 'values' in interaction.data ? interaction.data.values : [];
    const memberPerms = interaction.member?.permissions
      ? BigInt(interaction.member.permissions)
      : null;

    const outcome = await handleStatsBuilderComponent({
      guildId,
      guildName: guildInfo.name,
      actorId: userId,
      memberPermissionBits: memberPerms,
      customId,
      values,
      useCases: runtime.useCases,
    });

    return {
      embeds: outcome.embeds.map((e) => e.toJSON()),
      components: outcome.components?.map((c) => c.toJSON()) ?? [],
    };
  }

  let roleIds: string[] = [];
  if (
    interaction.data.component_type === ComponentType.Button &&
    customId.startsWith(SELF_ROLE_BUTTON_PREFIX)
  ) {
    roleIds = [customId.slice(SELF_ROLE_BUTTON_PREFIX.length)];
  } else if (
    interaction.data.component_type === ComponentType.StringSelect &&
    customId === SELF_ROLE_SELECT_ID
  ) {
    roleIds = interaction.data.values;
  }

  if (roleIds.length === 0) {
    throw new ValidationError('Komponen interaksi tidak dikenali.');
  }

  const results = await runtime.useCases.manageRoles.toggleSelfRole(
    guildId,
    userId,
    interaction.message.id,
    roleIds,
  );
  await runtime.useCases.manageRoleNicknames?.syncMember(guildId, userId).catch(() => {});
  const lines = results.map((item) =>
    item.action === 'added'
      ? `**Diambil:** <@&${item.roleId}>`
      : `**Dilepas:** <@&${item.roleId}>`,
  );
  return { embeds: [formatSuccessEmbed('Roles Updated', lines.join('\n')).toJSON()] };
}

async function reactCheckOnHttpMessage(
  rest: REST,
  channelId: string,
  messageId: string,
): Promise<boolean> {
  return rest
    .put(Routes.channelMessageOwnReaction(channelId, messageId, encodeURIComponent('✅')))
    .then(() => true)
    .catch(() => false);
}

async function handleMessageContextVerify(
  interaction: APIMessageApplicationCommandInteraction,
  runtime: HttpInteractionRuntime,
): Promise<HttpInteractionPayload> {
  const guildId = interaction.guild_id;
  const member = interaction.member;
  if (!guildId || !member) {
    throw new ValidationError('Command ini hanya dapat dijalankan di dalam server.');
  }
  assertCommandAllowed({
    userId: member.user.id,
    memberPermissionBits: member.permissions ? BigInt(member.permissions) : null,
    requiredPermissionBit: COMMAND_REQUIRED_PERMISSIONS.Verify ?? null,
    policy: runtime.useCases.accessPolicy,
  });

  const targetId = interaction.data.target_id;
  const targetMessage = interaction.data.resolved?.messages?.[targetId];
  if (!targetMessage) {
    throw new ValidationError('Pesan target tidak ditemukan.');
  }
  if (targetMessage.author.bot) {
    throw new ValidationError('Bot tidak memerlukan verifikasi member.');
  }

  const result = await runtime.useCases.verifyMember.verify(guildId, targetMessage.author.id);
  await runtime.useCases.manageRoleNicknames
    ?.syncMember(guildId, targetMessage.author.id)
    .catch(() => {});
  const reacted = await reactCheckOnHttpMessage(
    runtime.rest,
    targetMessage.channel_id,
    targetMessage.id,
  );

  return {
    embeds: [formatVerifySuccessEmbed(targetMessage.author.id, result, reacted).toJSON()],
  };
}

export async function executeHttpInteraction(
  interaction: APIInteraction,
  runtime: HttpInteractionRuntime,
): Promise<HttpInteractionPayload> {
  try {
    if (interaction.type === InteractionType.ApplicationCommand) {
      if (
        interaction.data.type === ApplicationCommandType.Message &&
        interaction.data.name === 'Verify'
      ) {
        return await handleMessageContextVerify(
          interaction as APIMessageApplicationCommandInteraction,
          runtime,
        );
      }
      if (!('options' in interaction.data) && interaction.data.type !== 1) {
        throw new ValidationError('Tipe command tidak didukung.');
      }
      return await handleChatCommand(
        interaction as APIChatInputApplicationCommandInteraction,
        runtime,
      );
    }

    if (interaction.type === InteractionType.MessageComponent) {
      return await handleComponentInteraction(interaction, runtime);
    }

    if (interaction.type === InteractionType.ModalSubmit) {
      const modal = interaction as APIModalSubmitInteraction;
      const guildId = modal.guild_id;
      const userId = modal.member?.user.id ?? modal.user?.id;
      if (!guildId || !userId) {
        throw new ValidationError('Form ini hanya dapat digunakan di dalam server.');
      }
      if (modal.data.custom_id === SEND_MESSAGE_MODAL_ID) {
        const embed = await handleSendMessageModalSubmit({
          guildId,
          actorId: userId,
          memberPermissionBits: modal.member?.permissions
            ? BigInt(modal.member.permissions)
            : null,
          customId: modal.data.custom_id,
          data: extractModalData(modal),
          policy: runtime.useCases.accessPolicy,
          useCases: runtime.useCases,
        });
        return { embeds: [embed.toJSON()] };
      }
      if (modal.data.custom_id === ROLE_PANEL_MODAL_ID) {
        const memberPerms = modal.member?.permissions
          ? BigInt(modal.member.permissions)
          : null;
        assertCommandAllowed({
          userId,
          memberPermissionBits: memberPerms,
          requiredPermissionBit: COMMAND_REQUIRED_PERMISSIONS['role-panel'] ?? null,
          policy: runtime.useCases.accessPolicy,
        });

        const [guildInfo, prepared] = await Promise.all([
          fetchGuildSummary(runtime.rest, guildId),
          prepareRolePanelFromModal(
            guildId,
            extractModalData(modal),
            runtime.useCases.manageRoles,
          ),
        ]);
        const visuals = modal.member
          ? await fetchHttpPublicVisuals(
              runtime.rest,
              guildId,
              modal.member,
              guildInfo,
              runtime.useCases.configureGuild,
            )
          : undefined;
        const sent = await sendChannelPayload(
          runtime.rest,
          prepared.channelId,
          {
            ...formatSelfRolePanelMessage({
              guildName: guildInfo.name,
              title: prepared.title,
              description: prepared.description,
              mode: prepared.mode,
              roles: prepared.roles,
              visuals,
            }),
          },
        );
        await runtime.useCases.manageRoles.saveSelfRolePanel({
          guildId,
          channelId: prepared.channelId,
          messageId: sent.id,
          title: prepared.title,
          description: prepared.description,
          mode: prepared.mode,
          roles: prepared.roles,
        });
        if (prepared.mode === 'single') {
          await addSelfRolePanelReactions(
            runtime.rest,
            prepared.channelId,
            sent.id,
            prepared.roles,
          );
        }
        return {
          embeds: [
            formatSuccessEmbed(
              'Self-Role Panel Posted',
              `Panel **${prepared.title}** (\`${prepared.roles.length}\` role) berhasil dikirim ke <#${prepared.channelId}>.`,
            ).toJSON(),
          ],
        };
      }
      if (modal.data.custom_id.startsWith(NOTIFIER_PREFIX)) {
        const embed = await handleNotifierModalSubmit({
          guildId,
          actorId: userId,
          memberPermissionBits: modal.member?.permissions
            ? BigInt(modal.member.permissions)
            : null,
          customId: modal.data.custom_id,
          data: extractModalData(modal),
          useCases: runtime.useCases,
        });
        return { embeds: [embed.toJSON()] };
      }
      if (modal.data.custom_id.startsWith(DOWNLOADER_PREFIX)) {
        const guildInfo = await fetchGuildSummary(runtime.rest, guildId);
        const visuals = modal.member
          ? await fetchHttpPublicVisuals(
              runtime.rest,
              guildId,
              modal.member,
              guildInfo,
              runtime.useCases.configureGuild,
            )
          : undefined;
        const result = await handleDownloaderModalSubmit({
          guildId,
          guildName: guildInfo.name,
          channelId: modal.channel_id ?? null,
          customId: modal.data.custom_id,
          data: extractModalData(modal),
          visuals,
          maxAttachmentBytes: resolveGuildAttachmentLimitBytes(guildInfo.premiumTier),
          useCases: runtime.useCases,
        });
        return {
          embeds: result.embeds.map((e) => e.toJSON()),
          components: result.components.map((c) => c.toJSON()),
          files: result.files,
          attachmentDownloadLabel: result.attachmentDownloadLabel,
        };
      }

      if (modal.data.custom_id.startsWith(AM_PREFIX)) {
        const result = await handleAmPremiumModalSubmit({
          customId: modal.data.custom_id,
          data: extractModalData(modal),
          useCases: runtime.useCases,
        });
        return { embeds: result.embeds.map((e) => e.toJSON()) };
      }

      if (modal.data.custom_id.startsWith(TEMP_VOICE_PREFIX)) {
        const result = await handleTempVoiceModalSubmit({
          guildId,
          everyoneRoleId: guildId,
          actorId: userId,
          customId: modal.data.custom_id,
          data: extractModalData(modal),
          useCases: runtime.useCases,
        });
        return { embeds: result.embeds.map((e) => e.toJSON()) };
      }

      if (!modal.data.custom_id.startsWith(MGMT_PREFIX)) {
        throw new ValidationError('Form interaksi tidak dikenali.');
      }
      const memberPerms = modal.member?.permissions ? BigInt(modal.member.permissions) : null;
      const result = await handleManageModalSubmit({
        guildId,
        channelId: modal.channel_id ?? null,
        everyoneRoleId: guildId,
        actorId: userId,
        memberPermissionBits: memberPerms,
        customId: modal.data.custom_id,
        data: extractModalData(modal),
        useCases: runtime.useCases,
      });
      if (result.tempVoiceSetup) {
        const guildInfo = await fetchGuildSummary(runtime.rest, guildId);
        await publishHttpTempVoicePanel({
          runtime,
          guildId,
          guildInfo,
          member: modal.member,
          setup: result.tempVoiceSetup,
        });
      }
      return { embeds: result.embeds.map((e) => e.toJSON()) };
    }

    throw new ValidationError('Tipe interaksi Discord tidak didukung.');
  } catch (error) {
    console.error('HTTP interaction error:', error);
    return {
      embeds: [formatErrorEmbed(error).toJSON()],
      flags: MessageFlags.Ephemeral,
    };
  }
}

function isDiscordPayloadTooLarge(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const err = error as { status?: unknown; code?: unknown };
  return err.status === 413 || err.code === 40005;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function readMessageAttachments(
  value: unknown,
): Array<{ id: string; filename: string; description?: string | null; url: string }> {
  if (!isRecord(value) || !Array.isArray(value.attachments)) return [];
  return value.attachments.flatMap((attachment) => {
    if (
      !isRecord(attachment) ||
      typeof attachment.id !== 'string' ||
      typeof attachment.filename !== 'string' ||
      typeof attachment.url !== 'string'
    ) {
      return [];
    }
    return [{
      id: attachment.id,
      filename: attachment.filename,
      description:
        typeof attachment.description === 'string' || attachment.description === null
          ? attachment.description
          : undefined,
      url: attachment.url,
    }];
  });
}

function addAttachmentDownloadButtonToRows(
  components: unknown[],
  url: string,
  label: string,
): unknown[] {
  const linkButton = createLinkButton(url, label).toJSON();
  const [first, ...remaining] = components;
  if (
    isRecord(first) &&
    first.type === ComponentType.ActionRow &&
    Array.isArray(first.components) &&
    first.components.length < 5
  ) {
    return [{ ...first, components: [linkButton, ...first.components] }, ...remaining];
  }
  return [{ type: ComponentType.ActionRow, components: [linkButton] }, ...components];
}

export async function patchInteractionOriginalMessage(
  rest: REST,
  applicationId: string,
  interactionToken: string,
  payload: HttpInteractionPayload,
): Promise<void> {
  const body = {
    content: payload.content,
    embeds: payload.embeds,
    components: payload.components ?? [],
    attachments: payload.attachments,
    flags: payload.flags,
  };
  const files = payload.files?.map((file) => ({
    name: file.name,
    data: Buffer.isBuffer(file.data) ? file.data : Buffer.from(file.data),
    contentType: file.contentType,
  }));

  const route = Routes.webhookMessage(applicationId, interactionToken, '@original');
  let response: unknown;
  try {
    response = await rest.patch(route, {
      body,
      files,
    });
  } catch (error) {
    if (files && files.length > 0 && isDiscordPayloadTooLarge(error)) {
      await rest.patch(Routes.webhookMessage(applicationId, interactionToken, '@original'), {
        body,
      });
      return;
    }
    throw error;
  }

  if (payload.attachmentDownloadLabel) {
    const attachments = readMessageAttachments(response);
    const firstAttachment = attachments[0];
    if (firstAttachment) {
      await rest.patch(route, {
        body: {
          ...body,
          components: addAttachmentDownloadButtonToRows(
            payload.components ?? [],
            firstAttachment.url,
            payload.attachmentDownloadLabel,
          ),
          attachments: attachments.map(({ id, filename, description }) => ({
            id,
            filename,
            description,
          })),
        },
      });
    }
  }
}
