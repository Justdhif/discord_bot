import {
  type APIApplicationCommandInteractionDataOption,
  type APIChatInputApplicationCommandInteraction,
  type APIGuild,
  type APIInteraction,
  type APIMessageComponentInteraction,
  type APIUser,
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
import type { ChannelPreset } from '../../application/validation/permission-parser.js';
import { DEFAULT_STATS_METRICS } from '../../application/validation/server-stats-metrics.js';
import type { SelfRolePanelMode } from '../../domain/entities/self-role-panel.js';
import {
  PermissionError,
  ValidationError,
} from '../../domain/errors/domain-error.js';
import type {
  ChannelKind,
  CleanupScope,
  ServerStatMetric,
} from '../../domain/services/discord-gateway.js';
import { COMMAND_REQUIRED_PERMISSIONS } from '../commands/command-permissions.js';
import type { AppUseCases } from '../commands/command-types.js';
import {
  formatCleanupResultEmbed,
  formatCreatedChannelsEmbed,
  formatCreatedRolesEmbed,
  formatKickEmbed,
  formatSelfRolePanelMessage,
  formatServerStatsEmbed,
  formatSetupStatusEmbed,
  formatStatsBuilderMessage,
  SELF_ROLE_BUTTON_PREFIX,
  SELF_ROLE_SELECT_ID,
  STATS_BUILDER_PREFIX,
} from '../formatters/admin.formatter.js';
import {
  formatErrorEmbed,
  formatSuccessEmbed,
} from '../formatters/common.formatter.js';
import {
  formatVerifyPanelMessage,
  VERIFY_BUTTON_ID,
} from '../formatters/member.formatter.js';
import {
  applyStatsBuilderUiSelection,
  handleStatsBuilderComponent,
  isStatsUpdateAction,
} from '../helpers/stats-builder-handler.js';

export interface HttpInteractionPayload {
  embeds: Array<ReturnType<EmbedBuilder['toJSON']>>;
  components?: unknown[];
  flags?: number;
}

function readGuildLabelFromMessage(interaction: APIInteraction): string {
  if ('guild' in interaction && interaction.guild && 'name' in interaction.guild) {
    const guildName = (interaction.guild as { name?: unknown }).name;
    if (typeof guildName === 'string' && guildName.trim()) return guildName.trim();
  }
  if (
    interaction.type === InteractionType.MessageComponent &&
    interaction.message.embeds?.[0]?.description
  ) {
    const match = interaction.message.embeds[0].description.match(/^\[ ([^\]]+) \]/);
    if (match?.[1]) return match[1];
  }
  return 'Server Stats';
}

export function tryExecuteFastHttpInteraction(
  interaction: APIInteraction,
  policy: CommandAccessPolicy,
): {
  type: InteractionResponseType;
  data: {
    embeds: Array<ReturnType<EmbedBuilder['toJSON']>>;
    components?: unknown[];
    flags?: number;
  };
} | null {
  try {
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
  return (
    interaction.type === InteractionType.MessageComponent &&
    !(interaction.data?.custom_id ?? '').startsWith(STATS_BUILDER_PREFIX)
  );
}

export function resolveInitialHttpAck(interaction: APIInteraction): {
  type: InteractionResponseType;
  data?: { flags: number };
} {
  if (
    interaction.type === InteractionType.MessageComponent &&
    isStatsUpdateAction(interaction.data?.custom_id ?? '')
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

  constructor(
    options: APIApplicationCommandInteractionDataOption[] | undefined,
    private readonly resolvedUsers: Record<string, APIUser> = {},
  ) {
    for (const opt of options ?? []) {
      this.byName.set(opt.name, opt);
    }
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

export interface HttpInteractionRuntime {
  rest: REST;
  useCases: AppUseCases;
}

async function fetchGuildName(rest: REST, guildId: string): Promise<string> {
  const guild = (await rest.get(Routes.guild(guildId)).catch(() => null)) as APIGuild | null;
  return guild?.name ?? 'Server';
}

async function sendChannelPayload(
  rest: REST,
  channelId: string,
  payload: {
    embeds: EmbedBuilder[];
    components?: Array<{ toJSON(): unknown }>;
  },
): Promise<{ id: string }> {
  const sent = (await rest.post(Routes.channelMessages(channelId), {
    body: {
      embeds: payload.embeds.map((e) => e.toJSON()),
      components: payload.components?.map((c) => c.toJSON()),
    },
  })) as { id: string };
  return sent;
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
  );
  const { useCases, rest } = runtime;

  if (commandName === 'setup-verify') {
    const channelId = options.getRequiredSnowflake('channel');
    const roleId = options.getRequiredSnowflake('role');
    const title = options.getString('title');
    const description = options.getString('description');

    const [guildName, { roleName }] = await Promise.all([
      fetchGuildName(rest, guildId),
      useCases.configureGuild.setVerifyConfig(guildId, channelId, roleId),
    ]);

    await sendChannelPayload(
      rest,
      channelId,
      formatVerifyPanelMessage(guildName, roleId, title, description),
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
    const guildName = await fetchGuildName(rest, guildId);
    const panel = formatStatsBuilderMessage(guildName, member.user.id, initialMetrics, initialRoleId);
    return {
      embeds: panel.embeds.map((e) => e.toJSON()),
      components: panel.components.map((c) => c.toJSON()),
    };
  }

  if (commandName === 'setup-status') {
    const [guildName, config] = await Promise.all([
      fetchGuildName(rest, guildId),
      useCases.configureGuild.getConfig(guildId),
    ]);
    return { embeds: [formatSetupStatusEmbed(guildName, config).toJSON()] };
  }

  if (commandName === 'create-category' || commandName === 'create-channel') {
    const isCategory = commandName === 'create-category';
    const { channels, reasonings } = await useCases.manageChannels.create({
      guildId,
      everyoneRoleId: guildId,
      descriptionPrompt: options.getString('deskripsi'),
      name: options.getString('name'),
      kind: isCategory ? 'category' : (options.getString('type') as ChannelKind | null),
      isCategory,
      parentId: isCategory ? null : options.getSnowflake('category'),
      topic: isCategory ? null : options.getString('topic'),
      preset: options.getString('preset') as ChannelPreset | null,
      targetRoleId: options.getSnowflake('target_role'),
      allowRaw: options.getString('allow'),
      denyRaw: options.getString('deny'),
    });
    return { embeds: [formatCreatedChannelsEmbed(channels, reasonings).toJSON()] };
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

  if (commandName === 'create-role') {
    const { roles, reasonings } = await useCases.manageRoles.createRoles({
      guildId,
      descriptionPrompt: options.getString('deskripsi'),
      name: options.getString('name'),
      permissionsRaw: options.getString('permissions'),
      colorRaw: options.getString('color'),
      hoist: options.getBoolean('hoist'),
      mentionable: options.getBoolean('mentionable'),
    });
    return { embeds: [formatCreatedRolesEmbed(roles, reasonings).toJSON()] };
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
    const summary = changed
      ? `Role **${roleName}** dicabut dari <@${targetUserId}>.`
      : `<@${targetUserId}> memang tidak memiliki role **${roleName}**.`;
    return { embeds: [formatSuccessEmbed('Role Removed', summary).toJSON()] };
  }

  if (commandName === 'role-panel') {
    const channelId = options.getRequiredSnowflake('channel');
    const title = options.getRequiredString('title');
    const rolesRaw = options.getRequiredString('roles');
    const mode = (options.getString('mode') ?? 'button') as SelfRolePanelMode;
    const description = options.getString('description');

    const [guildName, prepared] = await Promise.all([
      fetchGuildName(rest, guildId),
      useCases.manageRoles.prepareSelfRolePanel({ guildId, title, description, rolesRaw, mode }),
    ]);

    const sent = await sendChannelPayload(
      rest,
      channelId,
      formatSelfRolePanelMessage({
        guildName,
        title: prepared.title,
        description: prepared.description,
        mode: prepared.mode,
        roles: prepared.roles,
      }),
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
    const counts = await useCases.configureGuild.getServerStatsSnapshot(guildId, targetRoleId);
    return { embeds: [formatServerStatsEmbed(counts).toJSON()] };
  }

  if (commandName === 'kick') {
    const target = options.getResolvedUser('member');
    const targetId = target?.id ?? options.getRequiredSnowflake('member');
    const { reason } = await useCases.moderateMember.kick({
      guildId,
      actorId: actor.id,
      targetId,
      reason: options.getString('reason'),
    });
    const targetTag = target ? formatUserTag(target) : targetId;
    return { embeds: [formatKickEmbed(targetTag, targetId, actor.id, reason).toJSON()] };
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
  if (customId.startsWith(STATS_BUILDER_PREFIX)) {
    const guildName = await fetchGuildName(runtime.rest, guildId);
    const values = 'values' in interaction.data ? interaction.data.values : [];
    const memberPerms = interaction.member?.permissions
      ? BigInt(interaction.member.permissions)
      : null;

    const outcome = await handleStatsBuilderComponent({
      guildId,
      guildName,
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

  if (customId === VERIFY_BUTTON_ID) {
    const result = await runtime.useCases.verifyMember.verify(guildId, userId);
    const message =
      result.status === 'verified'
        ? `Akun Anda telah terverifikasi dan role <@&${result.roleId}> berhasil dipasang.`
        : `Akun Anda sudah terverifikasi sebelumnya (<@&${result.roleId}>).`;
    return { embeds: [formatSuccessEmbed('Verification Complete', message).toJSON()] };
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
  const lines = results.map((item) =>
    item.action === 'added'
      ? `**Diambil:** <@&${item.roleId}>`
      : `**Dilepas:** <@&${item.roleId}>`,
  );
  return { embeds: [formatSuccessEmbed('Roles Updated', lines.join('\n')).toJSON()] };
}

export async function executeHttpInteraction(
  interaction: APIInteraction,
  runtime: HttpInteractionRuntime,
): Promise<HttpInteractionPayload> {
  try {
    if (interaction.type === InteractionType.ApplicationCommand) {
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

    throw new ValidationError('Tipe interaksi Discord tidak didukung.');
  } catch (error) {
    return {
      embeds: [formatErrorEmbed(error).toJSON()],
      flags: MessageFlags.Ephemeral,
    };
  }
}

export async function patchInteractionOriginalMessage(
  rest: REST,
  applicationId: string,
  interactionToken: string,
  payload: HttpInteractionPayload,
): Promise<void> {
  await rest.patch(Routes.webhookMessage(applicationId, interactionToken, '@original'), {
    body: {
      embeds: payload.embeds,
      components: payload.components ?? [],
      flags: payload.flags,
    },
  });
}
