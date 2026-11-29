import {
  type APIApplicationCommandInteractionDataOption,
  type APIApplicationCommandInteractionDataSubcommandOption,
  type APIChatInputApplicationCommandInteraction,
  type APIGuild,
  type APIInteraction,
  type APIMessageComponentInteraction,
  type APIUser,
  ApplicationCommandOptionType,
  ComponentType,
  type EmbedBuilder,
  InteractionType,
  MessageFlags,
  PermissionFlagsBits,
  REST,
  Routes,
} from 'discord.js';
import type { ChannelPreset } from '../../application/validation/permission-parser.js';
import type {
  BotActivityKind,
  BotPresenceStatus,
} from '../../domain/entities/bot-profile.js';
import type { SelfRolePanelMode } from '../../domain/entities/self-role-panel.js';
import {
  PermissionError,
  ValidationError,
} from '../../domain/errors/domain-error.js';
import type { ChannelKind } from '../../domain/services/discord-gateway.js';
import type { AppUseCases } from '../commands/command-types.js';
import {
  formatBotAvatarEmbed,
  formatBotBannerEmbed,
  formatBotNameEmbed,
  formatBotPresenceEmbed,
  formatCreatedChannelsEmbed,
  formatCreatedRolesEmbed,
  formatKickEmbed,
  formatSelfRolePanelMessage,
  formatServerStatsEmbed,
  formatSetupStatusEmbed,
  SELF_ROLE_BUTTON_PREFIX,
  SELF_ROLE_SELECT_ID,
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
  formatInvitesEmbed,
  formatLeaderboardEmbed,
  formatRankEmbed,
} from '../formatters/progression.formatter.js';
import {
  downloadImageAttachment,
  downloadImageInput,
  type RemoteImageAttachment,
} from '../helpers/image-upload.js';

const PUBLIC_COMMANDS = new Set(['level', 'leaderboard', 'invites', 'server-stats']);

const COMMAND_REQUIRED_PERMISSIONS: Partial<Record<string, bigint>> = {
  setup: PermissionFlagsBits.ManageGuild,
  'edit-bot': PermissionFlagsBits.Administrator,
  'create-category': PermissionFlagsBits.ManageChannels,
  'create-channel': PermissionFlagsBits.ManageChannels,
  'create-role': PermissionFlagsBits.ManageRoles,
  'give-role': PermissionFlagsBits.ManageRoles,
  'take-role': PermissionFlagsBits.ManageRoles,
  'role-panel': PermissionFlagsBits.ManageRoles,
  kick: PermissionFlagsBits.KickMembers,
};

export interface HttpInteractionPayload {
  embeds: Array<ReturnType<EmbedBuilder['toJSON']>>;
  components?: unknown[];
  flags?: number;
}

export function isEphemeralHttpInteraction(interaction: APIInteraction): boolean {
  if (interaction.type === InteractionType.MessageComponent) {
    return true;
  }
  if (interaction.type === InteractionType.ApplicationCommand) {
    return !PUBLIC_COMMANDS.has(interaction.data.name);
  }
  return true;
}

class OptionReader {
  private readonly byName = new Map<string, APIApplicationCommandInteractionDataOption>();

  constructor(
    options: APIApplicationCommandInteractionDataOption[] | undefined,
    private readonly resolvedAttachments: Record<
      string,
      { url: string; content_type?: string; size: number }
    > = {},
    private readonly resolvedUsers: Record<string, APIUser> = {},
  ) {
    for (const opt of options ?? []) {
      this.byName.set(opt.name, opt);
    }
  }

  getSubcommand(): { name: string; options: OptionReader } {
    for (const opt of this.byName.values()) {
      if (opt.type === ApplicationCommandOptionType.Subcommand) {
        const sub = opt as APIApplicationCommandInteractionDataSubcommandOption;
        return {
          name: sub.name,
          options: new OptionReader(sub.options, this.resolvedAttachments, this.resolvedUsers),
        };
      }
    }
    throw new ValidationError('Subcommand tidak ditemukan.');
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

  getAttachment(name: string): RemoteImageAttachment | null {
    const attachmentId = this.getSnowflake(name);
    if (!attachmentId) return null;
    const raw = this.resolvedAttachments[attachmentId];
    if (!raw) return null;
    return {
      url: raw.url,
      contentType: raw.content_type ?? null,
      size: raw.size,
    };
  }

  getResolvedUser(name: string): APIUser | null {
    const userId = this.getSnowflake(name);
    if (!userId) return null;
    return this.resolvedUsers[userId] ?? null;
  }
}

function buildUserAvatarUrl(user: APIUser): string {
  if (user.avatar) {
    const ext = user.avatar.startsWith('a_') ? 'gif' : 'png';
    return `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.${ext}?size=256`;
  }
  const index = Number((BigInt(user.id) >> 22n) % 6n);
  return `https://cdn.discordapp.com/embed/avatars/${index}.png`;
}

function formatUserTag(user: APIUser): string {
  return user.discriminator === '0' ? user.username : `${user.username}#${user.discriminator}`;
}

function assertMemberPermission(
  interaction: APIChatInputApplicationCommandInteraction,
  commandName: string,
): void {
  const required = COMMAND_REQUIRED_PERMISSIONS[commandName];
  if (!required) return;

  const rawPerms = interaction.member?.permissions;
  if (!rawPerms) {
    throw new PermissionError('Command ini hanya dapat digunakan di dalam server.');
  }
  const perms = BigInt(rawPerms);
  const isAdmin = (perms & PermissionFlagsBits.Administrator) !== 0n;
  if (!isAdmin && (perms & required) !== required) {
    throw new PermissionError('Anda tidak memiliki izin yang dibutuhkan untuk menjalankan command ini.');
  }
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
  assertMemberPermission(interaction, commandName);

  const actor = member.user;
  const options = new OptionReader(
    interaction.data.options,
    interaction.data.resolved?.attachments,
    interaction.data.resolved?.users,
  );
  const { useCases, rest } = runtime;

  if (commandName === 'setup') {
    const sub = options.getSubcommand();
    if (sub.name === 'welcome' || sub.name === 'left') {
      const channelId = sub.options.getSnowflake('channel');
      const bannerAttachment = sub.options.getAttachment('banner');
      const bannerUrl = sub.options.getString('banner_url');
      const clearBanner = sub.options.getBoolean('reset_banner') ?? false;
      const bannerData = await downloadImageAttachment(bannerAttachment, {
        label: 'banner',
        allowGif: false,
      });

      const input = { guildId, channelId, bannerUrl, bannerData, clearBanner };
      const updated =
        sub.name === 'welcome'
          ? await useCases.configureGuild.setWelcomeConfig(input)
          : await useCases.configureGuild.setLeftConfig(input);

      const hasBanner =
        sub.name === 'welcome'
          ? Boolean(updated.welcomeBannerUrl || updated.welcomeBannerData)
          : Boolean(updated.leftBannerUrl || updated.leftBannerData);
      const label = sub.name === 'welcome' ? 'Welcome' : 'Left';
      const summary = channelId
        ? `Channel ${label.toLowerCase()} diatur ke <#${channelId}> (Banner: **${hasBanner ? 'Custom' : 'Default'}**).`
        : `Notifikasi ${label.toLowerCase()} telah dimatikan.`;

      return { embeds: [formatSuccessEmbed(`${label} Updated`, summary).toJSON()] };
    }

    if (sub.name === 'levelup') {
      const channelId = sub.options.getSnowflake('channel');
      await useCases.configureGuild.setLevelUpChannel(guildId, channelId);
      const summary = channelId
        ? `Notifikasi level up akan dikirim ke <#${channelId}>.`
        : 'Notifikasi level up diatur ke channel tempat member mengirim pesan.';
      return { embeds: [formatSuccessEmbed('Level-Up Channel Updated', summary).toJSON()] };
    }

    if (sub.name === 'verify') {
      const channelId = sub.options.getRequiredSnowflake('channel');
      const roleId = sub.options.getRequiredSnowflake('role');
      const title = sub.options.getString('title');
      const description = sub.options.getString('description');

      const [guildName, { roleName }] = await Promise.all([
        fetchGuildName(rest, guildId),
        useCases.configureGuild.setVerifyConfig(guildId, channelId, roleId),
      ]);

      await sendChannelPayload(rest, channelId, formatVerifyPanelMessage(guildName, roleId, title, description));
      return {
        embeds: [
          formatSuccessEmbed(
            'Verification Ready',
            `Panel verifikasi dikirim ke <#${channelId}> untuk role **${roleName}**.`,
          ).toJSON(),
        ],
      };
    }

    if (sub.name === 'stats') {
      const { channels, counts } = await useCases.configureGuild.setupServerStats(guildId);
      return {
        embeds: [
          formatSuccessEmbed(
            'Server Stats Created',
            `Counter aktif: <#${channels.totalChannelId}>, <#${channels.humansChannelId}>, <#${channels.botsChannelId}> (\`${counts.totalMembers}\` members).`,
            'Counter otomatis diperbarui saat member bergabung atau keluar.',
          ).toJSON(),
        ],
      };
    }

    const [guildName, config] = await Promise.all([
      fetchGuildName(rest, guildId),
      useCases.configureGuild.getConfig(guildId),
    ]);
    return { embeds: [formatSetupStatusEmbed(guildName, config).toJSON()] };
  }

  if (commandName === 'edit-bot') {
    const sub = options.getSubcommand();
    if (sub.name === 'name') {
      const scope = (sub.options.getString('scope') ?? 'global') as 'global' | 'nickname';
      const name = sub.options.getString('name');
      const reset = sub.options.getBoolean('reset') ?? false;
      const [result, guildName] = await Promise.all([
        useCases.manageBotProfile.updateName({ guildId, scope, name, reset }),
        fetchGuildName(rest, guildId),
      ]);
      return { embeds: [formatBotNameEmbed(result.scope, result.name, guildName).toJSON()] };
    }

    if (sub.name === 'avatar') {
      const reset = sub.options.getBoolean('reset') ?? false;
      const imageData = reset
        ? null
        : await downloadImageInput(sub.options.getAttachment('image'), sub.options.getString('url'), {
            label: 'avatar',
            allowGif: true,
          });
      const result = await useCases.manageBotProfile.updateAvatar({ imageData, reset });
      return { embeds: [formatBotAvatarEmbed(result.avatarUrl, result.reset).toJSON()] };
    }

    if (sub.name === 'status') {
      const result = await useCases.manageBotProfile.updatePresence({
        status: sub.options.getString('status') as BotPresenceStatus | null,
        activityType: sub.options.getString('activity_type') as BotActivityKind | null,
        activityText: sub.options.getString('activity_text'),
        clearActivity: sub.options.getBoolean('clear_activity') ?? false,
      });
      return { embeds: [formatBotPresenceEmbed(result).toJSON()] };
    }

    const reset = sub.options.getBoolean('reset') ?? false;
    const imageData = reset
      ? null
      : await downloadImageInput(sub.options.getAttachment('image'), sub.options.getString('url'), {
          label: 'banner',
          allowGif: true,
        });
    const result = await useCases.manageBotProfile.updateBanner({ imageData, reset });
    return { embeds: [formatBotBannerEmbed(result.bannerUrl, result.reset).toJSON()] };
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

  if (commandName === 'level') {
    const target = options.getResolvedUser('member') ?? actor;
    const summary = await useCases.levelMember.getMemberRank(guildId, target.id);
    return {
      embeds: [formatRankEmbed(target.username, buildUserAvatarUrl(target), summary).toJSON()],
    };
  }

  if (commandName === 'leaderboard') {
    const [guildName, entries] = await Promise.all([
      fetchGuildName(rest, guildId),
      useCases.levelMember.getLeaderboard(guildId, 10),
    ]);
    return { embeds: [formatLeaderboardEmbed(guildName, entries).toJSON()] };
  }

  if (commandName === 'invites') {
    const target = options.getResolvedUser('member') ?? actor;
    const [stats, top] = await Promise.all([
      useCases.manageInvites.getMemberStats(guildId, target.id),
      useCases.manageInvites.getTopInviters(guildId, 5),
    ]);
    return {
      embeds: [
        formatInvitesEmbed(
          target.id,
          target.username,
          buildUserAvatarUrl(target),
          stats,
          top,
        ).toJSON(),
      ],
    };
  }

  if (commandName === 'server-stats') {
    const counts = await useCases.configureGuild.getServerStatsSnapshot(guildId);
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
