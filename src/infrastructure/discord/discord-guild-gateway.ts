import {
  ActionRowBuilder,
  ActivityType,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  type Client,
  DiscordAPIError,
  type Guild,
  type GuildMember,
  type OverwriteResolvable,
  OverwriteType,
  PermissionFlagsBits,
  type PermissionResolvable,
  type Role,
} from 'discord.js';
import { formatFixedCategoryName } from '../../application/validation/channel-naming.js';
import { buildStatChannelDisplayName } from '../../application/validation/server-stats-metrics.js';
import type {
  BotActivityKind,
  BotPresenceConfig,
} from '../../domain/entities/bot-profile.js';
import {
  DomainError,
  NotFoundError,
  PermissionError,
  ValidationError,
} from '../../domain/errors/domain-error.js';
import type {
  ChannelKind,
  CleanupChannelsInput,
  CleanupChannelsResult,
  CreateChannelInput,
  CreatedChannelResult,
  CreatedCustomStatChannel,
  CreatedCustomStatsResult,
  CreatedRoleResult,
  CreatedStatsChannels,
  CreateRoleInput,
  CustomStatsChannelsInput,
  DiscordGateway,
  EditChannelInput,
  EditRoleInput,
  GuildCountsSnapshot,
} from '../../domain/services/discord-gateway.js';
import type { GuildStructureContext } from '../../domain/services/structure-planner.js';

const STATS_RENAME_COOLDOWN_MS = 330_000;
const BOT_CONTROL_ROLE_NAME = 'botdc';
const BOT_CONTROL_ROLE_COLOR = 0x38bdf8;

const ACTIVITY_TYPE_MAP: Record<BotActivityKind, ActivityType> = {
  playing: ActivityType.Playing,
  listening: ActivityType.Listening,
  watching: ActivityType.Watching,
  competing: ActivityType.Competing,
  custom: ActivityType.Custom,
};

const CHANNEL_TYPE_MAP: Record<
  ChannelKind,
  | ChannelType.GuildCategory
  | ChannelType.GuildText
  | ChannelType.GuildVoice
  | ChannelType.GuildAnnouncement
  | ChannelType.GuildForum
> = {
  category: ChannelType.GuildCategory,
  text: ChannelType.GuildText,
  voice: ChannelType.GuildVoice,
  announcement: ChannelType.GuildAnnouncement,
  forum: ChannelType.GuildForum,
};

export class DiscordGuildGateway implements DiscordGateway {
  private readonly lastRenameAt = new Map<string, number>();
  private readonly pendingRenames = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(private readonly client: Client) {}

  async createChannel(input: CreateChannelInput): Promise<CreatedChannelResult> {
    const guild = await this.fetchGuild(input.guildId);
    const botMember = await this.fetchBotMember(guild);

    if (!botMember.permissions.has(PermissionFlagsBits.ManageChannels)) {
      throw new PermissionError('Bot membutuhkan permission `Manage Channels` untuk membuat channel/category.');
    }

    if (input.parentId) {
      const parent = guild.channels.cache.get(input.parentId) ??
        (await guild.channels.fetch(input.parentId).catch(() => null));
      if (!parent || parent.type !== ChannelType.GuildCategory) {
        throw new ValidationError('Category tujuan tidak ditemukan atau bukan category.');
      }
    }

    const permissionOverwrites: OverwriteResolvable[] = input.overwrites.map((spec) => ({
      id: spec.targetId,
      allow: this.resolvePermissionFlags(spec.allow),
      deny: this.resolvePermissionFlags(spec.deny),
    }));

    const createWithKind = (kindType: ChannelType.GuildCategory | ChannelType.GuildText | ChannelType.GuildVoice | ChannelType.GuildAnnouncement | ChannelType.GuildForum) =>
      guild.channels.create({
        name: input.name,
        type: kindType,
        parent: input.parentId ?? undefined,
        topic: input.topic ?? undefined,
        userLimit: input.userLimit,
        permissionOverwrites: permissionOverwrites.length > 0 ? permissionOverwrites : undefined,
      });

    let actualKind: ChannelKind = input.kind;
    let created;
    try {
      created = await createWithKind(CHANNEL_TYPE_MAP[input.kind]);
    } catch (error) {
      if (
        (input.kind === 'announcement' || input.kind === 'forum') &&
        error instanceof DiscordAPIError &&
        (error.status === 400 || error.code === 50035 || error.code === 50024)
      ) {
        actualKind = 'text';
        try {
          created = await createWithKind(ChannelType.GuildText);
        } catch (fallbackError) {
          throw this.mapChannelError(fallbackError);
        }
      } else {
        throw this.mapChannelError(error);
      }
    }

    return {
      channelId: created.id,
      name: created.name,
      kind: actualKind,
      parentId: created.parentId ?? null,
    };
  }

  private mapChannelError(error: unknown): Error {
    if (error instanceof DomainError) return error;
    if (error instanceof DiscordAPIError) {
      if (error.code === 50013 || error.code === 50001) {
        return new PermissionError('Bot tidak memiliki izin yang cukup untuk membuat channel di server ini.');
      }
      if (error.status === 429) {
        return new ValidationError('Discord membatasi pembuatan channel sementara. Coba lagi sebentar.');
      }
      if (error.status === 400 || error.code === 50035 || error.code === 30013) {
        return new ValidationError(`Discord menolak pembuatan channel: ${error.message}`);
      }
    }
    return error instanceof Error
      ? error
      : new DomainError('VALIDATION_ERROR', 'Gagal membuat channel di Discord.');
  }

  async getChannelSummary(guildId: string, channelId: string): Promise<CreatedChannelResult> {
    const guild = await this.fetchGuild(guildId);
    const channel =
      guild.channels.cache.get(channelId) ??
      (await guild.channels.fetch(channelId).catch(() => null));
    if (!channel) {
      throw new NotFoundError('Channel atau category tidak ditemukan di server ini.');
    }

    const overwrites =
      'permissionOverwrites' in channel
        ? channel.permissionOverwrites.cache.map((ow) => ({
            targetId: ow.id,
            targetType: (ow.type === OverwriteType.Role ? 'role' : 'member') as 'role' | 'member',
            allow: ow.allow.toArray(),
            deny: ow.deny.toArray(),
          }))
        : [];

    return {
      channelId: channel.id,
      name: channel.name,
      kind: this.channelTypeToKind(channel.type),
      parentId: channel.parentId ?? null,
      topic: 'topic' in channel ? (channel.topic ?? null) : null,
      userLimit: 'userLimit' in channel ? channel.userLimit : undefined,
      overwrites,
    };
  }

  async sendEveryoneNotification(channelId: string, content: string): Promise<void> {
    const channel = await this.client.channels.fetch(channelId);
    if (!channel || !channel.isSendable()) {
      throw new NotFoundError('Channel notifikasi tidak ditemukan atau tidak dapat menerima pesan.');
    }
    await channel.send({
      content,
      allowedMentions: { parse: ['everyone'] },
    });
  }

  async sendCopyableMessage(input: {
    guildId: string;
    channelId: string;
    content: string;
    button: { customId: string; label: string; emoji: string };
  }): Promise<{ messageId: string }> {
    const guild = await this.fetchGuild(input.guildId);
    const channel =
      guild.channels.cache.get(input.channelId) ??
      (await guild.channels.fetch(input.channelId).catch(() => null));
    if (!channel || !channel.isTextBased() || !channel.isSendable()) {
      throw new NotFoundError('Channel tujuan tidak ditemukan atau tidak dapat menerima pesan.');
    }

    const message = await channel.send({
      content: input.content,
      allowedMentions: { parse: [] },
      components: [
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder()
            .setCustomId(input.button.customId)
            .setLabel(input.button.label)
            .setEmoji(input.button.emoji)
            .setStyle(ButtonStyle.Secondary),
        ),
      ],
    });
    return { messageId: message.id };
  }

  async editChannel(input: EditChannelInput): Promise<CreatedChannelResult> {
    const guild = await this.fetchGuild(input.guildId);
    const botMember = await this.fetchBotMember(guild);

    if (!botMember.permissions.has(PermissionFlagsBits.ManageChannels)) {
      throw new PermissionError('Bot membutuhkan permission `Manage Channels` untuk mengedit channel/category.');
    }

    const channel =
      guild.channels.cache.get(input.channelId) ??
      (await guild.channels.fetch(input.channelId).catch(() => null));
    if (!channel) {
      throw new NotFoundError('Channel atau category tidak ditemukan.');
    }

    if (input.parentId) {
      const parent =
        guild.channels.cache.get(input.parentId) ??
        (await guild.channels.fetch(input.parentId).catch(() => null));
      if (!parent || parent.type !== ChannelType.GuildCategory) {
        throw new ValidationError('Category tujuan tidak ditemukan atau bukan category.');
      }
    }

    const permissionOverwrites = input.overwrites?.map((spec) => ({
      id: spec.targetId,
      allow: this.resolvePermissionFlags(spec.allow),
      deny: this.resolvePermissionFlags(spec.deny),
    }));

    try {
      const updated = await guild.channels.edit(channel.id, {
        name: input.name,
        parent: input.parentId === undefined ? undefined : input.parentId,
        topic: input.topic === undefined ? undefined : (input.topic ?? ''),
        userLimit: input.userLimit,
        permissionOverwrites,
      });

      return {
        channelId: updated.id,
        name: updated.name,
        kind: this.channelTypeToKind(updated.type),
        parentId: updated.parentId ?? null,
        userLimit:
          'userLimit' in updated && typeof updated.userLimit === 'number'
            ? updated.userLimit
            : undefined,
      };
    } catch (error) {
      throw this.mapChannelError(error);
    }
  }

  async deleteChannel(guildId: string, channelId: string): Promise<void> {
    const guild = await this.fetchGuild(guildId);
    const botMember = await this.fetchBotMember(guild);

    if (!botMember.permissions.has(PermissionFlagsBits.ManageChannels)) {
      throw new PermissionError('Bot membutuhkan permission `Manage Channels` untuk menghapus channel/category.');
    }

    const channel =
      guild.channels.cache.get(channelId) ??
      (await guild.channels.fetch(channelId).catch(() => null));
    if (!channel) {
      throw new NotFoundError('Channel atau category tidak ditemukan.');
    }

    const protectedIds = new Set(
      [guild.rulesChannelId, guild.publicUpdatesChannelId, guild.safetyAlertsChannelId].filter(
        (id): id is string => Boolean(id),
      ),
    );
    if (protectedIds.has(channel.id)) {
      throw new ValidationError('Channel sistem Community Discord tidak dapat dihapus.');
    }

    try {
      await channel.delete('Delete command executed by admin');
    } catch (error) {
      throw this.mapChannelError(error);
    }
  }

  async getUserVoiceChannelId(guildId: string, userId: string): Promise<string | null> {
    const guild = await this.fetchGuild(guildId);
    const cached = guild.voiceStates.cache.get(userId);
    if (cached) return cached.channelId ?? null;
    const member = await guild.members.fetch(userId).catch(() => null);
    return member?.voice.channelId ?? null;
  }

  async moveVoiceMember(guildId: string, userId: string, channelId: string | null): Promise<void> {
    const guild = await this.fetchGuild(guildId);
    const member =
      guild.members.cache.get(userId) ??
      (await guild.members.fetch(userId).catch(() => null));
    if (!member) {
      throw new NotFoundError('Member tidak ditemukan di server ini.');
    }
    await member.voice.setChannel(channelId);
  }

  private channelTypeToKind(type: ChannelType): ChannelKind {
    if (type === ChannelType.GuildCategory) return 'category';
    if (type === ChannelType.GuildVoice || type === ChannelType.GuildStageVoice) return 'voice';
    if (type === ChannelType.GuildAnnouncement) return 'announcement';
    if (type === ChannelType.GuildForum) return 'forum';
    return 'text';
  }

  async cleanupChannels(input: CleanupChannelsInput): Promise<CleanupChannelsResult> {
    const guild = await this.fetchGuild(input.guildId);
    const botMember = await this.fetchBotMember(guild);

    if (!botMember.permissions.has(PermissionFlagsBits.ManageChannels)) {
      throw new PermissionError('Bot membutuhkan permission `Manage Channels` untuk cleanup channel/category.');
    }

    const allChannels = await guild.channels.fetch();
    if (input.categoryId) {
      const targetCat = allChannels.get(input.categoryId);
      if (!targetCat || targetCat.type !== ChannelType.GuildCategory) {
        throw new ValidationError('Category tujuan tidak ditemukan atau bukan category.');
      }
    }

    const protectedIds = new Set(
      [guild.rulesChannelId, guild.publicUpdatesChannelId, guild.safetyAlertsChannelId].filter(
        (id): id is string => Boolean(id),
      ),
    );

    const regularTargets = [];
    const categoryTargets = [];
    let skippedCount = 0;
    let keptCurrentChannel = false;

    for (const channel of allChannels.values()) {
      if (!channel) continue;
      if ('isThread' in channel && channel.isThread()) continue;

      const isCategory = channel.type === ChannelType.GuildCategory;
      if (isCategory) {
        if (input.scope === 'channels') continue;
        if (input.categoryId && channel.id !== input.categoryId) continue;
      } else {
        if (input.scope === 'categories') continue;
        if (input.categoryId && channel.parentId !== input.categoryId) continue;
      }

      if (input.keepChannelId && channel.id === input.keepChannelId) {
        keptCurrentChannel = true;
        continue;
      }
      if (protectedIds.has(channel.id)) {
        skippedCount += 1;
        continue;
      }

      if (isCategory) {
        categoryTargets.push(channel);
      } else {
        regularTargets.push(channel);
      }
    }

    let deletedChannels = 0;
    for (const channel of regularTargets) {
      try {
        await channel.delete('Cleanup server command');
        deletedChannels += 1;
      } catch {
        skippedCount += 1;
      }
    }

    let deletedCategories = 0;
    for (const category of categoryTargets) {
      try {
        await category.delete('Cleanup server command');
        deletedCategories += 1;
      } catch {
        skippedCount += 1;
      }
    }

    return {
      deletedChannels,
      deletedCategories,
      skippedCount,
      keptCurrentChannel,
    };
  }

  async ensureBotControlRole(guildId: string): Promise<void> {
    const guild = await this.fetchGuild(guildId);
    const botMember = await this.fetchBotMember(guild);

    if (!botMember.permissions.has(PermissionFlagsBits.ManageRoles)) {
      return;
    }

    const roles = await guild.roles.fetch();
    let botRole = roles.find(
      (r) => !r.managed && r.name.toLowerCase() === BOT_CONTROL_ROLE_NAME,
    );

    const desiredPermissions = botMember.permissions.has(PermissionFlagsBits.Administrator)
      ? [PermissionFlagsBits.Administrator]
      : botMember.permissions.toArray();

    if (!botRole) {
      botRole = await guild.roles.create({
        name: BOT_CONTROL_ROLE_NAME,
        permissions: desiredPermissions,
        colors: { primaryColor: BOT_CONTROL_ROLE_COLOR },
        hoist: false,
        mentionable: false,
        reason: 'Auto-provision bot control role',
      });
    }

    if (!botMember.roles.cache.has(botRole.id)) {
      await botMember.roles.add(botRole, 'Auto-assign bot control role');
    }

    const botHighest = botMember.roles.highest.position;
    if (botHighest > 1 && botRole.position < botHighest - 1) {
      await botRole.setPosition(botHighest - 1).catch(() => undefined);
    }
  }

  private resolveRolePositionTarget(
    botHighestPosition: number,
    placement: CreateRoleInput['position'],
  ): number | null {
    if (placement === undefined || placement === null) return null;
    const maxAllowed = Math.max(1, botHighestPosition - 1);
    if (placement === 'top') return maxAllowed;
    if (placement === 'bottom') return 1;
    if (typeof placement === 'number' && Number.isFinite(placement)) {
      return Math.min(Math.max(1, Math.floor(placement)), maxAllowed);
    }
    return null;
  }

  async createRole(input: CreateRoleInput): Promise<CreatedRoleResult> {
    const guild = await this.fetchGuild(input.guildId);
    const botMember = await this.fetchBotMember(guild);

    if (!botMember.permissions.has(PermissionFlagsBits.ManageRoles)) {
      throw new PermissionError('Bot membutuhkan permission `Manage Roles` untuk membuat role.');
    }

    const resolvedFlags = this.resolvePermissionFlags(input.permissions);
    try {
      const created = await guild.roles.create({
        name: input.name,
        permissions: resolvedFlags,
        colors: input.colorHex !== null ? { primaryColor: input.colorHex } : undefined,
        hoist: input.hoist,
        mentionable: input.mentionable,
      });

      const targetPos = this.resolveRolePositionTarget(
        botMember.roles.highest.position,
        input.position,
      );
      const positioned = targetPos !== null ? await created.setPosition(targetPos) : created;

      return {
        roleId: positioned.id,
        name: positioned.name,
        permissions: input.permissions,
        colorHex: input.colorHex,
        position: positioned.position,
      };
    } catch (error) {
      if (error instanceof DiscordAPIError && (error.code === 50013 || error.code === 50001)) {
        throw new PermissionError(
          'Bot tidak memiliki izin yang cukup untuk membuat role dengan permission tersebut (pastikan bot punya permission yang diberikan atau `Administrator`).',
        );
      }
      throw error;
    }
  }

  async editRole(input: EditRoleInput): Promise<CreatedRoleResult> {
    const guild = await this.fetchGuild(input.guildId);
    const botMember = await this.fetchBotMember(guild);
    const role = await this.fetchManageableRole(guild, botMember, input.roleId);

    try {
      const updated = await role.edit({
        name: input.name,
        permissions: input.permissions ? this.resolvePermissionFlags(input.permissions) : undefined,
        colors:
          input.colorHex !== undefined
            ? { primaryColor: input.colorHex ?? 0 }
            : undefined,
        hoist: input.hoist,
        mentionable: input.mentionable,
      });

      const targetPos = this.resolveRolePositionTarget(
        botMember.roles.highest.position,
        input.position,
      );
      const positioned = targetPos !== null ? await updated.setPosition(targetPos) : updated;

      return {
        roleId: positioned.id,
        name: positioned.name,
        permissions: input.permissions ?? positioned.permissions.toArray(),
        colorHex: positioned.color === 0 ? null : positioned.color,
        position: positioned.position,
      };
    } catch (error) {
      if (error instanceof DiscordAPIError && (error.code === 50013 || error.code === 50001)) {
        throw new PermissionError(
          'Bot tidak memiliki izin yang cukup untuk mengubah role dengan permission tersebut.',
        );
      }
      throw error;
    }
  }

  async deleteRole(guildId: string, roleId: string): Promise<void> {
    const guild = await this.fetchGuild(guildId);
    const botMember = await this.fetchBotMember(guild);
    const role = await this.fetchManageableRole(guild, botMember, roleId);

    try {
      await role.delete('Delete role command executed by admin');
    } catch (error) {
      if (error instanceof DiscordAPIError && (error.code === 50013 || error.code === 50001)) {
        throw new PermissionError('Bot tidak memiliki izin yang cukup untuk menghapus role ini.');
      }
      throw error;
    }
  }

  async ensureManageableRole(
    guildId: string,
    roleId: string,
  ): Promise<{
    roleId: string;
    name: string;
    permissions?: string[];
    colorHex?: number | null;
    hoist?: boolean;
    mentionable?: boolean;
  }> {
    const guild = await this.fetchGuild(guildId);
    const botMember = await this.fetchBotMember(guild);
    const role = await this.fetchManageableRole(guild, botMember, roleId);
    return {
      roleId: role.id,
      name: role.name,
      permissions: role.permissions.toArray(),
      colorHex: role.color === 0 ? null : role.color,
      hoist: role.hoist,
      mentionable: role.mentionable,
    };
  }

  async assignRole(
    guildId: string,
    userId: string,
    roleId: string,
    reason: string,
  ): Promise<boolean> {
    const { member, role } = await this.resolveMemberAndRole(guildId, userId, roleId);
    if (member.roles.cache.has(role.id)) return false;
    await member.roles.add(role, reason);
    return true;
  }

  async removeRole(
    guildId: string,
    userId: string,
    roleId: string,
    reason: string,
  ): Promise<boolean> {
    const { member, role } = await this.resolveMemberAndRole(guildId, userId, roleId);
    if (!member.roles.cache.has(role.id)) return false;
    await member.roles.remove(role, reason);
    return true;
  }

  async syncMemberNickname(
    guildId: string,
    userId: string,
    computeNext: (
      currentDisplayName: string,
      memberRoleIds: string[],
      rolePositions: ReadonlyMap<string, number>,
    ) => string | null,
  ): Promise<boolean> {
    const guild = await this.fetchGuild(guildId);
    const member = await guild.members.fetch(userId).catch(() => null);
    if (!member || !member.manageable) return false;

    const current = member.nickname ?? member.user.globalName ?? member.user.username;
    const rolePositions = new Map(guild.roles.cache.map((role) => [role.id, role.position]));
    const next = computeNext(current, [...member.roles.cache.keys()], rolePositions);
    if (next === null || next === current) return false;

    await member.setNickname(next, 'Auto role nickname tag').catch(() => null);
    return true;
  }

  async toggleRole(
    guildId: string,
    userId: string,
    roleId: string,
    reason: string,
  ): Promise<'added' | 'removed'> {
    const { member, role } = await this.resolveMemberAndRole(guildId, userId, roleId);
    if (member.roles.cache.has(role.id)) {
      await member.roles.remove(role, reason);
      return 'removed';
    }
    await member.roles.add(role, reason);
    return 'added';
  }

  async kickMember(
    guildId: string,
    actorId: string,
    targetId: string,
    reason: string,
  ): Promise<void> {
    const guild = await this.fetchGuild(guildId);
    const botMember = await this.fetchBotMember(guild);

    if (!botMember.permissions.has(PermissionFlagsBits.KickMembers)) {
      throw new PermissionError('Bot membutuhkan permission `Kick Members`.');
    }

    const actor = await guild.members.fetch(actorId);
    const target = await guild.members.fetch(targetId).catch(() => null);
    if (!target) {
      throw new NotFoundError('Member tidak ditemukan di server ini.');
    }

    if (target.id === guild.ownerId) {
      throw new PermissionError('Owner server tidak dapat di-kick.');
    }
    if (
      actor.id !== guild.ownerId &&
      actor.roles.highest.position <= target.roles.highest.position
    ) {
      throw new PermissionError('Role Anda harus lebih tinggi daripada role target untuk melakukan kick.');
    }
    if (!target.kickable) {
      throw new PermissionError('Bot tidak dapat meng-kick member ini karena posisi role bot lebih rendah atau setara.');
    }

    await target.kick(reason);
  }

  async getGuildCounts(
    guildId: string,
    targetRoleId: string | null = null,
  ): Promise<GuildCountsSnapshot> {
    const guild = await this.fetchGuild(guildId);
    const fetchedGuild = await this.client.guilds
      .fetch({ guild: guildId, withCounts: true })
      .catch(() => guild);
    const members = await guild.members.fetch({ withPresences: false }).catch(() => guild.members.cache);
    const bots = members.filter((m) => m.user.bot).size;
    const totalMembers = Math.max(guild.memberCount, members.size);
    const humans = Math.max(0, totalMembers - bots);
    const noRoleCount = members.filter(
      (m) => !m.user.bot && m.roles.cache.filter((r) => r.id !== guild.id).size === 0,
    ).size;

    let targetRoleName: string | null = null;
    let roleMembersCount: number | null = null;
    if (targetRoleId) {
      const role = guild.roles.cache.get(targetRoleId) ??
        (await guild.roles.fetch(targetRoleId).catch(() => null));
      if (!role) {
        throw new NotFoundError(`Role \`${targetRoleId}\` tidak ditemukan di server.`);
      }
      targetRoleName = role.name;
      roleMembersCount = members.filter((m) => m.roles.cache.has(targetRoleId)).size;
    }

    const onlineCount =
      fetchedGuild.approximatePresenceCount ??
      guild.members.cache.filter((m) => m.presence && m.presence.status !== 'offline').size;

    return {
      guildName: guild.name,
      totalMembers,
      humans,
      bots,
      onlineCount,
      noRoleCount,
      roleMembersCount,
      targetRoleName,
      roleCount: guild.roles.cache.size,
      channelCount: guild.channels.cache.size,
      boostCount: guild.premiumSubscriptionCount ?? 0,
      boostTier: guild.premiumTier,
    };
  }

  async getGuildRoles(
    guildId: string,
  ): Promise<Array<{ id: string; name: string; unicodeEmoji?: string | null }>> {
    const guild = await this.fetchGuild(guildId);
    const roles = await guild.roles.fetch();
    return roles.map((role) => ({
      id: role.id,
      name: role.name,
      unicodeEmoji: role.unicodeEmoji,
    }));
  }

  async createStatsChannels(
    guildId: string,
    counts: GuildCountsSnapshot,
  ): Promise<CreatedStatsChannels> {
    const custom = await this.createCustomStatsChannels(
      { guildId, metrics: ['total_members', 'humans', 'bots'], targetRoleId: null },
      counts,
    );
    const byMetric = new Map(custom.channels.map((ch) => [ch.metric, ch.channelId]));
    return {
      categoryId: custom.categoryId,
      totalChannelId: byMetric.get('total_members') ?? '',
      humansChannelId: byMetric.get('humans') ?? '',
      botsChannelId: byMetric.get('bots') ?? '',
    };
  }

  async createCustomStatsChannels(
    input: CustomStatsChannelsInput,
    counts: GuildCountsSnapshot,
  ): Promise<CreatedCustomStatsResult> {
    const guild = await this.fetchGuild(input.guildId);
    const botMember = await this.fetchBotMember(guild);

    if (!botMember.permissions.has(PermissionFlagsBits.ManageChannels)) {
      throw new PermissionError('Bot membutuhkan permission `Manage Channels` untuk membuat Server Stats.');
    }

    const lockedOverwrites: OverwriteResolvable[] = [
      {
        id: guild.roles.everyone.id,
        allow: [PermissionFlagsBits.ViewChannel],
        deny: [PermissionFlagsBits.Connect],
      },
    ];

    const categoryName = formatFixedCategoryName('SERVER STATS');
    const category = await guild.channels.create({
      name: categoryName,
      type: ChannelType.GuildCategory,
      permissionOverwrites: lockedOverwrites,
    });

    const channels: CreatedCustomStatChannel[] = [];
    for (const metric of input.metrics) {
      const displayName = buildStatChannelDisplayName(metric, counts);
      const created = await guild.channels.create({
        name: displayName,
        type: ChannelType.GuildVoice,
        parent: category.id,
        permissionOverwrites: lockedOverwrites,
      });
      channels.push({ metric, channelId: created.id, name: created.name });
    }

    return {
      categoryId: category.id,
      categoryName: category.name,
      channels,
      counts,
    };
  }

  async updateStatsChannelName(
    guildId: string,
    channelId: string,
    name: string,
  ): Promise<void> {
    const existingTimer = this.pendingRenames.get(channelId);
    if (existingTimer) {
      clearTimeout(existingTimer);
      this.pendingRenames.delete(channelId);
    }

    const lastAt = this.lastRenameAt.get(channelId) ?? 0;
    const elapsed = Date.now() - lastAt;

    if (elapsed >= STATS_RENAME_COOLDOWN_MS) {
      await this.applyChannelRename(guildId, channelId, name);
      return;
    }

    // Discord caps channel renames to 2 requests per 10 minutes per channel.
    const timer = setTimeout(() => {
      this.pendingRenames.delete(channelId);
      void this.applyChannelRename(guildId, channelId, name);
    }, STATS_RENAME_COOLDOWN_MS - elapsed);
    timer.unref();
    this.pendingRenames.set(channelId, timer);
  }

  async getGuildStructureContext(guildId: string): Promise<GuildStructureContext> {
    const guild = await this.fetchGuild(guildId);
    const roles = guild.roles.cache
      .filter((r) => !r.managed)
      .sort((a, b) => b.position - a.position)
      .first(40)
      .map((r) => ({ id: r.id, name: r.name, position: r.position }));

    const categories = guild.channels.cache
      .filter((c) => c.type === ChannelType.GuildCategory)
      .first(30)
      .map((c) => {
        const overwrites = c.permissionOverwrites.cache
          .filter((ow) => ow.type === OverwriteType.Role)
          .map((ow) => ({
            roleId: ow.id,
            allow: ow.allow.toArray(),
            deny: ow.deny.toArray(),
          }));
        return {
          id: c.id,
          name: c.name,
          ...(overwrites.length > 0 ? { overwrites } : {}),
        };
      });

    const channels = guild.channels.cache
      .filter((c) => c.type !== ChannelType.GuildCategory && !c.isThread())
      .map((c) => ({
        id: c.id,
        name: c.name,
        parentId: c.parentId ?? null,
      }));

    return {
      guildName: guild.name,
      everyoneRoleId: guild.roles.everyone.id,
      roles,
      categories,
      channels,
    };
  }

  async updateBotUsername(username: string): Promise<{ username: string }> {
    const botUser = this.requireClientUser();
    try {
      const updated = await botUser.setUsername(username);
      return { username: updated.username };
    } catch (error) {
      throw this.mapBotProfileError(error, 'username');
    }
  }

  async updateBotNickname(
    guildId: string,
    nickname: string | null,
  ): Promise<{ nickname: string | null }> {
    const guild = await this.fetchGuild(guildId);
    const botMember = await this.fetchBotMember(guild);

    if (
      !botMember.permissions.has(PermissionFlagsBits.ChangeNickname) &&
      !botMember.permissions.has(PermissionFlagsBits.ManageNicknames)
    ) {
      throw new PermissionError(
        'Bot membutuhkan permission `Change Nickname` untuk mengubah nickname di server ini.',
      );
    }

    const updated = await botMember.setNickname(nickname);
    return { nickname: updated.nickname ?? null };
  }

  async updateBotAvatar(imageData: Uint8Array | null): Promise<{ avatarUrl: string }> {
    const botUser = this.requireClientUser();
    try {
      const updated = await botUser.setAvatar(imageData ? Buffer.from(imageData) : null);
      return { avatarUrl: updated.displayAvatarURL({ size: 512 }) };
    } catch (error) {
      throw this.mapBotProfileError(error, 'avatar');
    }
  }

  async updateBotBanner(imageData: Uint8Array | null): Promise<{ bannerUrl: string | null }> {
    const botUser = this.requireClientUser();
    try {
      const updated = await botUser.setBanner(imageData ? Buffer.from(imageData) : null);
      return { bannerUrl: updated.bannerURL({ size: 1024 }) ?? null };
    } catch (error) {
      throw this.mapBotProfileError(error, 'banner');
    }
  }

  async updateBotPresence(config: BotPresenceConfig): Promise<BotPresenceConfig> {
    const botUser = this.requireClientUser();
    const activities = config.activityText
      ? [
          {
            name: config.activityText,
            type: ACTIVITY_TYPE_MAP[config.activityType ?? 'playing'],
            state: config.activityType === 'custom' ? config.activityText : undefined,
          },
        ]
      : [];

    botUser.setPresence({
      status: config.status,
      activities,
    });

    return config;
  }

  private requireClientUser() {
    if (!this.client.user) {
      throw new DomainError('CONFLICT', 'Bot client belum siap. Coba lagi sebentar.');
    }
    return this.client.user;
  }

  private mapBotProfileError(error: unknown, targetLabel: 'username' | 'avatar' | 'banner'): Error {
    if (error instanceof DiscordAPIError) {
      if (error.status === 429 || error.message.toLowerCase().includes('too fast')) {
        return new ValidationError(
          `Discord membatasi perubahan ${targetLabel} terlalu sering. Tunggu beberapa menit sebelum mencoba lagi.`,
        );
      }
      if (error.code === 50035) {
        return new ValidationError(
          `Discord menolak perubahan ${targetLabel}: pastikan format/panjang valid dan belum terkena rate limit.`,
        );
      }
    }
    return error instanceof Error
      ? error
      : new DomainError('VALIDATION_ERROR', `Gagal memperbarui ${targetLabel} bot.`);
  }

  private async applyChannelRename(
    guildId: string,
    channelId: string,
    name: string,
  ): Promise<void> {
    try {
      const guild = await this.fetchGuild(guildId);
      const channel = guild.channels.cache.get(channelId) ??
        (await guild.channels.fetch(channelId).catch(() => null));
      if (!channel || channel.name === name) return;
      this.lastRenameAt.set(channelId, Date.now());
      await channel.setName(name);
    } catch {
      // Deleted stats channel or transient Discord error should not interrupt member events.
    }
  }

  private async fetchGuild(guildId: string): Promise<Guild> {
    const cached = this.client.guilds.cache.get(guildId);
    if (cached) return cached;
    return this.client.guilds.fetch(guildId);
  }

  private async fetchBotMember(guild: Guild): Promise<GuildMember> {
    return guild.members.me ?? guild.members.fetchMe();
  }

  private async fetchManageableRole(
    guild: Guild,
    botMember: GuildMember,
    roleId: string,
  ): Promise<Role> {
    const role = guild.roles.cache.get(roleId) ??
      (await guild.roles.fetch(roleId).catch(() => null));
    if (!role) {
      throw new NotFoundError(`Role \`${roleId}\` tidak ditemukan.`);
    }
    if (role.id === guild.roles.everyone.id) {
      throw new ValidationError('Role `@everyone` tidak dapat di-assign atau di-remove.');
    }
    if (role.managed) {
      throw new ValidationError(`Role **${role.name}** dikelola integrasi/bot dan tidak bisa dimodifikasi manual.`);
    }
    if (!botMember.permissions.has(PermissionFlagsBits.ManageRoles)) {
      throw new PermissionError('Bot membutuhkan permission `Manage Roles`.');
    }
    if (botMember.roles.highest.position <= role.position) {
      throw new PermissionError(
        `Posisi role bot harus lebih tinggi daripada role **${role.name}** di Server Settings.`,
      );
    }
    return role;
  }

  private async resolveMemberAndRole(
    guildId: string,
    userId: string,
    roleId: string,
  ): Promise<{ member: GuildMember; role: Role }> {
    const guild = await this.fetchGuild(guildId);
    const botMember = await this.fetchBotMember(guild);
    const role = await this.fetchManageableRole(guild, botMember, roleId);
    const member = await guild.members.fetch(userId).catch(() => null);
    if (!member) {
      throw new NotFoundError('Member tidak ditemukan di server ini.');
    }
    return { member, role };
  }

  private resolvePermissionFlags(flagNames: string[]): PermissionResolvable[] {
    const bits = PermissionFlagsBits as Record<string, bigint>;
    const resolved: PermissionResolvable[] = [];
    for (const name of flagNames) {
      const bit = bits[name];
      if (bit === undefined) {
        throw new ValidationError(`Permission \`${name}\` tidak valid di Discord.`);
      }
      resolved.push(bit);
    }
    return resolved;
  }
}
