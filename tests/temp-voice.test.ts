import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  type APIInteraction,
  ComponentType,
  InteractionResponseType,
  InteractionType,
  MessageFlags,
  PermissionFlagsBits,
  type REST,
} from 'discord.js';
import { ManageChannelsUseCase } from '../src/application/use-cases/manage-channels.use-case.js';
import { ManageTempVoiceUseCase } from '../src/application/use-cases/manage-temp-voice.use-case.js';
import type { TempVoiceConfig, TempVoiceRoom } from '../src/domain/entities/temp-voice.js';
import {
  PermissionError,
  ValidationError,
} from '../src/domain/errors/domain-error.js';
import type { TempVoiceRepository } from '../src/domain/repositories/temp-voice.repository.js';
import type {
  CreatedChannelResult,
  DiscordGateway,
  PermissionOverwriteSpec,
} from '../src/domain/services/discord-gateway.js';
import type { StructurePlanner } from '../src/domain/services/structure-planner.js';
import type { AppUseCases } from '../src/presentation/commands/command-types.js';
import {
  executeHttpInteraction,
  isEphemeralHttpInteraction,
  resolveInitialHttpAck,
  tryExecuteFastHttpInteraction,
} from '../src/presentation/http/discord-http-interactions.js';
import { GLYPHS, heading } from '../src/presentation/theme/bot-theme.js';

function createTempVoiceHarness() {
  const configs = new Map<string, TempVoiceConfig>();
  const rooms = new Map<string, TempVoiceRoom>();
  const voiceStates = new Map<string, string | null>();
  const channels = new Map<
    string,
    {
      channelId: string;
      name: string;
      kind: 'category' | 'text' | 'voice' | 'announcement' | 'forum';
      parentId: string | null;
      userLimit?: number;
      overwrites?: PermissionOverwriteSpec[];
    }
  >();
  let seq = 0;

  const repo: TempVoiceRepository = {
    async getConfigByGuildId(guildId) {
      return configs.get(guildId) ?? null;
    },
    async upsertConfig(config) {
      configs.set(config.guildId, { ...config });
    },
    async getRoomByChannelId(channelId) {
      return rooms.get(channelId) ?? null;
    },
    async createRoom(room) {
      rooms.set(room.channelId, { ...room });
    },
    async updateRoomOwner(channelId, ownerId) {
      const existing = rooms.get(channelId);
      if (existing) {
        rooms.set(channelId, { ...existing, ownerId });
      }
    },
    async deleteRoom(channelId) {
      rooms.delete(channelId);
    },
  };

  const gateway = {
    async createChannel(input: Parameters<DiscordGateway['createChannel']>[0]): Promise<CreatedChannelResult> {
      seq += 1;
      const channelId = `ch-${seq}`;
      const created = {
        channelId,
        name: input.name,
        kind: input.kind,
        parentId: input.parentId ?? null,
        userLimit: input.userLimit,
        overwrites: input.overwrites ?? [],
      };
      channels.set(channelId, created);
      return created;
    },
    async getChannelSummary(_guildId: string, channelId: string) {
      const ch = channels.get(channelId);
      if (!ch) throw new Error(`Channel missing: ${channelId}`);
      return {
        channelId: ch.channelId,
        name: ch.name,
        kind: ch.kind,
        parentId: ch.parentId,
        topic: null,
        userLimit: ch.userLimit,
        overwrites: ch.overwrites,
      };
    },
    async editChannel(input: Parameters<DiscordGateway['editChannel']>[0]) {
      const ch = channels.get(input.channelId);
      if (!ch) throw new Error(`Channel missing: ${input.channelId}`);
      if (input.name !== undefined) ch.name = input.name;
      if (input.parentId !== undefined) ch.parentId = input.parentId;
      if (input.userLimit !== undefined) ch.userLimit = input.userLimit;
      if (input.overwrites !== undefined) ch.overwrites = input.overwrites;
      return ch;
    },
    async deleteChannel(_guildId: string, channelId: string) {
      channels.delete(channelId);
    },
    async getUserVoiceChannelId(_guildId: string, userId: string) {
      return voiceStates.get(userId) ?? null;
    },
    async moveVoiceMember(_guildId: string, userId: string, channelId: string | null) {
      voiceStates.set(userId, channelId);
    },
    async getGuildStructureContext(guildId: string) {
      return {
        guildName: 'Test Guild',
        everyoneRoleId: guildId,
        roles: [],
        categories: [...channels.values()]
          .filter((ch) => ch.kind === 'category')
          .map((ch) => ({ id: ch.channelId, name: ch.name, overwrites: [] })),
      };
    },
  } as unknown as DiscordGateway;

  const planner: StructurePlanner = {
    async planRoles() {
      return [];
    },
    async planCategories() {
      return [
        {
          name: 'Voice Hangout',
          overwrites: [],
          channels: [
            {
              name: 'join to create',
              emoji: '➕',
              kind: 'voice',
              topic: null,
              tempVoiceRole: 'hub',
              overwrites: [],
            },
          ],
          reasoning: 'Kategori voice hangout dengan Join-to-Create siap dipakai.',
        },
      ];
    },
    async planChannels(_prompt, context) {
      return [
        {
          name: 'join to create',
          emoji: '➕',
          kind: 'voice',
          parentId: context.categories[0]?.id ?? null,
          topic: null,
          tempVoiceRole: 'hub',
          overwrites: [],
          reasoning: 'Channel voice hub Join-to-Create beserta panel kontrol.',
        },
      ];
    },
  };

  return {
    useCase: new ManageTempVoiceUseCase(repo, gateway),
    manageChannels: new ManageChannelsUseCase(gateway, planner),
    configs,
    rooms,
    channels,
    voiceStates,
  };
}

describe('ManageTempVoiceUseCase & HTTP Voice Control', () => {
  it('sets up Temp Voice channels, spawns room on hub join, and cleans up empty rooms', async () => {
    const { useCase, channels, rooms, voiceStates } = createTempVoiceHarness();

    const setup = await useCase.setupVoiceChannels({
      guildId: 'g1',
      everyoneRoleId: 'g1',
      parentId: null,
      hubName: null,
      controlChannelId: null,
    });
    await useCase.saveConfig({
      guildId: 'g1',
      hubChannelId: setup.hubChannelId,
      categoryId: setup.categoryId,
      interfaceChannelId: setup.controlChannelId,
      interfaceMessageId: 'msg-1',
    });

    assert.equal(channels.get(setup.categoryId)?.kind, 'category');
    assert.equal(channels.get(setup.hubChannelId)?.kind, 'voice');
    assert.equal(channels.get(setup.controlChannelId)?.kind, 'text');
    assert.ok(channels.get(setup.controlChannelId)?.overwrites?.[0]?.deny.includes('SendMessages'));

    const roomId = await useCase.handleMemberJoinedHub({
      guildId: 'g1',
      userId: 'u-owner',
      displayName: 'Dhif',
    });
    assert.ok(roomId);
    assert.equal(rooms.get(roomId)?.ownerId, 'u-owner');
    assert.equal(voiceStates.get('u-owner'), roomId);
    assert.equal(channels.get(roomId)?.parentId, setup.categoryId);

    const cleaned = await useCase.cleanupRoomIfManaged('g1', roomId);
    assert.equal(cleaned, true);
    assert.equal(channels.has(roomId), false);
    assert.equal(rooms.has(roomId), false);
  });

  it('enforces ownership and executes rename, limit, lock, visibility, permit, kick, transfer, and claim', async () => {
    const { useCase, channels, rooms, voiceStates } = createTempVoiceHarness();

    const setup = await useCase.setupVoiceChannels({
      guildId: 'g1',
      everyoneRoleId: 'g1',
      parentId: null,
      hubName: 'buat voice',
      controlChannelId: null,
    });
    await useCase.saveConfig({
      guildId: 'g1',
      hubChannelId: setup.hubChannelId,
      categoryId: setup.categoryId,
      interfaceChannelId: setup.controlChannelId,
      interfaceMessageId: 'msg-2',
    });

    const roomId = (await useCase.handleMemberJoinedHub({
      guildId: 'g1',
      userId: 'u1',
      displayName: 'Owner',
    }))!;
    voiceStates.set('u2', roomId);

    await assert.rejects(
      () =>
        useCase.executeControl({
          guildId: 'g1',
          everyoneRoleId: 'g1',
          actorId: 'u2',
          action: 'lock',
        }),
      PermissionError,
    );

    await useCase.executeControl({
      guildId: 'g1',
      everyoneRoleId: 'g1',
      actorId: 'u1',
      action: 'rename',
      name: 'Mabar Malam',
    });
    assert.ok(channels.get(roomId)?.name.includes('mabar・malam'));

    await assert.rejects(
      () =>
        useCase.executeControl({
          guildId: 'g1',
          everyoneRoleId: 'g1',
          actorId: 'u1',
          action: 'limit',
          limit: 120,
        }),
      ValidationError,
    );

    await useCase.executeControl({
      guildId: 'g1',
      everyoneRoleId: 'g1',
      actorId: 'u1',
      action: 'limit',
      limit: 5,
    });
    assert.equal(channels.get(roomId)?.userLimit, 5);

    await useCase.executeControl({
      guildId: 'g1',
      everyoneRoleId: 'g1',
      actorId: 'u1',
      action: 'lock',
    });
    assert.ok(
      channels
        .get(roomId)
        ?.overwrites?.find((ow) => ow.targetId === 'g1')
        ?.deny.includes('Connect'),
    );

    await useCase.executeControl({
      guildId: 'g1',
      everyoneRoleId: 'g1',
      actorId: 'u1',
      action: 'visibility',
    });
    assert.ok(
      channels
        .get(roomId)
        ?.overwrites?.find((ow) => ow.targetId === 'g1')
        ?.deny.includes('ViewChannel'),
    );

    await useCase.executeControl({
      guildId: 'g1',
      everyoneRoleId: 'g1',
      actorId: 'u1',
      action: 'permit',
      targetUserId: 'u3',
    });
    assert.ok(
      channels
        .get(roomId)
        ?.overwrites?.find((ow) => ow.targetId === 'u3')
        ?.allow.includes('Connect'),
    );

    await useCase.executeControl({
      guildId: 'g1',
      everyoneRoleId: 'g1',
      actorId: 'u1',
      action: 'kick',
      targetUserId: 'u2',
    });
    assert.equal(voiceStates.get('u2'), null);

    await assert.rejects(
      () =>
        useCase.executeControl({
          guildId: 'g1',
          everyoneRoleId: 'g1',
          actorId: 'u1',
          action: 'transfer',
          targetUserId: 'u2',
        }),
      ValidationError,
    );

    voiceStates.set('u3', roomId);
    await useCase.executeControl({
      guildId: 'g1',
      everyoneRoleId: 'g1',
      actorId: 'u1',
      action: 'transfer',
      targetUserId: 'u3',
    });
    assert.equal(rooms.get(roomId)?.ownerId, 'u3');

    await assert.rejects(
      () =>
        useCase.executeControl({
          guildId: 'g1',
          everyoneRoleId: 'g1',
          actorId: 'u1',
          action: 'claim',
        }),
      ValidationError,
    );

    voiceStates.set('u3', null);
    await useCase.executeControl({
      guildId: 'g1',
      everyoneRoleId: 'g1',
      actorId: 'u1',
      action: 'claim',
    });
    assert.equal(rooms.get(roomId)?.ownerId, 'u1');

    const info = await useCase.executeControl({
      guildId: 'g1',
      everyoneRoleId: 'g1',
      actorId: 'u1',
      action: 'info',
    });
    assert.equal(info.title, 'Voice Room Status');
    assert.ok(info.summary.includes('5 member'));
  });

  it('handles HTTP setup-voice, instant modal triggers, control buttons, and modal submissions', async () => {
    const { useCase, voiceStates, channels } = createTempVoiceHarness();
    const useCases = {
      manageTempVoice: useCase,
      accessPolicy: { allowedUserIds: new Set<string>() },
    } as unknown as AppUseCases;

    const rest = {
      async get() {
        return { id: 'g1', name: 'Test Guild', icon: null };
      },
      async post() {
        return { id: 'panel-msg-1' };
      },
    } as unknown as REST;

    const setupInteraction = {
      id: 'int-sv',
      token: 'tok-sv',
      version: 1,
      type: InteractionType.ApplicationCommand,
      guild_id: 'g1',
      member: {
        permissions: PermissionFlagsBits.ManageChannels.toString(),
        roles: [],
        user: { id: '100000000000000001', username: 'admin', discriminator: '0', avatar: null },
      },
      data: { id: 'cmd-sv', name: 'setup-voice', type: 1, options: [] },
    } as unknown as APIInteraction;

    assert.equal(isEphemeralHttpInteraction(setupInteraction), true);
    const pickerRes = await executeHttpInteraction(setupInteraction, { rest, useCases });
    assert.equal(pickerRes.embeds[0]?.title, heading(GLYPHS.anchor, 'Temp Voice Setup'));

    const selectCatBtn = {
      id: 'int-tv-sc',
      token: 'tok-tv-sc',
      version: 1,
      type: InteractionType.MessageComponent,
      guild_id: 'g1',
      member: {
        permissions: PermissionFlagsBits.ManageChannels.toString(),
        user: { id: '100000000000000001', username: 'admin', discriminator: '0', avatar: null },
      },
      data: {
        component_type: ComponentType.ChannelSelect,
        custom_id: 'tv:sc:100000000000000001',
        values: ['cat-custom'],
      },
    } as unknown as APIInteraction;
    assert.equal(resolveInitialHttpAck(selectCatBtn).type, InteractionResponseType.DeferredMessageUpdate);
    const fastPick = tryExecuteFastHttpInteraction(selectCatBtn, { allowedUserIds: new Set() });
    assert.equal(fastPick?.type, InteractionResponseType.UpdateMessage);

    const setupApplyBtn = {
      id: 'int-tv-sg',
      token: 'tok-tv-sg',
      version: 1,
      type: InteractionType.MessageComponent,
      guild_id: 'g1',
      member: {
        permissions: PermissionFlagsBits.ManageChannels.toString(),
        roles: [],
        user: { id: '100000000000000001', username: 'admin', discriminator: '0', avatar: null },
      },
      data: { component_type: ComponentType.Button, custom_id: 'tv:sg:100000000000000001:cat-custom' },
    } as unknown as APIInteraction;
    const setupRes = await executeHttpInteraction(setupApplyBtn, { rest, useCases });
    assert.equal(setupRes.embeds[0]?.title, heading(GLYPHS.spark, 'Temp Voice Ready'));

    const roomId = (await useCase.handleMemberJoinedHub({
      guildId: 'g1',
      userId: '100000000000000001',
      displayName: 'Dhif',
    }))!;
    voiceStates.set('100000000000000001', roomId);

    const renameBtn = {
      id: 'int-tv-rename',
      token: 'tok-tv-rename',
      version: 1,
      type: InteractionType.MessageComponent,
      guild_id: 'g1',
      member: {
        permissions: '0',
        user: { id: '100000000000000001', username: 'dhif', discriminator: '0', avatar: null },
      },
      data: { component_type: ComponentType.Button, custom_id: 'tv:rename' },
    } as unknown as APIInteraction;

    const directModal = tryExecuteFastHttpInteraction(renameBtn, { allowedUserIds: new Set() });
    assert.equal(directModal?.type, InteractionResponseType.Modal);
    assert.equal(directModal?.data.custom_id, 'tv:m:rename');

    const lockBtn = {
      id: 'int-tv-lock',
      token: 'tok-tv-lock',
      version: 1,
      type: InteractionType.MessageComponent,
      guild_id: 'g1',
      member: {
        permissions: '0',
        user: { id: '100000000000000001', username: 'dhif', discriminator: '0', avatar: null },
      },
      data: { component_type: ComponentType.Button, custom_id: 'tv:lock' },
    } as unknown as APIInteraction;

    const lockAck = resolveInitialHttpAck(lockBtn);
    assert.equal(lockAck.type, InteractionResponseType.DeferredChannelMessageWithSource);
    assert.equal(lockAck.data?.flags, MessageFlags.Ephemeral);
    const lockRes = await executeHttpInteraction(lockBtn, { rest, useCases });
    assert.equal(lockRes.embeds[0]?.title, heading(GLYPHS.spark, 'Room Locked'));

    const limitModal = {
      id: 'int-tv-limit',
      token: 'tok-tv-limit',
      version: 1,
      type: InteractionType.ModalSubmit,
      guild_id: 'g1',
      member: {
        permissions: '0',
        user: { id: '100000000000000001', username: 'dhif', discriminator: '0', avatar: null },
      },
      data: {
        custom_id: 'tv:m:limit',
        components: [
          {
            type: ComponentType.Label,
            component: { type: ComponentType.TextInput, custom_id: 'limit', value: '8' },
          },
        ],
      },
    } as unknown as APIInteraction;

    const limitRes = await executeHttpInteraction(limitModal, { rest, useCases });
    assert.equal(limitRes.embeds[0]?.title, heading(GLYPHS.spark, 'User Limit Updated'));
    assert.equal(channels.get(roomId)?.userLimit, 8);
  });

  it('creates Join-to-Create hub + control panel via AI /category and /channel into chosen category', async () => {
    const { useCase, manageChannels, configs, channels } = createTempVoiceHarness();
    const useCases = {
      manageTempVoice: useCase,
      manageChannels,
      accessPolicy: { allowedUserIds: new Set<string>() },
    } as unknown as AppUseCases;
    const postedPanels: string[] = [];
    const rest = {
      async get() {
        return { id: 'g1', name: 'Test Guild', icon: null };
      },
      async post(route: string) {
        postedPanels.push(route);
        return { id: `panel-${postedPanels.length}` };
      },
    } as unknown as REST;

    const aiCategoryModal = {
      id: 'int-ai-cat',
      token: 'tok-ai-cat',
      version: 1,
      type: InteractionType.ModalSubmit,
      guild_id: 'g1',
      member: {
        permissions: PermissionFlagsBits.ManageChannels.toString(),
        roles: [],
        user: { id: '100000000000000001', username: 'admin', discriminator: '0', avatar: null },
      },
      data: {
        custom_id: 'm:cat:m:c',
        components: [
          {
            type: ComponentType.Label,
            component: {
              type: ComponentType.TextInput,
              custom_id: 'deskripsi',
              value: 'buat kategori hangout dengan voice join to create',
            },
          },
        ],
      },
    } as unknown as APIInteraction;

    const catRes = await executeHttpInteraction(aiCategoryModal, { rest, useCases });
    assert.equal(catRes.embeds[0]?.title, heading(GLYPHS.check, 'Channels Created'));
    assert.equal(postedPanels.length, 1);
    const savedCatCfg = configs.get('g1');
    assert.ok(savedCatCfg?.hubChannelId);
    assert.ok(savedCatCfg?.categoryId);
    assert.ok(
      [...channels.values()].some(
        (ch) => ch.channelId === savedCatCfg.interfaceChannelId && ch.parentId === savedCatCfg.categoryId,
      ),
    );

    const targetCategoryId = savedCatCfg.categoryId!;
    const aiChannelModal = {
      id: 'int-ai-ch',
      token: 'tok-ai-ch',
      version: 1,
      type: InteractionType.ModalSubmit,
      guild_id: 'g1',
      member: {
        permissions: PermissionFlagsBits.ManageChannels.toString(),
        roles: [],
        user: { id: '100000000000000001', username: 'admin', discriminator: '0', avatar: null },
      },
      data: {
        custom_id: 'm:ch:m:c',
        components: [
          {
            type: ComponentType.Label,
            component: {
              type: ComponentType.TextInput,
              custom_id: 'deskripsi',
              value: 'buatkan voice join to create di kategori ini',
            },
          },
          {
            type: ComponentType.Label,
            component: {
              type: ComponentType.ChannelSelect,
              custom_id: 'category',
              values: [targetCategoryId],
            },
          },
        ],
      },
    } as unknown as APIInteraction;

    const chRes = await executeHttpInteraction(aiChannelModal, { rest, useCases });
    assert.equal(chRes.embeds[0]?.title, heading(GLYPHS.check, 'Channels Created'));
    assert.equal(postedPanels.length, 2);
    assert.equal(configs.get('g1')?.categoryId, targetCategoryId);
  });
});
