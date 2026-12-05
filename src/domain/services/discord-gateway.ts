import type { BotPresenceConfig } from '../entities/bot-profile.js';
import type {
  GuildStructureContext,
  RolePositionPlacement,
} from './structure-planner.js';

export type ChannelKind = 'category' | 'text' | 'voice' | 'announcement' | 'forum';

export interface PermissionOverwriteSpec {
  targetId: string;
  targetType: 'role' | 'member';
  allow: string[];
  deny: string[];
}

export interface CreateChannelInput {
  guildId: string;
  name: string;
  kind: ChannelKind;
  parentId: string | null;
  topic: string | null;
  userLimit?: number;
  overwrites: PermissionOverwriteSpec[];
}

export interface EditChannelInput {
  guildId: string;
  channelId: string;
  name?: string;
  parentId?: string | null;
  topic?: string | null;
  userLimit?: number;
  overwrites?: PermissionOverwriteSpec[];
}

export interface CreatedChannelResult {
  channelId: string;
  name: string;
  kind: ChannelKind;
  parentId: string | null;
  topic?: string | null;
  userLimit?: number;
  overwrites?: PermissionOverwriteSpec[];
}

export interface CreateRoleInput {
  guildId: string;
  name: string;
  permissions: string[];
  colorHex: number | null;
  hoist: boolean;
  mentionable: boolean;
  position?: RolePositionPlacement | number | null;
}

export interface EditRoleInput {
  guildId: string;
  roleId: string;
  name?: string;
  permissions?: string[];
  colorHex?: number | null;
  hoist?: boolean;
  mentionable?: boolean;
  position?: RolePositionPlacement | number | null;
}

export interface CreatedRoleResult {
  roleId: string;
  name: string;
  permissions: string[];
  colorHex: number | null;
  position?: number;
}

export type ServerStatMetric =
  | 'total_members'
  | 'humans'
  | 'bots'
  | 'online'
  | 'role_members'
  | 'no_role_members'
  | 'channels'
  | 'roles'
  | 'boosts';

export interface GuildCountsSnapshot {
  guildName: string;
  totalMembers: number;
  humans: number;
  bots: number;
  onlineCount: number;
  noRoleCount: number;
  roleMembersCount: number | null;
  targetRoleName: string | null;
  roleCount: number;
  channelCount: number;
  boostCount: number;
  boostTier: number;
}

export interface CreatedStatsChannels {
  categoryId: string;
  totalChannelId: string;
  humansChannelId: string;
  botsChannelId: string;
}

export interface CustomStatsChannelsInput {
  guildId: string;
  metrics: ServerStatMetric[];
  targetRoleId: string | null;
}

export interface CreatedCustomStatChannel {
  metric: ServerStatMetric;
  channelId: string;
  name: string;
}

export interface CreatedCustomStatsResult {
  categoryId: string;
  categoryName: string;
  channels: CreatedCustomStatChannel[];
  counts: GuildCountsSnapshot;
}

export type CleanupScope = 'all' | 'channels' | 'categories';

export interface CleanupChannelsInput {
  guildId: string;
  scope: CleanupScope;
  categoryId: string | null;
  keepChannelId: string | null;
}

export interface CleanupChannelsResult {
  deletedChannels: number;
  deletedCategories: number;
  skippedCount: number;
  keptCurrentChannel: boolean;
}

export interface CopyableMessageButton {
  customId: string;
  label: string;
  emoji: string;
}

export interface SendCopyableMessageInput {
  guildId: string;
  channelId: string;
  content: string;
  button: CopyableMessageButton;
}

export interface DiscordGateway {
  createChannel(input: CreateChannelInput): Promise<CreatedChannelResult>;
  getChannelSummary(guildId: string, channelId: string): Promise<CreatedChannelResult>;
  editChannel(input: EditChannelInput): Promise<CreatedChannelResult>;
  deleteChannel(guildId: string, channelId: string): Promise<void>;
  sendEveryoneNotification(channelId: string, content: string): Promise<void>;
  sendCopyableMessage(input: SendCopyableMessageInput): Promise<{ messageId: string }>;
  getUserVoiceChannelId(guildId: string, userId: string): Promise<string | null>;
  moveVoiceMember(guildId: string, userId: string, channelId: string | null): Promise<void>;
  cleanupChannels(input: CleanupChannelsInput): Promise<CleanupChannelsResult>;
  createRole(input: CreateRoleInput): Promise<CreatedRoleResult>;
  editRole(input: EditRoleInput): Promise<CreatedRoleResult>;
  deleteRole(guildId: string, roleId: string): Promise<void>;
  ensureBotControlRole(guildId: string): Promise<void>;
  assignRole(guildId: string, userId: string, roleId: string, reason: string): Promise<boolean>;
  removeRole(guildId: string, userId: string, roleId: string, reason: string): Promise<boolean>;
  toggleRole(guildId: string, userId: string, roleId: string, reason: string): Promise<'added' | 'removed'>;
  kickMember(guildId: string, actorId: string, targetId: string, reason: string): Promise<void>;
  ensureManageableRole(
    guildId: string,
    roleId: string,
  ): Promise<{
    roleId: string;
    name: string;
    permissions?: string[];
    colorHex?: number | null;
    hoist?: boolean;
    mentionable?: boolean;
  }>;
  getGuildCounts(guildId: string, targetRoleId?: string | null): Promise<GuildCountsSnapshot>;
  getGuildRoles(
    guildId: string,
  ): Promise<Array<{ id: string; name: string; unicodeEmoji?: string | null }>>;
  createStatsChannels(guildId: string, counts: GuildCountsSnapshot): Promise<CreatedStatsChannels>;
  createCustomStatsChannels(
    input: CustomStatsChannelsInput,
    counts: GuildCountsSnapshot,
  ): Promise<CreatedCustomStatsResult>;
  updateStatsChannelName(guildId: string, channelId: string, name: string): Promise<void>;
  getGuildStructureContext(guildId: string): Promise<GuildStructureContext>;
  updateBotUsername(username: string): Promise<{ username: string }>;
  updateBotNickname(guildId: string, nickname: string | null): Promise<{ nickname: string | null }>;
  updateBotAvatar(imageData: Uint8Array | null): Promise<{ avatarUrl: string }>;
  updateBotBanner(imageData: Uint8Array | null): Promise<{ bannerUrl: string | null }>;
  updateBotPresence(config: BotPresenceConfig): Promise<BotPresenceConfig>;
  syncMemberNickname(
    guildId: string,
    userId: string,
    computeNext: (
      currentDisplayName: string,
      memberRoleIds: string[],
      rolePositions: ReadonlyMap<string, number>,
    ) => string | null,
  ): Promise<boolean>;
}
