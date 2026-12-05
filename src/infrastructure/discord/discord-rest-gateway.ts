import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  type APIMessage,
  type APIChannel,
  type APIGuild,
  type APIGuildMember,
  type APIRole,
  type APIUser,
  type APIVoiceState,
  ChannelType,
  DiscordAPIError,
  PermissionFlagsBits,
  REST,
  Routes,
} from 'discord.js';
import { formatFixedCategoryName } from '../../application/validation/channel-naming.js';
import { buildStatChannelDisplayName } from '../../application/validation/server-stats-metrics.js';
import type { BotPresenceConfig } from '../../domain/entities/bot-profile.js';
import {
  DomainError,
  NotFoundError,
  PermissionError,
  ValidationError,
} from '../../domain/errors/domain-error.js';
import { VALID_PERMISSION_FLAGS } from '../../domain/entities/discord-permissions.js';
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

const BOT_CONTROL_ROLE_NAME = 'botdc';
const BOT_CONTROL_ROLE_COLOR = 0x38bdf8;

const CHANNEL_TYPE_MAP: Record<ChannelKind, ChannelType> = {
  category: ChannelType.GuildCategory,
  text: ChannelType.GuildText,
  voice: ChannelType.GuildVoice,
  announcement: ChannelType.GuildAnnouncement,
  forum: ChannelType.GuildForum,
};

function detectImageDataUri(bytes: Uint8Array): string {
  const b = Buffer.from(bytes);
  let mime = 'image/png';
  if (b.length >= 6 && b.subarray(0, 3).toString('ascii') === 'GIF') {
    mime = 'image/gif';
  } else if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    mime = 'image/jpeg';
  } else if (
    b.length >= 12 &&
    b.subarray(0, 4).toString('ascii') === 'RIFF' &&
    b.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    mime = 'image/webp';
  }
  return `data:${mime};base64,${b.toString('base64')}`;
}

function buildAvatarCdnUrl(user: APIUser): string {
  if (user.avatar) {
    const ext = user.avatar.startsWith('a_') ? 'gif' : 'png';
    return `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.${ext}?size=512`;
  }
  const index = Number((BigInt(user.id) >> 22n) % 6n);
  return `https://cdn.discordapp.com/embed/avatars/${index}.png`;
}

function buildBannerCdnUrl(user: APIUser): string | null {
  if (!user.banner) return null;
  const ext = user.banner.startsWith('a_') ? 'gif' : 'png';
  return `https://cdn.discordapp.com/banners/${user.id}/${user.banner}.${ext}?size=1024`;
}

export class DiscordRestGateway implements DiscordGateway {
  constructor(
    private readonly rest: REST,
    private readonly clientId: string,
  ) {}

  async createChannel(input: CreateChannelInput): Promise<CreatedChannelResult> {
    const { permissions } = await this.fetchBotPermissions(input.guildId);
    this.assertPermission(
      permissions,
      PermissionFlagsBits.ManageChannels,
      'Bot membutuhkan permission `Manage Channels` untuk membuat channel/category.',
    );

    if (input.parentId) {
      const parent = (await this.rest
        .get(Routes.channel(input.parentId))
        .catch(() => null)) as APIChannel | null;
      if (!parent || parent.type !== ChannelType.GuildCategory) {
        throw new ValidationError('Category tujuan tidak ditemukan atau bukan category.');
      }
    }

    const permissionOverwrites = input.overwrites.map((spec) => ({
      id: spec.targetId,
      type: spec.targetType === 'role' ? 0 : 1,
      allow: this.toPermissionBitmask(spec.allow),
      deny: this.toPermissionBitmask(spec.deny),
    }));

    const postChannel = (channelType: ChannelType) =>
      this.rest.post(Routes.guildChannels(input.guildId), {
        body: {
          name: input.name,
          type: channelType,
          parent_id: input.parentId ?? undefined,
          topic: input.topic ?? undefined,
          user_limit: input.userLimit,
          permission_overwrites:
            permissionOverwrites.length > 0 ? permissionOverwrites : undefined,
        },
      }) as Promise<APIChannel>;

    let actualKind: ChannelKind = input.kind;
    let created: APIChannel;

    try {
      created = await postChannel(CHANNEL_TYPE_MAP[input.kind]);
    } catch (error) {
      if (
        (input.kind === 'announcement' || input.kind === 'forum') &&
        error instanceof DiscordAPIError &&
        (error.status === 400 || error.code === 50035 || error.code === 50024)
      ) {
        actualKind = 'text';
        try {
          created = await postChannel(ChannelType.GuildText);
        } catch (fallbackError) {
          throw this.mapChannelError(fallbackError);
        }
      } else {
        throw this.mapChannelError(error);
      }
    }

    return {
      channelId: created.id,
      name: created.name ?? input.name,
      kind: actualKind,
      parentId: 'parent_id' in created ? (created.parent_id ?? null) : null,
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
    const channel = (await this.rest
      .get(Routes.channel(channelId))
      .catch(() => null)) as APIChannel | null;
    if (!channel || ('guild_id' in channel && channel.guild_id !== guildId)) {
      throw new NotFoundError('Channel atau category tidak ditemukan di server ini.');
    }

    const overwrites =
      'permission_overwrites' in channel && Array.isArray(channel.permission_overwrites)
        ? channel.permission_overwrites.map((ow) => ({
            targetId: ow.id,
            targetType: (ow.type === 0 ? 'role' : 'member') as 'role' | 'member',
            allow: this.bitmaskToFlags(ow.allow),
            deny: this.bitmaskToFlags(ow.deny),
          }))
        : [];

    return {
      channelId: channel.id,
      name: channel.name ?? 'channel',
      kind: this.channelTypeToKind(channel.type),
      parentId: 'parent_id' in channel ? (channel.parent_id ?? null) : null,
      topic: 'topic' in channel ? (channel.topic ?? null) : null,
      userLimit: 'user_limit' in channel ? (channel.user_limit ?? 0) : undefined,
      overwrites,
    };
  }

  async sendEveryoneNotification(channelId: string, content: string): Promise<void> {
    await this.rest.post(Routes.channelMessages(channelId), {
      body: {
        content,
        allowed_mentions: { parse: ['everyone'] },
      },
    });
  }

  async sendCopyableMessage(input: {
    guildId: string;
    channelId: string;
    content: string;
    button: { customId: string; label: string; emoji: string };
  }): Promise<{ messageId: string }> {
    const channel = (await this.rest
      .get(Routes.channel(input.channelId))
      .catch(() => null)) as APIChannel | null;
    if (!channel || !('guild_id' in channel) || channel.guild_id !== input.guildId) {
      throw new NotFoundError('Channel tujuan tidak ditemukan di server ini.');
    }
    if (channel.type !== ChannelType.GuildText && channel.type !== ChannelType.GuildAnnouncement) {
      throw new ValidationError('Pilih channel text atau announcement untuk mengirim pesan.');
    }

    const message = (await this.rest.post(Routes.channelMessages(input.channelId), {
      body: {
        content: input.content,
        allowed_mentions: { parse: [] },
        components: [
          new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
              .setCustomId(input.button.customId)
              .setLabel(input.button.label)
              .setEmoji(input.button.emoji)
              .setStyle(ButtonStyle.Secondary),
          ).toJSON(),
        ],
      },
    })) as APIMessage;
    return { messageId: message.id };
  }

  async editChannel(input: EditChannelInput): Promise<CreatedChannelResult> {
    const { permissions } = await this.fetchBotPermissions(input.guildId);
    this.assertPermission(
      permissions,
      PermissionFlagsBits.ManageChannels,
      'Bot membutuhkan permission `Manage Channels` untuk mengedit channel/category.',
    );

    if (input.parentId) {
      const parent = (await this.rest
        .get(Routes.channel(input.parentId))
        .catch(() => null)) as APIChannel | null;
      if (!parent || parent.type !== ChannelType.GuildCategory) {
        throw new ValidationError('Category tujuan tidak ditemukan atau bukan category.');
      }
    }

    const permissionOverwrites = input.overwrites?.map((spec) => ({
      id: spec.targetId,
      type: spec.targetType === 'role' ? 0 : 1,
      allow: this.toPermissionBitmask(spec.allow),
      deny: this.toPermissionBitmask(spec.deny),
    }));

    const body: Record<string, unknown> = {};
    if (input.name !== undefined) body.name = input.name;
    if (input.parentId !== undefined) body.parent_id = input.parentId;
    if (input.topic !== undefined) body.topic = input.topic ?? '';
    if (input.userLimit !== undefined) body.user_limit = input.userLimit;
    if (permissionOverwrites !== undefined) body.permission_overwrites = permissionOverwrites;

    try {
      const updated = (await this.rest.patch(Routes.channel(input.channelId), {
        body,
      })) as APIChannel;

      return {
        channelId: updated.id,
        name: updated.name ?? input.name ?? 'channel',
        kind: this.channelTypeToKind(updated.type),
        parentId: 'parent_id' in updated ? (updated.parent_id ?? null) : null,
        userLimit: 'user_limit' in updated ? (updated.user_limit ?? 0) : undefined,
      };
    } catch (error) {
      throw this.mapChannelError(error);
    }
  }

  async deleteChannel(guildId: string, channelId: string): Promise<void> {
    const { permissions } = await this.fetchBotPermissions(guildId);
    this.assertPermission(
      permissions,
      PermissionFlagsBits.ManageChannels,
      'Bot membutuhkan permission `Manage Channels` untuk menghapus channel/category.',
    );

    const guild = (await this.rest.get(Routes.guild(guildId))) as APIGuild;
    const protectedIds = new Set(
      [guild.rules_channel_id, guild.public_updates_channel_id, guild.safety_alerts_channel_id].filter(
        (id): id is string => Boolean(id),
      ),
    );
    if (protectedIds.has(channelId)) {
      throw new ValidationError('Channel sistem Community Discord tidak dapat dihapus.');
    }

    try {
      await this.rest.delete(Routes.channel(channelId), {
        reason: 'Delete command executed by admin',
      });
    } catch (error) {
      throw this.mapChannelError(error);
    }
  }

  async getUserVoiceChannelId(guildId: string, userId: string): Promise<string | null> {
    const state = (await this.rest
      .get(Routes.guildVoiceState(guildId, userId))
      .catch(() => null)) as APIVoiceState | null;
    return state?.channel_id ?? null;
  }

  async moveVoiceMember(guildId: string, userId: string, channelId: string | null): Promise<void> {
    await this.rest.patch(Routes.guildMember(guildId, userId), {
      body: { channel_id: channelId },
    });
  }

  private channelTypeToKind(type: ChannelType): ChannelKind {
    if (type === ChannelType.GuildCategory) return 'category';
    if (type === ChannelType.GuildVoice || type === ChannelType.GuildStageVoice) return 'voice';
    if (type === ChannelType.GuildAnnouncement) return 'announcement';
    if (type === ChannelType.GuildForum) return 'forum';
    return 'text';
  }

  async cleanupChannels(input: CleanupChannelsInput): Promise<CleanupChannelsResult> {
    const { permissions } = await this.fetchBotPermissions(input.guildId);
    this.assertPermission(
      permissions,
      PermissionFlagsBits.ManageChannels,
      'Bot membutuhkan permission `Manage Channels` untuk cleanup channel/category.',
    );

    const [guild, rawChannels] = (await Promise.all([
      this.rest.get(Routes.guild(input.guildId)),
      this.rest.get(Routes.guildChannels(input.guildId)),
    ])) as [APIGuild, APIChannel[]];

    if (input.categoryId) {
      const targetCat = rawChannels.find((c) => c.id === input.categoryId);
      if (!targetCat || targetCat.type !== ChannelType.GuildCategory) {
        throw new ValidationError('Category tujuan tidak ditemukan atau bukan category.');
      }
    }

    const protectedIds = new Set(
      [guild.rules_channel_id, guild.public_updates_channel_id, guild.safety_alerts_channel_id].filter(
        (id): id is string => Boolean(id),
      ),
    );

    const regularTargets: APIChannel[] = [];
    const categoryTargets: APIChannel[] = [];
    let skippedCount = 0;
    let keptCurrentChannel = false;

    for (const channel of rawChannels) {
      const isCategory = channel.type === ChannelType.GuildCategory;
      const parentId = 'parent_id' in channel ? (channel.parent_id ?? null) : null;

      if (isCategory) {
        if (input.scope === 'channels') continue;
        if (input.categoryId && channel.id !== input.categoryId) continue;
      } else {
        if (input.scope === 'categories') continue;
        if (input.categoryId && parentId !== input.categoryId) continue;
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
        await this.rest.delete(Routes.channel(channel.id), { reason: 'Cleanup server command' });
        deletedChannels += 1;
      } catch {
        skippedCount += 1;
      }
    }

    let deletedCategories = 0;
    for (const category of categoryTargets) {
      try {
        await this.rest.delete(Routes.channel(category.id), { reason: 'Cleanup server command' });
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
    const { roles, botMember, botHighestPosition, permissions } =
      await this.fetchBotPermissions(guildId);

    const hasManageRoles =
      (permissions & PermissionFlagsBits.Administrator) !== 0n ||
      (permissions & PermissionFlagsBits.ManageRoles) !== 0n;
    if (!hasManageRoles) return;

    let botRole = roles.find(
      (r) => !r.managed && r.name.toLowerCase() === BOT_CONTROL_ROLE_NAME,
    );

    const desiredBitmask =
      (permissions & PermissionFlagsBits.Administrator) !== 0n
        ? PermissionFlagsBits.Administrator.toString()
        : permissions.toString();

    if (!botRole) {
      botRole = (await this.rest.post(Routes.guildRoles(guildId), {
        body: {
          name: BOT_CONTROL_ROLE_NAME,
          permissions: desiredBitmask,
          color: BOT_CONTROL_ROLE_COLOR,
          hoist: false,
          mentionable: false,
        },
        reason: 'Auto-provision bot control role',
      })) as APIRole;
    }

    if (!botMember.roles.includes(botRole.id)) {
      await this.rest.put(Routes.guildMemberRole(guildId, this.clientId, botRole.id), {
        reason: 'Auto-assign bot control role',
      });
    }

    if (botHighestPosition > 1 && botRole.position < botHighestPosition - 1) {
      await this.rest
        .patch(Routes.guildRoles(guildId), {
          body: [{ id: botRole.id, position: botHighestPosition - 1 }],
        })
        .catch(() => undefined);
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

  private async applyRolePosition(
    guildId: string,
    roleId: string,
    botHighestPosition: number,
    placement: CreateRoleInput['position'],
  ): Promise<number | null> {
    const targetPos = this.resolveRolePositionTarget(botHighestPosition, placement);
    if (targetPos === null) return null;
    await this.rest.patch(Routes.guildRoles(guildId), {
      body: [{ id: roleId, position: targetPos }],
    });
    return targetPos;
  }

  async createRole(input: CreateRoleInput): Promise<CreatedRoleResult> {
    const { permissions, botHighestPosition } = await this.fetchBotPermissions(input.guildId);
    this.assertPermission(
      permissions,
      PermissionFlagsBits.ManageRoles,
      'Bot membutuhkan permission `Manage Roles` untuk membuat role.',
    );

    try {
      const created = (await this.rest.post(Routes.guildRoles(input.guildId), {
        body: {
          name: input.name,
          permissions: this.toPermissionBitmask(input.permissions),
          color: input.colorHex ?? undefined,
          hoist: input.hoist,
          mentionable: input.mentionable,
        },
      })) as APIRole;

      const appliedPos = await this.applyRolePosition(
        input.guildId,
        created.id,
        botHighestPosition,
        input.position,
      );

      return {
        roleId: created.id,
        name: created.name,
        permissions: input.permissions,
        colorHex: input.colorHex,
        position: appliedPos ?? created.position,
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
    await this.ensureManageableRole(input.guildId, input.roleId);
    const { botHighestPosition } = await this.fetchBotPermissions(input.guildId);

    const body: Record<string, unknown> = {};
    if (input.name !== undefined) body.name = input.name;
    if (input.permissions !== undefined) body.permissions = this.toPermissionBitmask(input.permissions);
    if (input.colorHex !== undefined) body.color = input.colorHex ?? 0;
    if (input.hoist !== undefined) body.hoist = input.hoist;
    if (input.mentionable !== undefined) body.mentionable = input.mentionable;

    try {
      const updated = (await this.rest.patch(Routes.guildRole(input.guildId, input.roleId), {
        body,
      })) as APIRole;

      const appliedPos = await this.applyRolePosition(
        input.guildId,
        updated.id,
        botHighestPosition,
        input.position,
      );

      return {
        roleId: updated.id,
        name: updated.name,
        permissions: input.permissions ?? this.bitmaskToFlags(updated.permissions),
        colorHex: updated.color === 0 ? null : updated.color,
        position: appliedPos ?? updated.position,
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
    await this.ensureManageableRole(guildId, roleId);
    try {
      await this.rest.delete(Routes.guildRole(guildId, roleId), {
        reason: 'Delete role command executed by admin',
      });
    } catch (error) {
      if (error instanceof DiscordAPIError && (error.code === 50013 || error.code === 50001)) {
        throw new PermissionError('Bot tidak memiliki izin yang cukup untuk menghapus role ini.');
      }
      throw error;
    }
  }

  private bitmaskToFlags(rawMask: string): string[] {
    const mask = BigInt(rawMask || '0');
    const bits = PermissionFlagsBits as Record<string, bigint>;
    return VALID_PERMISSION_FLAGS.filter((flag) => {
      const bit = bits[flag];
      return bit !== undefined && (mask & bit) === bit;
    });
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
    const { roles, botHighestPosition, permissions } = await this.fetchBotPermissions(guildId);
    const role = roles.find((r) => r.id === roleId);
    if (!role) {
      throw new NotFoundError(`Role \`${roleId}\` tidak ditemukan.`);
    }
    if (role.id === guildId) {
      throw new ValidationError('Role `@everyone` tidak dapat di-assign atau di-remove.');
    }
    if (role.managed) {
      throw new ValidationError(
        `Role **${role.name}** dikelola integrasi/bot dan tidak bisa dimodifikasi manual.`,
      );
    }

    this.assertPermission(
      permissions,
      PermissionFlagsBits.ManageRoles,
      'Bot membutuhkan permission `Manage Roles`.',
    );
    if (botHighestPosition <= role.position) {
      throw new PermissionError(
        `Posisi role bot harus lebih tinggi daripada role **${role.name}** di Server Settings.`,
      );
    }
    return {
      roleId: role.id,
      name: role.name,
      permissions: this.bitmaskToFlags(role.permissions),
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
    await this.ensureManageableRole(guildId, roleId);
    const member = await this.fetchMember(guildId, userId);
    if (member.roles.includes(roleId)) return false;
    await this.rest.put(Routes.guildMemberRole(guildId, userId, roleId), { reason });
    return true;
  }

  async removeRole(
    guildId: string,
    userId: string,
    roleId: string,
    reason: string,
  ): Promise<boolean> {
    await this.ensureManageableRole(guildId, roleId);
    const member = await this.fetchMember(guildId, userId);
    if (!member.roles.includes(roleId)) return false;
    await this.rest.delete(Routes.guildMemberRole(guildId, userId, roleId), { reason });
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
    const [member, rawRoles] = await Promise.all([
      this.fetchMember(guildId, userId).catch(() => null),
      this.rest.get(Routes.guildRoles(guildId)).catch(() => null),
    ]);
    if (!member) return false;

    const current = member.nick ?? member.user?.global_name ?? member.user?.username ?? '';
    if (!current) return false;

    const rolePositions = new Map<string, number>(
      Array.isArray(rawRoles)
        ? (rawRoles as Array<{ id: string; position: number }>).map((r) => [r.id, r.position])
        : [],
    );
    const next = computeNext(current, member.roles, rolePositions);
    if (next === null || next === current) return false;

    return this.rest
      .patch(Routes.guildMember(guildId, userId), {
        body: { nick: next },
        reason: 'Auto role nickname tag',
      })
      .then(() => true)
      .catch(() => false);
  }

  async toggleRole(
    guildId: string,
    userId: string,
    roleId: string,
    reason: string,
  ): Promise<'added' | 'removed'> {
    await this.ensureManageableRole(guildId, roleId);
    const member = await this.fetchMember(guildId, userId);
    if (member.roles.includes(roleId)) {
      await this.rest.delete(Routes.guildMemberRole(guildId, userId, roleId), { reason });
      return 'removed';
    }
    await this.rest.put(Routes.guildMemberRole(guildId, userId, roleId), { reason });
    return 'added';
  }

  async kickMember(
    guildId: string,
    actorId: string,
    targetId: string,
    reason: string,
  ): Promise<void> {
    const guild = (await this.rest.get(Routes.guild(guildId))) as APIGuild;
    const { roles, botHighestPosition, permissions } = await this.fetchBotPermissions(guildId);
    this.assertPermission(
      permissions,
      PermissionFlagsBits.KickMembers,
      'Bot membutuhkan permission `Kick Members`.',
    );

    if (targetId === guild.owner_id) {
      throw new PermissionError('Owner server tidak dapat di-kick.');
    }

    const actor = await this.fetchMember(guildId, actorId);
    const target = await this.fetchMember(guildId, targetId);

    const rolePositions = new Map(roles.map((r) => [r.id, r.position]));
    const highestOf = (roleIds: string[]) =>
      roleIds.reduce((max, id) => Math.max(max, rolePositions.get(id) ?? 0), 0);

    const actorHighest = highestOf(actor.roles);
    const targetHighest = highestOf(target.roles);

    if (actorId !== guild.owner_id && actorHighest <= targetHighest) {
      throw new PermissionError(
        'Role Anda harus lebih tinggi daripada role target untuk melakukan kick.',
      );
    }
    if (botHighestPosition <= targetHighest) {
      throw new PermissionError(
        'Bot tidak dapat meng-kick member ini karena posisi role bot lebih rendah atau setara.',
      );
    }

    await this.rest.delete(Routes.guildMember(guildId, targetId), { reason });
  }

  async getGuildCounts(
    guildId: string,
    targetRoleId: string | null = null,
  ): Promise<GuildCountsSnapshot> {
    const [guild, roles, channels, members] = await Promise.all([
      this.rest.get(Routes.guild(guildId), {
        query: new URLSearchParams({ with_counts: 'true' }),
      }) as Promise<
        APIGuild & {
          approximate_member_count?: number;
          approximate_presence_count?: number;
        }
      >,
      this.rest.get(Routes.guildRoles(guildId)) as Promise<APIRole[]>,
      this.rest.get(Routes.guildChannels(guildId)) as Promise<APIChannel[]>,
      this.fetchGuildMembersSample(guildId),
    ]);

    const totalMembers = guild.approximate_member_count ?? members?.length ?? 0;
    const bots = members ? members.filter((m) => m.user?.bot).length : 0;
    const humans = Math.max(0, totalMembers - bots);
    const noRoleCount = members
      ? members.filter((m) => !m.user?.bot && m.roles.length === 0).length
      : 0;

    let targetRoleName: string | null = null;
    let roleMembersCount: number | null = null;
    if (targetRoleId) {
      const role = roles.find((r) => r.id === targetRoleId);
      if (!role) {
        throw new NotFoundError(`Role \`${targetRoleId}\` tidak ditemukan di server.`);
      }
      targetRoleName = role.name;
      roleMembersCount = members ? members.filter((m) => m.roles.includes(targetRoleId)).length : 0;
    }

    return {
      guildName: guild.name,
      totalMembers,
      humans,
      bots,
      onlineCount: guild.approximate_presence_count ?? 0,
      noRoleCount,
      roleMembersCount,
      targetRoleName,
      roleCount: roles.length,
      channelCount: channels.length,
      boostCount: guild.premium_subscription_count ?? 0,
      boostTier: guild.premium_tier,
    };
  }

  async getGuildRoles(
    guildId: string,
  ): Promise<Array<{ id: string; name: string; unicodeEmoji?: string | null }>> {
    const roles = (await this.rest.get(Routes.guildRoles(guildId))) as APIRole[];
    return roles.map((role) => ({
      id: role.id,
      name: role.name,
      unicodeEmoji: role.unicode_emoji ?? null,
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
    const { permissions } = await this.fetchBotPermissions(input.guildId);
    this.assertPermission(
      permissions,
      PermissionFlagsBits.ManageChannels,
      'Bot membutuhkan permission `Manage Channels` untuk membuat Server Stats.',
    );

    const lockedOverwrites = [
      {
        id: input.guildId,
        type: 0,
        allow: PermissionFlagsBits.ViewChannel.toString(),
        deny: PermissionFlagsBits.Connect.toString(),
      },
    ];

    const categoryName = formatFixedCategoryName('SERVER STATS');
    const category = (await this.rest.post(Routes.guildChannels(input.guildId), {
      body: {
        name: categoryName,
        type: ChannelType.GuildCategory,
        permission_overwrites: lockedOverwrites,
      },
    })) as APIChannel;

    const channels: CreatedCustomStatChannel[] = [];
    for (const metric of input.metrics) {
      const displayName = buildStatChannelDisplayName(metric, counts);
      const created = (await this.rest.post(Routes.guildChannels(input.guildId), {
        body: {
          name: displayName,
          type: ChannelType.GuildVoice,
          parent_id: category.id,
          permission_overwrites: lockedOverwrites,
        },
      })) as APIChannel;
      channels.push({ metric, channelId: created.id, name: created.name ?? displayName });
    }

    return {
      categoryId: category.id,
      categoryName: category.name ?? categoryName,
      channels,
      counts,
    };
  }

  private async fetchGuildMembersSample(guildId: string): Promise<APIGuildMember[] | null> {
    const collected: APIGuildMember[] = [];
    let after = '0';

    for (let page = 0; page < 5; page++) {
      const batch = (await this.rest
        .get(Routes.guildMembers(guildId), {
          query: new URLSearchParams({ limit: '1000', after }),
        })
        .catch(() => null)) as APIGuildMember[] | null;

      if (!batch) {
        return page === 0 ? null : collected;
      }
      collected.push(...batch);
      if (batch.length < 1000) break;
      const lastId = batch[batch.length - 1]?.user?.id;
      if (!lastId) break;
      after = lastId;
    }

    return collected;
  }

  async updateStatsChannelName(_guildId: string, channelId: string, name: string): Promise<void> {
    await this.rest.patch(Routes.channel(channelId), { body: { name } }).catch(() => undefined);
  }

  async getGuildStructureContext(guildId: string): Promise<GuildStructureContext> {
    const [guild, rawRoles, rawChannels] = (await Promise.all([
      this.rest.get(Routes.guild(guildId)),
      this.rest.get(Routes.guildRoles(guildId)),
      this.rest.get(Routes.guildChannels(guildId)),
    ])) as [APIGuild, APIRole[], APIChannel[]];

    const roles = rawRoles
      .filter((r) => !r.managed)
      .sort((a, b) => b.position - a.position)
      .slice(0, 40)
      .map((r) => ({ id: r.id, name: r.name, position: r.position }));

    const categories = rawChannels
      .filter((c) => c.type === ChannelType.GuildCategory)
      .slice(0, 30)
      .map((c) => {
        const overwrites =
          'permission_overwrites' in c && Array.isArray(c.permission_overwrites)
            ? c.permission_overwrites
                .filter((ow) => ow.type === 0)
                .map((ow) => ({
                  roleId: ow.id,
                  allow: this.bitmaskToFlags(ow.allow),
                  deny: this.bitmaskToFlags(ow.deny),
                }))
            : [];
        return {
          id: c.id,
          name: c.name ?? 'Category',
          ...(overwrites.length > 0 ? { overwrites } : {}),
        };
      });

    const channels = rawChannels
      .filter((c) => c.type !== ChannelType.GuildCategory)
      .map((c) => ({
        id: c.id,
        name: c.name ?? 'channel',
        parentId: 'parent_id' in c ? (c.parent_id ?? null) : null,
      }));

    return {
      guildName: guild.name,
      everyoneRoleId: guildId,
      roles,
      categories,
      channels,
    };
  }

  async updateBotUsername(username: string): Promise<{ username: string }> {
    try {
      const updated = (await this.rest.patch(Routes.user('@me'), {
        body: { username },
      })) as APIUser;
      return { username: updated.username };
    } catch (error) {
      throw this.mapBotProfileError(error, 'username');
    }
  }

  async updateBotNickname(
    guildId: string,
    nickname: string | null,
  ): Promise<{ nickname: string | null }> {
    const { permissions } = await this.fetchBotPermissions(guildId);
    const hasNicknamePerm =
      (permissions & PermissionFlagsBits.Administrator) !== 0n ||
      (permissions & PermissionFlagsBits.ChangeNickname) !== 0n ||
      (permissions & PermissionFlagsBits.ManageNicknames) !== 0n;

    if (!hasNicknamePerm) {
      throw new PermissionError(
        'Bot membutuhkan permission `Change Nickname` untuk mengubah nickname di server ini.',
      );
    }

    const updated = (await this.rest.patch(Routes.guildMember(guildId, '@me'), {
      body: { nick: nickname },
    })) as APIGuildMember;
    return { nickname: updated.nick ?? null };
  }

  async updateBotAvatar(imageData: Uint8Array | null): Promise<{ avatarUrl: string }> {
    try {
      const updated = (await this.rest.patch(Routes.user('@me'), {
        body: { avatar: imageData ? detectImageDataUri(imageData) : null },
      })) as APIUser;
      return { avatarUrl: buildAvatarCdnUrl(updated) };
    } catch (error) {
      throw this.mapBotProfileError(error, 'avatar');
    }
  }

  async updateBotBanner(imageData: Uint8Array | null): Promise<{ bannerUrl: string | null }> {
    try {
      const updated = (await this.rest.patch(Routes.user('@me'), {
        body: { banner: imageData ? detectImageDataUri(imageData) : null },
      })) as APIUser;
      return { bannerUrl: buildBannerCdnUrl(updated) };
    } catch (error) {
      throw this.mapBotProfileError(error, 'banner');
    }
  }

  async updateBotPresence(_config: BotPresenceConfig): Promise<BotPresenceConfig> {
    throw new ValidationError(
      'Status online/aktivitas bot membutuhkan WebSocket Gateway 24/7 dan tidak didukung pada mode serverless HTTP Netlify.',
    );
  }

  private async fetchMember(guildId: string, userId: string): Promise<APIGuildMember> {
    const member = (await this.rest
      .get(Routes.guildMember(guildId, userId))
      .catch(() => null)) as APIGuildMember | null;
    if (!member) {
      throw new NotFoundError('Member tidak ditemukan di server ini.');
    }
    return member;
  }

  private async fetchBotPermissions(guildId: string): Promise<{
    roles: APIRole[];
    botMember: APIGuildMember;
    botHighestPosition: number;
    permissions: bigint;
  }> {
    const [roles, botMember] = (await Promise.all([
      this.rest.get(Routes.guildRoles(guildId)),
      this.rest.get(Routes.guildMember(guildId, this.clientId)),
    ])) as [APIRole[], APIGuildMember];

    const roleMap = new Map(roles.map((r) => [r.id, r]));
    const everyone = roleMap.get(guildId);
    let permissions = everyone ? BigInt(everyone.permissions) : 0n;
    let botHighestPosition = everyone?.position ?? 0;

    for (const roleId of botMember.roles) {
      const role = roleMap.get(roleId);
      if (!role) continue;
      permissions |= BigInt(role.permissions);
      if (role.position > botHighestPosition) {
        botHighestPosition = role.position;
      }
    }

    return { roles, botMember, botHighestPosition, permissions };
  }

  private assertPermission(permissions: bigint, required: bigint, message: string): void {
    const isAdmin = (permissions & PermissionFlagsBits.Administrator) !== 0n;
    if (!isAdmin && (permissions & required) !== required) {
      throw new PermissionError(message);
    }
  }

  private toPermissionBitmask(flagNames: string[]): string {
    const bits = PermissionFlagsBits as Record<string, bigint>;
    let mask = 0n;
    for (const name of flagNames) {
      const bit = bits[name];
      if (bit === undefined) {
        throw new ValidationError(`Permission \`${name}\` tidak valid di Discord.`);
      }
      mask |= bit;
    }
    return mask.toString();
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
}
