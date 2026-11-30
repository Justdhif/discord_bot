import {
  type APIApplicationCommandInteractionDataOption,
  type APIChatInputApplicationCommandInteraction,
  type APIGuild,
  type APIInteraction,
  type APIMessageComponentInteraction,
  type APIRole,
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
import {
  COMMAND_REQUIRED_PERMISSIONS,
  PUBLIC_SLASH_COMMANDS,
} from '../commands/command-permissions.js';
import type { AppUseCases } from '../commands/command-types.js';
import {
  formatCleanupResultEmbed,
  formatCreatedChannelsEmbed,
  formatCreatedRolesEmbed,
  formatDeletedTargetEmbed,
  formatEditedChannelEmbed,
  formatEditedRoleEmbed,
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
import {
  type PublicEmbedVisuals,
  resolveMemberRoleVisuals,
  type RoleVisualSource,
} from '../theme/bot-theme.js';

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
          flags: MessageFlags.Ephemeral,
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
  return true;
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
): Promise<{ name: string; iconUrl: string | null }> {
  const guild = (await rest.get(Routes.guild(guildId)).catch(() => null)) as APIGuild | null;
  if (!guild) return { name: 'Server', iconUrl: null };
  const iconUrl = guild.icon
    ? `https://cdn.discordapp.com/icons/${guild.id}/${guild.icon}.${guild.icon.startsWith('a_') ? 'gif' : 'png'}?size=256`
    : null;
  return { name: guild.name, iconUrl };
}

async function fetchHttpPublicVisuals(
  rest: REST,
  guildId: string,
  member: NonNullable<APIChatInputApplicationCommandInteraction['member']>,
  guildInfo: { name: string; iconUrl: string | null },
  gifUrl?: string | null,
): Promise<PublicEmbedVisuals> {
  const rawRoles = await rest.get(Routes.guildRoles(guildId)).catch(() => null);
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
    gifUrl,
  };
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

    const [guildInfo, { roleName }] = await Promise.all([
      fetchGuildSummary(rest, guildId),
      useCases.configureGuild.setVerifyConfig(guildId, channelId, roleId),
    ]);
    const visuals = await fetchHttpPublicVisuals(rest, guildId, member, guildInfo, useCases.embedGifUrl);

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

  if (commandName === 'setup-status') {
    const [guildInfo, config] = await Promise.all([
      fetchGuildSummary(rest, guildId),
      useCases.configureGuild.getConfig(guildId),
    ]);
    return { embeds: [formatSetupStatusEmbed(guildInfo.name, config).toJSON()] };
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

  if (commandName === 'edit-category' || commandName === 'edit-channel') {
    const isCategory = commandName === 'edit-category';
    const { channel, reasoning } = await useCases.manageChannels.edit({
      guildId,
      channelId: options.getRequiredSnowflake(isCategory ? 'category' : 'channel'),
      everyoneRoleId: guildId,
      isCategory,
      descriptionPrompt: options.getString('deskripsi'),
      name: options.getString('name'),
      emoji: isCategory ? null : options.getString('emoji'),
      parentId: isCategory ? null : options.getSnowflake('category'),
      removeCategory: isCategory ? false : (options.getBoolean('remove_category') ?? false),
      syncCategory: isCategory ? false : (options.getBoolean('sync_category') ?? false),
      topic: isCategory ? null : options.getString('topic'),
      preset: options.getString('preset') as ChannelPreset | null,
      targetRoleId: options.getSnowflake('target_role'),
      allowRaw: options.getString('allow'),
      denyRaw: options.getString('deny'),
    });
    return { embeds: [formatEditedChannelEmbed(channel, reasoning).toJSON()] };
  }

  if (commandName === 'delete-category' || commandName === 'delete-channel') {
    const isCategory = commandName === 'delete-category';
    const deleted = await useCases.manageChannels.deleteChannel({
      guildId,
      channelId: options.getRequiredSnowflake(isCategory ? 'category' : 'channel'),
      isCategory,
      currentChannelId: interaction.channel_id ?? null,
    });
    return {
      embeds: [
        formatDeletedTargetEmbed({
          title: isCategory ? 'Category Deleted' : 'Channel Deleted',
          badgeLabel: isCategory ? 'category' : deleted.kind,
          name: deleted.name,
          targetId: deleted.channelId,
          note: isCategory
            ? 'Category berhasil dihapus permanen.'
            : 'Channel berhasil dihapus permanen.',
        }).toJSON(),
      ],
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

  if (commandName === 'create-role') {
    const { roles, reasonings } = await useCases.manageRoles.createRoles({
      guildId,
      descriptionPrompt: options.getString('deskripsi'),
      name: options.getString('name'),
      emoji: options.getString('emoji'),
      permissionsRaw: options.getString('permissions'),
      colorRaw: options.getString('color'),
      hoist: options.getBoolean('hoist'),
      mentionable: options.getBoolean('mentionable'),
    });
    return { embeds: [formatCreatedRolesEmbed(roles, reasonings).toJSON()] };
  }

  if (commandName === 'edit-role') {
    const { role, reasoning } = await useCases.manageRoles.editRole({
      guildId,
      roleId: options.getRequiredSnowflake('role'),
      descriptionPrompt: options.getString('deskripsi'),
      name: options.getString('name'),
      emoji: options.getString('emoji'),
      permissionsRaw: options.getString('permissions'),
      colorRaw: options.getString('color'),
      hoist: options.getBoolean('hoist'),
      mentionable: options.getBoolean('mentionable'),
    });
    return { embeds: [formatEditedRoleEmbed(role, reasoning).toJSON()] };
  }

  if (commandName === 'delete-role') {
    const deleted = await useCases.manageRoles.deleteRole(
      guildId,
      options.getRequiredSnowflake('role'),
    );
    return {
      embeds: [
        formatDeletedTargetEmbed({
          title: 'Role Deleted',
          badgeLabel: 'role manager',
          name: deleted.name,
          targetId: deleted.roleId,
          note: 'Role berhasil dihapus permanen dari server.',
        }).toJSON(),
      ],
    };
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

    const [guildInfo, prepared] = await Promise.all([
      fetchGuildSummary(rest, guildId),
      useCases.manageRoles.prepareSelfRolePanel({ guildId, title, description, rolesRaw, mode }),
    ]);
    const visuals = await fetchHttpPublicVisuals(rest, guildId, member, guildInfo, useCases.embedGifUrl);

    const sent = await sendChannelPayload(
      rest,
      channelId,
      formatSelfRolePanelMessage({
        guildName: guildInfo.name,
        title: prepared.title,
        description: prepared.description,
        mode: prepared.mode,
        roles: prepared.roles,
        visuals,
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
    const [guildInfo, counts] = await Promise.all([
      fetchGuildSummary(rest, guildId),
      useCases.configureGuild.getServerStatsSnapshot(guildId, targetRoleId),
    ]);
    const visuals = await fetchHttpPublicVisuals(rest, guildId, member, guildInfo, useCases.embedGifUrl);
    return {
      embeds: [formatServerStatsEmbed(counts, undefined, visuals).toJSON()],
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
    const visuals = await fetchHttpPublicVisuals(rest, guildId, member, guildInfo, useCases.embedGifUrl);
    const targetTag = target ? formatUserTag(target) : targetId;
    return {
      embeds: [formatKickEmbed(targetTag, targetId, actor.id, reason, visuals).toJSON()],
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
    console.error('HTTP interaction error:', error);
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
