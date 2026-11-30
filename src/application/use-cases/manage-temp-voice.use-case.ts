import type { TempVoiceConfig } from '../../domain/entities/temp-voice.js';
import {
  PermissionError,
  ValidationError,
} from '../../domain/errors/domain-error.js';
import type { TempVoiceRepository } from '../../domain/repositories/temp-voice.repository.js';
import type {
  DiscordGateway,
  PermissionOverwriteSpec,
} from '../../domain/services/discord-gateway.js';
import {
  formatFixedCategoryName,
  formatFixedChannelName,
} from '../validation/channel-naming.js';
import { requireNonEmptyText } from '../validation/input-guards.js';

export type TempVoiceAction =
  | 'rename'
  | 'limit'
  | 'lock'
  | 'unlock'
  | 'visibility'
  | 'permit'
  | 'kick'
  | 'claim'
  | 'transfer'
  | 'info';

export interface SetupTempVoiceInput {
  guildId: string;
  everyoneRoleId: string;
  parentId: string | null;
  hubName: string | null;
  controlChannelId: string | null;
}

export interface TempVoiceControlInput {
  guildId: string;
  everyoneRoleId: string;
  actorId: string;
  action: TempVoiceAction;
  name?: string | null;
  limit?: number | null;
  targetUserId?: string | null;
}

const OWNER_VOICE_PERMS = ['ViewChannel', 'Connect', 'Speak', 'Stream', 'ManageChannels', 'MoveMembers'];
const PERMITTED_VOICE_PERMS = ['ViewChannel', 'Connect', 'Speak'];

function upsertOverwrite(
  overwrites: readonly PermissionOverwriteSpec[],
  targetId: string,
  targetType: 'role' | 'member',
  update: (current: PermissionOverwriteSpec) => PermissionOverwriteSpec,
): PermissionOverwriteSpec[] {
  const idx = overwrites.findIndex((ow) => ow.targetId === targetId);
  const base: PermissionOverwriteSpec =
    idx >= 0 ? { ...overwrites[idx]! } : { targetId, targetType, allow: [], deny: [] };
  const next = update({
    targetId: base.targetId,
    targetType: base.targetType,
    allow: [...base.allow],
    deny: [...base.deny],
  });
  const copy = [...overwrites];
  if (idx >= 0) {
    copy[idx] = next;
  } else {
    copy.push(next);
  }
  return copy;
}

function addFlags(flags: readonly string[], additions: readonly string[]): string[] {
  return [...new Set([...flags, ...additions])];
}

function removeFlags(flags: readonly string[], removals: readonly string[]): string[] {
  const drop = new Set(removals);
  return flags.filter((f) => !drop.has(f));
}

export class ManageTempVoiceUseCase {
  constructor(
    private readonly tempVoiceRepo: TempVoiceRepository,
    private readonly gateway: DiscordGateway,
  ) {}

  async setupVoiceChannels(input: SetupTempVoiceInput): Promise<{
    categoryId: string;
    hubChannelId: string;
    hubName: string;
    controlChannelId: string;
  }> {
    let categoryId = input.parentId;
    if (!categoryId) {
      const cat = await this.gateway.createChannel({
        guildId: input.guildId,
        name: formatFixedCategoryName('TEMP VOICE'),
        kind: 'category',
        parentId: null,
        topic: null,
        overwrites: [],
      });
      categoryId = cat.channelId;
    }

    const hubName = formatFixedChannelName(input.hubName?.trim() || 'join to create', '➕', 'voice');
    const hub = await this.gateway.createChannel({
      guildId: input.guildId,
      name: hubName,
      kind: 'voice',
      parentId: categoryId,
      topic: null,
      overwrites: [],
    });

    let controlChannelId = input.controlChannelId;
    if (!controlChannelId) {
      const control = await this.gateway.createChannel({
        guildId: input.guildId,
        name: formatFixedChannelName('voice control', '🎛️', 'text'),
        kind: 'text',
        parentId: categoryId,
        topic: 'Panel kontrol Temp Voice — klik tombol di bawah saat berada di voice room.',
        overwrites: [
          {
            targetId: input.everyoneRoleId,
            targetType: 'role',
            allow: ['ViewChannel', 'ReadMessageHistory'],
            deny: ['SendMessages', 'AddReactions', 'CreatePublicThreads', 'CreatePrivateThreads'],
          },
        ],
      });
      controlChannelId = control.channelId;
    }

    return {
      categoryId,
      hubChannelId: hub.channelId,
      hubName: hub.name,
      controlChannelId,
    };
  }

  async saveConfig(config: TempVoiceConfig): Promise<void> {
    await this.tempVoiceRepo.upsertConfig(config);
  }

  async getConfig(guildId: string): Promise<TempVoiceConfig | null> {
    return this.tempVoiceRepo.getConfigByGuildId(guildId);
  }

  async handleMemberJoinedHub(params: {
    guildId: string;
    userId: string;
    displayName: string;
  }): Promise<string | null> {
    const config = await this.tempVoiceRepo.getConfigByGuildId(params.guildId);
    if (!config) return null;

    const roomName = formatFixedChannelName(params.displayName || 'voice room', '🔊', 'voice');
    const created = await this.gateway.createChannel({
      guildId: params.guildId,
      name: roomName,
      kind: 'voice',
      parentId: config.categoryId,
      topic: null,
      overwrites: [
        {
          targetId: params.userId,
          targetType: 'member',
          allow: OWNER_VOICE_PERMS,
          deny: [],
        },
      ],
    });

    await this.tempVoiceRepo.createRoom({
      channelId: created.channelId,
      guildId: params.guildId,
      ownerId: params.userId,
    });

    try {
      await this.gateway.moveVoiceMember(params.guildId, params.userId, created.channelId);
    } catch {
      await this.cleanupRoomSafely(params.guildId, created.channelId);
      return null;
    }

    return created.channelId;
  }

  async cleanupRoomIfManaged(guildId: string, channelId: string): Promise<boolean> {
    const room = await this.tempVoiceRepo.getRoomByChannelId(channelId);
    if (!room) return false;
    await this.cleanupRoomSafely(guildId, channelId);
    return true;
  }

  async executeControl(input: TempVoiceControlInput): Promise<{ title: string; summary: string }> {
    const activeChannelId = await this.gateway.getUserVoiceChannelId(input.guildId, input.actorId);
    if (!activeChannelId) {
      throw new ValidationError(
        'Masuk terlebih dahulu ke temp voice channel sebelum menekan tombol kontrol ini.',
      );
    }

    const room = await this.tempVoiceRepo.getRoomByChannelId(activeChannelId);
    if (!room) {
      throw new ValidationError(
        'Voice channel Anda saat ini bukan temp voice room yang dikelola bot.',
      );
    }

    const channel = await this.gateway.getChannelSummary(input.guildId, room.channelId);
    const overwrites = channel.overwrites ?? [];
    const everyoneOw = overwrites.find((ow) => ow.targetId === input.everyoneRoleId);

    if (input.action === 'info') {
      const isLocked = everyoneOw?.deny.includes('Connect') ?? false;
      const isHidden = everyoneOw?.deny.includes('ViewChannel') ?? false;
      const limitLabel =
        channel.userLimit && channel.userLimit > 0 ? `${channel.userLimit} member` : 'Unlimited';
      return {
        title: 'Voice Room Status',
        summary: [
          `**Channel:** <#${room.channelId}> (\`${channel.name}\`)`,
          `**Owner:** <@${room.ownerId}>`,
          `**Limit:** \`${limitLabel}\``,
          `**Lock:** ${isLocked ? 'Terkunci' : 'Terbuka'} · **Visibility:** ${isHidden ? 'Tersembunyi' : 'Terlihat'}`,
        ].join('\n'),
      };
    }

    if (input.action === 'claim') {
      if (room.ownerId === input.actorId) {
        return {
          title: 'Room Ownership',
          summary: `Anda sudah menjadi pemilik room <#${room.channelId}>.`,
        };
      }
      const ownerVoiceId = await this.gateway.getUserVoiceChannelId(input.guildId, room.ownerId);
      if (ownerVoiceId === room.channelId) {
        throw new ValidationError(
          `Pemilik saat ini (<@${room.ownerId}>) masih aktif di dalam <#${room.channelId}>.`,
        );
      }

      const nextOverwrites = upsertOverwrite(overwrites, input.actorId, 'member', (ow) => ({
        ...ow,
        allow: addFlags(ow.allow, OWNER_VOICE_PERMS),
        deny: removeFlags(ow.deny, ['ViewChannel', 'Connect']),
      }));
      await this.gateway.editChannel({
        guildId: input.guildId,
        channelId: room.channelId,
        overwrites: nextOverwrites,
      });
      await this.tempVoiceRepo.updateRoomOwner(room.channelId, input.actorId);
      return {
        title: 'Room Claimed',
        summary: `Kepemilikan <#${room.channelId}> berhasil diambil alih oleh <@${input.actorId}>.`,
      };
    }

    if (room.ownerId !== input.actorId) {
      throw new PermissionError(
        `Hanya pemilik room (<@${room.ownerId}>) yang dapat mengubah pengaturan ini. Klik **Claim** jika pemilik sudah keluar.`,
      );
    }

    if (input.action === 'rename') {
      const nextName = formatFixedChannelName(
        requireNonEmptyText(input.name ?? '', 'Nama voice channel', 90),
        '🔊',
        'voice',
      );
      await this.gateway.editChannel({
        guildId: input.guildId,
        channelId: room.channelId,
        name: nextName,
      });
      return {
        title: 'Room Renamed',
        summary: `Nama room diubah menjadi <#${room.channelId}> (\`${nextName}\`).`,
      };
    }

    if (input.action === 'limit') {
      const limit = input.limit ?? -1;
      if (!Number.isInteger(limit) || limit < 0 || limit > 99) {
        throw new ValidationError('Batas user harus angka antara `0` (Unlimited) hingga `99`.');
      }
      await this.gateway.editChannel({
        guildId: input.guildId,
        channelId: room.channelId,
        userLimit: limit,
      });
      return {
        title: 'User Limit Updated',
        summary:
          limit === 0
            ? `Batas member <#${room.channelId}> diatur ke **Unlimited**.`
            : `Batas member <#${room.channelId}> diatur ke maksimal **${limit} member**.`,
      };
    }

    if (input.action === 'lock' || input.action === 'unlock') {
      const locking = input.action === 'lock';
      let nextOverwrites = upsertOverwrite(overwrites, input.everyoneRoleId, 'role', (ow) => ({
        ...ow,
        allow: locking ? removeFlags(ow.allow, ['Connect']) : ow.allow,
        deny: locking ? addFlags(ow.deny, ['Connect']) : removeFlags(ow.deny, ['Connect']),
      }));
      nextOverwrites = upsertOverwrite(nextOverwrites, room.ownerId, 'member', (ow) => ({
        ...ow,
        allow: addFlags(ow.allow, OWNER_VOICE_PERMS),
        deny: [],
      }));
      await this.gateway.editChannel({
        guildId: input.guildId,
        channelId: room.channelId,
        overwrites: nextOverwrites,
      });
      return {
        title: locking ? 'Room Locked' : 'Room Unlocked',
        summary: locking
          ? `<#${room.channelId}> dikunci — hanya member yang di-Permit yang bisa bergabung.`
          : `<#${room.channelId}> dibuka kembali untuk member lain.`,
      };
    }

    if (input.action === 'visibility') {
      const currentlyHidden = everyoneOw?.deny.includes('ViewChannel') ?? false;
      const nextHidden = !currentlyHidden;
      let nextOverwrites = upsertOverwrite(overwrites, input.everyoneRoleId, 'role', (ow) => ({
        ...ow,
        allow: nextHidden ? removeFlags(ow.allow, ['ViewChannel']) : ow.allow,
        deny: nextHidden
          ? addFlags(ow.deny, ['ViewChannel'])
          : removeFlags(ow.deny, ['ViewChannel']),
      }));
      nextOverwrites = upsertOverwrite(nextOverwrites, room.ownerId, 'member', (ow) => ({
        ...ow,
        allow: addFlags(ow.allow, OWNER_VOICE_PERMS),
        deny: [],
      }));
      await this.gateway.editChannel({
        guildId: input.guildId,
        channelId: room.channelId,
        overwrites: nextOverwrites,
      });
      return {
        title: nextHidden ? 'Room Hidden' : 'Room Visible',
        summary: nextHidden
          ? `<#${room.channelId}> disembunyikan dari member lain.`
          : `<#${room.channelId}> kini terlihat kembali oleh member.`,
      };
    }

    const targetUserId = input.targetUserId?.trim();
    if (!targetUserId) {
      throw new ValidationError('Pilih member tujuan terlebih dahulu.');
    }

    if (input.action === 'permit') {
      const nextOverwrites = upsertOverwrite(overwrites, targetUserId, 'member', (ow) => ({
        ...ow,
        allow: addFlags(ow.allow, PERMITTED_VOICE_PERMS),
        deny: removeFlags(ow.deny, ['ViewChannel', 'Connect']),
      }));
      await this.gateway.editChannel({
        guildId: input.guildId,
        channelId: room.channelId,
        overwrites: nextOverwrites,
      });
      return {
        title: 'Member Permitted',
        summary: `<@${targetUserId}> diberikan izin masuk ke <#${room.channelId}>.`,
      };
    }

    if (input.action === 'kick') {
      if (targetUserId === input.actorId) {
        throw new ValidationError('Anda tidak dapat mengeluarkan diri sendiri dari room Anda.');
      }
      const nextOverwrites = upsertOverwrite(overwrites, targetUserId, 'member', (ow) => ({
        ...ow,
        allow: removeFlags(ow.allow, ['Connect']),
        deny: addFlags(ow.deny, ['Connect']),
      }));
      await this.gateway.editChannel({
        guildId: input.guildId,
        channelId: room.channelId,
        overwrites: nextOverwrites,
      });
      const targetVoiceId = await this.gateway.getUserVoiceChannelId(input.guildId, targetUserId);
      if (targetVoiceId === room.channelId) {
        await this.gateway.moveVoiceMember(input.guildId, targetUserId, null).catch(() => undefined);
      }
      return {
        title: 'Member Removed & Blocked',
        summary: `<@${targetUserId}> dikeluarkan dan diblokir dari <#${room.channelId}>.`,
      };
    }

    if (targetUserId === input.actorId) {
      throw new ValidationError('Anda sudah menjadi pemilik room ini.');
    }
    const targetVoiceId = await this.gateway.getUserVoiceChannelId(input.guildId, targetUserId);
    if (targetVoiceId !== room.channelId) {
      throw new ValidationError(`<@${targetUserId}> harus berada di dalam <#${room.channelId}> untuk menerima kepemilikan.`);
    }
    const nextOverwrites = upsertOverwrite(overwrites, targetUserId, 'member', (ow) => ({
      ...ow,
      allow: addFlags(ow.allow, OWNER_VOICE_PERMS),
      deny: [],
    }));
    await this.gateway.editChannel({
      guildId: input.guildId,
      channelId: room.channelId,
      overwrites: nextOverwrites,
    });
    await this.tempVoiceRepo.updateRoomOwner(room.channelId, targetUserId);
    return {
      title: 'Ownership Transferred',
      summary: `Kepemilikan <#${room.channelId}> diserahkan ke <@${targetUserId}>.`,
    };
  }

  private async cleanupRoomSafely(guildId: string, channelId: string): Promise<void> {
    await this.gateway.deleteChannel(guildId, channelId).catch(() => undefined);
    await this.tempVoiceRepo.deleteRoom(channelId).catch(() => undefined);
  }
}
