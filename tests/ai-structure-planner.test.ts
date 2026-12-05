import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ManageChannelsUseCase } from '../src/application/use-cases/manage-channels.use-case.js';
import { ManageRolesUseCase } from '../src/application/use-cases/manage-roles.use-case.js';
import {
  formatFixedChannelName,
  formatFixedRoleName,
} from '../src/application/validation/channel-naming.js';
import { sanitizePlannedOverwrites } from '../src/application/validation/permission-parser.js';
import { ValidationError } from '../src/domain/errors/domain-error.js';
import type { SelfRoleRepository } from '../src/domain/repositories/self-role.repository.js';
import type {
  CreateChannelInput,
  CreateRoleInput,
  DiscordGateway,
  EditChannelInput,
  EditRoleInput,
} from '../src/domain/services/discord-gateway.js';
import type { StructurePlanner } from '../src/domain/services/structure-planner.js';
import { FallbackStructurePlanner } from '../src/infrastructure/ai/fallback-structure-planner.js';
import { GeminiStructurePlanner } from '../src/infrastructure/ai/gemini-structure-planner.js';
import { GroqStructurePlanner } from '../src/infrastructure/ai/groq-structure-planner.js';

function createStubGateway(calls: {
  roles: CreateRoleInput[];
  channels: CreateChannelInput[];
  editedRoles?: EditRoleInput[];
  editedChannels?: EditChannelInput[];
  deletedChannels?: string[];
  deletedRoles?: string[];
}): DiscordGateway {
  return {
    async createChannel(input) {
      calls.channels.push(input);
      return {
        channelId: `ch-${calls.channels.length}`,
        name: input.name,
        kind: input.kind,
        parentId: input.parentId,
      };
    },
    async getChannelSummary(_guildId, channelId) {
      const isCat = channelId.startsWith('cat-');
      return {
        channelId,
        name: isCat ? '➜ │ ↳゛ 𝗢𝗟𝗗 𝗖𝗔𝗧 ˎˊ-' : '「💬」│general・chat',
        kind: isCat ? 'category' : 'text',
        parentId: isCat ? null : 'cat-1',
        topic: isCat ? null : 'Old topic',
        overwrites: isCat
          ? [
              { targetId: 'everyone-id', targetType: 'role', allow: [], deny: ['ViewChannel'] },
              { targetId: 'mod-id', targetType: 'role', allow: ['ViewChannel', 'SendMessages'], deny: [] },
            ]
          : [],
      };
    },
    async editChannel(input) {
      calls.editedChannels?.push(input);
      return {
        channelId: input.channelId,
        name: input.name ?? '「💬」│general・chat',
        kind: input.channelId.startsWith('cat-') ? 'category' : 'text',
        parentId:
          input.parentId === undefined ? 'cat-1' : input.parentId,
      };
    },
    async deleteChannel(_guildId, channelId) {
      calls.deletedChannels?.push(channelId);
    },
    async sendEveryoneNotification() {},
    async sendCopyableMessage() {
      return { messageId: 'message-1' };
    },
    async getUserVoiceChannelId() {
      return null;
    },
    async moveVoiceMember() {},
    async cleanupChannels() {
      return {
        deletedChannels: 3,
        deletedCategories: 1,
        skippedCount: 0,
        keptCurrentChannel: true,
      };
    },
    async createRole(input) {
      calls.roles.push(input);
      return {
        roleId: `role-${calls.roles.length}`,
        name: input.name,
        permissions: input.permissions,
        colorHex: input.colorHex,
      };
    },
    async editRole(input) {
      calls.editedRoles?.push(input);
      return {
        roleId: input.roleId,
        name: input.name ?? 'Test',
        permissions: input.permissions ?? [],
        colorHex: input.colorHex === undefined ? null : input.colorHex,
      };
    },
    async deleteRole(_guildId, roleId) {
      calls.deletedRoles?.push(roleId);
    },
    async ensureBotControlRole() {},
    async assignRole() {
      return true;
    },
    async removeRole() {
      return true;
    },
    async syncMemberNickname() {
      return false;
    },
    async toggleRole() {
      return 'added';
    },
    async kickMember() {},
    async ensureManageableRole(_g, roleId) {
      return { roleId, name: 'Test' };
    },
    async getGuildCounts() {
      return {
        guildName: 'Guild',
        totalMembers: 1,
        humans: 1,
        bots: 0,
        onlineCount: 1,
        noRoleCount: 0,
        roleMembersCount: null,
        targetRoleName: null,
        roleCount: 1,
        channelCount: 1,
        boostCount: 0,
        boostTier: 0,
      };
    },
    async getGuildRoles() {
      return [
        { id: 'everyone-id', name: '@everyone' },
        { id: 'mod-id', name: 'Moderator' },
      ];
    },
    async createStatsChannels() {
      return {
        categoryId: 'c1',
        totalChannelId: 't1',
        humansChannelId: 'h1',
        botsChannelId: 'b1',
      };
    },
    async createCustomStatsChannels(input, counts) {
      return {
        categoryId: 'c1',
        categoryName: '➜ │ ↳゛ 𝗦𝗘𝗥𝗩𝗘𝗥 𝗦𝗧𝗔𝗧𝗦 ˎˊ-',
        channels: input.metrics.map((metric, idx) => ({
          metric,
          channelId: `stat-${idx}`,
          name: `${metric}`,
        })),
        counts,
      };
    },
    async updateStatsChannelName() {},
    async getGuildStructureContext() {
      return {
        guildName: 'Test Guild',
        everyoneRoleId: 'everyone-id',
        roles: [
          { id: 'everyone-id', name: '@everyone' },
          { id: 'mod-id', name: 'Moderator' },
        ],
        categories: [{ id: 'cat-1', name: '◈ 𝗦𝗧𝗔𝗙𝗙' }],
      };
    },
    async updateBotUsername(username) {
      return { username };
    },
    async updateBotNickname(_guildId, nickname) {
      return { nickname };
    },
    async updateBotAvatar() {
      return { avatarUrl: 'https://cdn.discordapp.com/avatars/bot/hash.png' };
    },
    async updateBotBanner() {
      return { bannerUrl: null };
    },
    async updateBotPresence(config) {
      return config;
    },
  };
}

const dummySelfRoleRepo: SelfRoleRepository = {
  async savePanel() {},
  async getPanelByMessageId() {
    return null;
  },
};

describe('AI structure planner and prompt use cases', () => {
  it('filters unknown role IDs from AI overwrites and validates flags', () => {
    const validRoles = new Set(['everyone-id', 'mod-id']);
    const result = sanitizePlannedOverwrites(
      [
        { roleId: 'unknown-role', allow: ['ViewChannel'], deny: [] },
        { roleId: 'everyone-id', allow: [], deny: ['ViewChannel'] },
        { roleId: 'mod-id', allow: ['ViewChannel', 'SendMessages'], deny: ['SendMessages'] },
      ],
      validRoles,
    );

    assert.equal(result.length, 2);
    assert.equal(result[0]?.targetId, 'everyone-id');
    assert.deepEqual(result[0]?.deny, ['ViewChannel']);
    assert.deepEqual(result[1]?.allow, ['ViewChannel', 'SendMessages']);
    assert.deepEqual(result[1]?.deny, []);
  });

  it('creates multiple aesthetic roles from one prompt', async () => {
    const calls: { roles: CreateRoleInput[]; channels: CreateChannelInput[] } = {
      roles: [],
      channels: [],
    };
    const planner: StructurePlanner = {
      async planRoles() {
        return [
          {
            name: '◈ 𝗢𝘄𝗻𝗲𝗿',
            permissions: ['Administrator'],
            colorHex: '#F59E0B',
            hoist: true,
            mentionable: false,
            reasoning: 'Role Owner dengan akses penuh Administrator.',
          },
          {
            name: '✦ 𝗖𝗼-𝗢𝘄𝗻𝗲𝗿',
            permissions: ['Administrator'],
            colorHex: '#FB923C',
            hoist: true,
            mentionable: false,
            reasoning: 'Role Co-Owner dengan akses penuh pendamping Owner.',
          },
        ];
      },
      async planCategories() {
        throw new Error('unused');
      },
      async planChannels() {
        throw new Error('unused');
      },
    };

    const useCase = new ManageRolesUseCase(createStubGateway(calls), dummySelfRoleRepo, planner);
    const outcome = await useCase.createRoles({
      guildId: 'g1',
      descriptionPrompt: 'tolong buatkan role untuk owner dan co owner dengan permission full akses',
      name: null,
      permissionsRaw: null,
      colorRaw: null,
      hoist: null,
      mentionable: null,
    });

    assert.equal(outcome.roles.length, 2);
    assert.equal(outcome.roles[0]?.name, '👑│owner');
    assert.equal(outcome.roles[1]?.name, '⚡│co owner');
    assert.deepEqual(outcome.roles[0]?.permissions, ['Administrator']);
    assert.deepEqual(outcome.roles[1]?.permissions, ['Administrator']);
  });

  it('creates a channel from AI prompt matching existing category', async () => {
    const calls: { roles: CreateRoleInput[]; channels: CreateChannelInput[] } = {
      roles: [],
      channels: [],
    };
    const planner: StructurePlanner = {
      async planRoles() {
        throw new Error('unused');
      },
      async planCategories() {
        throw new Error('unused');
      },
      async planChannels() {
        return [
          {
            name: '◈・staff-lounge',
            kind: 'text',
            parentId: 'cat-1',
            topic: 'Ruang koordinasi staff',
            overwrites: [
              { roleId: 'everyone-id', allow: [], deny: ['ViewChannel'] },
              { roleId: 'mod-id', allow: ['ViewChannel', 'SendMessages'], deny: [] },
            ],
            reasoning: 'Channel text private di category Staff.',
          },
        ];
      },
    };

    const useCase = new ManageChannelsUseCase(createStubGateway(calls), planner);
    const outcome = await useCase.create({
      guildId: 'g1',
      everyoneRoleId: 'everyone-id',
      descriptionPrompt: 'buatkan channel text khusus moderator di category staff',
      name: null,
      kind: null,
      isCategory: false,
      parentId: null,
      topic: null,
      preset: null,
      targetRoleId: null,
      allowRaw: null,
      denyRaw: null,
    });

    assert.equal(outcome.channels[0]?.parentId, 'cat-1');
    assert.equal(outcome.channels[0]?.name, '「🛡️」│staff・lounge');
    assert.equal(calls.channels[0]?.overwrites.length, 2);

    const noCategoryOutcome = await useCase.create({
      guildId: 'g1',
      everyoneRoleId: 'everyone-id',
      descriptionPrompt: 'tolong buatkan channel text untuk pengumuman server',
      name: null,
      kind: null,
      isCategory: false,
      parentId: null,
      topic: null,
      preset: null,
      targetRoleId: null,
      allowRaw: null,
      denyRaw: null,
    });

    assert.equal(noCategoryOutcome.channels[0]?.parentId, null);
  });

  it('creates category with child channels only when prompt mentions channel keywords', async () => {
    const calls: { roles: CreateRoleInput[]; channels: CreateChannelInput[] } = {
      roles: [],
      channels: [],
    };
    const planner: StructurePlanner = {
      async planRoles() {
        throw new Error('unused');
      },
      async planCategories() {
        return [
          {
            name: '◈ 𝗖𝗔𝗧𝗘𝗚𝗢𝗥𝗬 𝗕',
            overwrites: [{ roleId: 'everyone-id', allow: ['ViewChannel'], deny: [] }],
            channels: [
              { name: '◈・channel-a', emoji: '💬', kind: 'text', topic: null, overwrites: [] },
              { name: '◈・channel-b', emoji: '📝', kind: 'text', topic: null, overwrites: [] },
              { name: '🔊 Voice C', emoji: '🔊', kind: 'voice', topic: null, overwrites: [] },
            ],
            reasoning: 'Category B beserta channel A, B, dan Voice C.',
          },
        ];
      },
      async planChannels() {
        throw new Error('unused');
      },
    };

    const useCase = new ManageChannelsUseCase(createStubGateway(calls), planner);
    const withChannels = await useCase.create({
      guildId: 'g1',
      everyoneRoleId: 'everyone-id',
      descriptionPrompt: 'tolong buatkan category B dengan berisikan channel A, B, dan voice C',
      name: null,
      kind: 'category',
      isCategory: true,
      parentId: null,
      topic: null,
      preset: null,
      targetRoleId: null,
      allowRaw: null,
      denyRaw: null,
    });

    assert.equal(withChannels.channels.length, 4);
    assert.equal(withChannels.channels[0]?.kind, 'category');
    assert.equal(withChannels.channels[0]?.name, '➜ │ ↳゛ 𝗖𝗔𝗧𝗘𝗚𝗢𝗥𝗬 𝗕 ˎˊ-');
    assert.equal(withChannels.channels[1]?.parentId, withChannels.channels[0]?.channelId);
    assert.equal(withChannels.channels[1]?.name, '「💬」│channel・a');
    assert.equal(withChannels.channels[3]?.kind, 'voice');
    assert.equal(withChannels.channels[3]?.name, '「🔊」│voice・c');
    assert.equal(withChannels.channels[3]?.parentId, withChannels.channels[0]?.channelId);
    assert.deepEqual(calls.channels[1]?.overwrites, calls.channels[0]?.overwrites);
    assert.deepEqual(calls.channels[2]?.overwrites, calls.channels[0]?.overwrites);
    assert.deepEqual(calls.channels[3]?.overwrites, calls.channels[0]?.overwrites);

    const manualChannel = await useCase.create({
      guildId: 'g1',
      everyoneRoleId: 'everyone-id',
      descriptionPrompt: null,
      name: 'take role',
      kind: 'text',
      isCategory: false,
      parentId: null,
      topic: null,
      preset: null,
      targetRoleId: null,
      allowRaw: null,
      denyRaw: null,
    });
    assert.equal(manualChannel.channels[0]?.name, '「🛡️」│take・role');

    const categoryOnly = await useCase.create({
      guildId: 'g1',
      everyoneRoleId: 'everyone-id',
      descriptionPrompt: 'tolong buatkan category private untuk admin',
      name: null,
      kind: 'category',
      isCategory: true,
      parentId: null,
      topic: null,
      preset: null,
      targetRoleId: null,
      allowRaw: null,
      denyRaw: null,
    });

    assert.equal(categoryOnly.channels.length, 1);
    assert.equal(categoryOnly.channels[0]?.kind, 'category');
  });

  it('requires confirm=true before running server channel cleanup', async () => {
    const calls: { roles: CreateRoleInput[]; channels: CreateChannelInput[] } = {
      roles: [],
      channels: [],
    };
    const dummyPlanner: StructurePlanner = {
      async planRoles() {
        return [];
      },
      async planCategories() {
        return [];
      },
      async planChannels() {
        return [];
      },
    };

    const useCase = new ManageChannelsUseCase(createStubGateway(calls), dummyPlanner);
    await assert.rejects(
      () =>
        useCase.cleanup({
          guildId: 'g1',
          scope: 'all',
          categoryId: null,
          currentChannelId: 'ch-1',
          keepCurrent: true,
          confirm: false,
        }),
      (err) => err instanceof ValidationError,
    );

    const outcome = await useCase.cleanup({
      guildId: 'g1',
      scope: 'all',
      categoryId: null,
      currentChannelId: 'ch-1',
      keepCurrent: true,
      confirm: true,
    });
    assert.equal(outcome.deletedChannels, 3);
    assert.equal(outcome.deletedCategories, 1);
    assert.equal(outcome.keptCurrentChannel, true);
  });

  it('parses both array and items-wrapped Groq JSON and rejects empty/missing names', async () => {
    const noKeyPlanner = new GroqStructurePlanner(null);
    await assert.rejects(
      () =>
        noKeyPlanner.planRoles('buat role owner', {
          guildName: 'G',
          everyoneRoleId: 'e1',
          roles: [],
          categories: [],
        }),
      (err) => err instanceof ValidationError,
    );

    const arrayFetch = (async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify([
                  {
                    name: '◈ 𝗢𝘄𝗻𝗲𝗿',
                    permissions: ['ADMINISTRATOR'],
                    colorHex: '#F59E0B',
                    hoist: true,
                    mentionable: false,
                    reasoning: 'Owner access.',
                  },
                  {
                    name: '✦ 𝗖𝗼-𝗢𝘄𝗻𝗲𝗿',
                    permissions: ['Administrator'],
                    colorHex: '#FB923C',
                    hoist: true,
                    mentionable: false,
                    reasoning: 'Co-Owner access.',
                  },
                ]),
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )) as unknown as typeof fetch;

    const planner = new GroqStructurePlanner('gsk_test', 'openai/gpt-oss-120b', arrayFetch);
    const planned = await planner.planRoles('owner dan co owner', {
      guildName: 'G',
      everyoneRoleId: 'e1',
      roles: [],
      categories: [],
    });

    assert.equal(planned.length, 2);
    assert.equal(planned[0]?.name, '◈ 𝗢𝘄𝗻𝗲𝗿');
    assert.equal(planned[1]?.name, '✦ 𝗖𝗼-𝗢𝘄𝗻𝗲𝗿');
  });

  it('falls back to another available model when primary Groq model is blocked', async () => {
    const calledModels: string[] = [];
    const mockFetch = (async (_url: string, init?: RequestInit) => {
      const payload = JSON.parse(String(init?.body)) as { model: string };
      calledModels.push(payload.model);

      if (calledModels.length === 1) {
        return new Response(
          JSON.stringify({ error: { message: 'Model is blocked for your organization.' } }),
          { status: 403, headers: { 'Content-Type': 'application/json' } },
        );
      }

      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  items: [
                    {
                      name: '◈ 𝗢𝘄𝗻𝗲𝗿',
                      permissions: ['Administrator'],
                      colorHex: '#F59E0B',
                      hoist: true,
                      mentionable: false,
                      reasoning: 'Fallback success.',
                    },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as unknown as typeof fetch;

    const planner = new GroqStructurePlanner('gsk_test', 'llama-3.3-70b-versatile', mockFetch);
    const planned = await planner.planRoles('role owner full akses', {
      guildName: 'G',
      everyoneRoleId: 'e1',
      roles: [],
      categories: [],
    });

    assert.deepEqual(calledModels, ['llama-3.3-70b-versatile', 'openai/gpt-oss-20b']);
    assert.equal(planned[0]?.name, '◈ 𝗢𝘄𝗻𝗲𝗿');
  });

  it('parses Gemini response and falls back from Groq failure to Gemini backup', async () => {
    const groqFailFetch = (async () =>
      new Response(
        JSON.stringify({ error: { message: 'Groq rate limit reached' } }),
        { status: 429, headers: { 'Content-Type': 'application/json' } },
      )) as unknown as typeof fetch;

    const geminiOkFetch = (async () =>
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      items: [
                        {
                          name: '◈ 𝗢𝘄𝗻𝗲𝗿',
                          permissions: ['Administrator'],
                          colorHex: '#F59E0B',
                          hoist: true,
                          mentionable: false,
                          reasoning: 'Backup Gemini aktif.',
                        },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )) as unknown as typeof fetch;

    const planner = new FallbackStructurePlanner([
      new GroqStructurePlanner('gsk_test', 'openai/gpt-oss-120b', groqFailFetch),
      new GeminiStructurePlanner('AIza_test', 'gemini-2.5-flash', geminiOkFetch),
    ]);

    const planned = await planner.planRoles('role owner', {
      guildName: 'G',
      everyoneRoleId: 'e1',
      roles: [],
      categories: [],
    });

    assert.equal(planned.length, 1);
    assert.equal(planned[0]?.name, '◈ 𝗢𝘄𝗻𝗲𝗿');
    assert.equal(planned[0]?.reasoning, 'Backup Gemini aktif.');
  });

  it('edits existing categories and channels preserving naming conventions', async () => {
    const calls: {
      roles: CreateRoleInput[];
      channels: CreateChannelInput[];
      editedChannels: EditChannelInput[];
    } = {
      roles: [],
      channels: [],
      editedChannels: [],
    };
    const dummyPlanner: StructurePlanner = {
      async planRoles() {
        return [];
      },
      async planCategories() {
        return [];
      },
      async planChannels() {
        return [];
      },
    };
    const useCase = new ManageChannelsUseCase(createStubGateway(calls), dummyPlanner);

    const catUpdated = await useCase.edit({
      guildId: 'g1',
      channelId: 'cat-1',
      everyoneRoleId: 'everyone-id',
      isCategory: true,
      descriptionPrompt: null,
      name: 'Community Area',
      emoji: null,
      parentId: null,
      removeCategory: false,
      topic: null,
      preset: null,
      targetRoleId: null,
      allowRaw: null,
      denyRaw: null,
    });
    assert.equal(catUpdated.channel.name, '➜ │ ↳゛ 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬 𝗔𝗥𝗘𝗔 ˎˊ-');

    const chEmojiOnly = await useCase.edit({
      guildId: 'g1',
      channelId: 'ch-10',
      everyoneRoleId: 'everyone-id',
      isCategory: false,
      descriptionPrompt: null,
      name: null,
      emoji: '🔊',
      parentId: null,
      removeCategory: true,
      topic: null,
      preset: null,
      targetRoleId: null,
      allowRaw: null,
      denyRaw: null,
    });
    assert.equal(chEmojiOnly.channel.name, '「🔊」│general・chat');
    assert.equal(chEmojiOnly.channel.parentId, null);

    await assert.rejects(
      () =>
        useCase.edit({
          guildId: 'g1',
          channelId: 'ch-10',
          everyoneRoleId: 'everyone-id',
          isCategory: false,
          descriptionPrompt: null,
          name: null,
          emoji: null,
          parentId: null,
          removeCategory: false,
          topic: null,
          preset: null,
          targetRoleId: null,
          allowRaw: null,
          denyRaw: null,
        }),
      (err) => err instanceof ValidationError,
    );
  });

  it('edits existing role partially and supports color reset', async () => {
    const calls: {
      roles: CreateRoleInput[];
      channels: CreateChannelInput[];
      editedRoles: EditRoleInput[];
    } = {
      roles: [],
      channels: [],
      editedRoles: [],
    };
    const dummyPlanner: StructurePlanner = {
      async planRoles() {
        return [];
      },
      async planCategories() {
        return [];
      },
      async planChannels() {
        return [];
      },
    };
    const useCase = new ManageRolesUseCase(
      createStubGateway(calls),
      dummySelfRoleRepo,
      dummyPlanner,
    );

    const updated = await useCase.editRole({
      guildId: 'g1',
      roleId: 'role-9',
      descriptionPrompt: null,
      name: 'VIP Member',
      permissionsRaw: null,
      colorRaw: 'reset',
      hoist: true,
      mentionable: null,
    });

    assert.equal(updated.role.name, '💎│vip member');
    assert.equal(updated.role.colorHex, null);
    assert.equal(calls.editedRoles[0]?.colorHex, null);
    assert.equal(calls.editedRoles[0]?.hoist, true);
    assert.equal(calls.editedRoles[0]?.permissions, undefined);

    const emojiOnly = await useCase.editRole({
      guildId: 'g1',
      roleId: 'role-9',
      descriptionPrompt: null,
      name: null,
      emoji: '🔥',
      permissionsRaw: null,
      colorRaw: null,
      hoist: null,
      mentionable: null,
    });
    assert.equal(emojiOnly.role.name, '🔥│test');
  });

  it('formats roles as emoji│lowercase words without middle dot while channels keep middle dot', () => {
    assert.equal(formatFixedRoleName('Take Role', '🛡️'), '🛡️│take role');
    assert.equal(formatFixedRoleName('🔥 Co-Owner'), '🔥│co owner');
    assert.equal(formatFixedRoleName('◈ 𝗩𝗜𝗣 𝗠𝗲𝗺𝗯𝗲𝗿'), '💎│vip member');
    assert.equal(formatFixedChannelName('Take Role', '🛡️', 'text'), '「🛡️」│take・role');
  });

  it('syncs channel permissions with parent category without calling AI and keeps untouched name on AI edits', async () => {
    const calls: {
      roles: CreateRoleInput[];
      channels: CreateChannelInput[];
      editedChannels: EditChannelInput[];
    } = {
      roles: [],
      channels: [],
      editedChannels: [],
    };
    let aiPlanChannelsCalls = 0;
    let capturedPrompt = '';

    const planner: StructurePlanner = {
      async planRoles() {
        return [];
      },
      async planCategories() {
        return [];
      },
      async planChannels(prompt) {
        aiPlanChannelsCalls += 1;
        capturedPrompt = prompt;
        return [
          {
            name: 'different random name',
            emoji: '🎮',
            kind: 'text',
            parentId: null,
            topic: 'Tempat ngobrol santai bareng member',
            overwrites: [],
            reasoning: 'Topik channel diperbarui.',
          },
        ];
      },
    };

    const useCase = new ManageChannelsUseCase(createStubGateway(calls), planner);
    const synced = await useCase.edit({
      guildId: 'g1',
      channelId: 'ch-10',
      everyoneRoleId: 'everyone-id',
      isCategory: false,
      descriptionPrompt: 'tolong sinkronisasi akses nya dengan akses kategori nya',
      name: null,
      emoji: null,
      parentId: null,
      removeCategory: false,
      topic: null,
      preset: null,
      targetRoleId: null,
      allowRaw: null,
      denyRaw: null,
    });

    assert.equal(aiPlanChannelsCalls, 0);
    assert.equal(calls.editedChannels[0]?.name, undefined);
    assert.equal(calls.editedChannels[0]?.overwrites?.length, 2);
    assert.equal(calls.editedChannels[0]?.overwrites?.[1]?.targetId, 'mod-id');
    assert.ok(synced.reasoning?.includes('disinkronkan langsung'));

    await useCase.edit({
      guildId: 'g1',
      channelId: 'ch-10',
      everyoneRoleId: 'everyone-id',
      isCategory: false,
      descriptionPrompt: 'ubah topik channel ini jadi tempat ngobrol santai',
      name: null,
      emoji: null,
      parentId: null,
      removeCategory: false,
      topic: null,
      preset: null,
      targetRoleId: null,
      allowRaw: null,
      denyRaw: null,
    });

    assert.equal(aiPlanChannelsCalls, 1);
    assert.ok(capturedPrompt.includes('[EDIT TARGET]'));
    assert.equal(calls.editedChannels[1]?.name, undefined);
    assert.equal(calls.editedChannels[1]?.topic, 'Tempat ngobrol santai bareng member');
  });

  it('deletes category, channel, and role safely while guarding current channel deletion', async () => {
    const calls: {
      roles: CreateRoleInput[];
      channels: CreateChannelInput[];
      deletedChannels: string[];
      deletedRoles: string[];
    } = {
      roles: [],
      channels: [],
      deletedChannels: [],
      deletedRoles: [],
    };
    const dummyPlanner: StructurePlanner = {
      async planRoles() {
        return [];
      },
      async planCategories() {
        return [];
      },
      async planChannels() {
        return [];
      },
    };
    const gateway = createStubGateway(calls);
    const channelUseCase = new ManageChannelsUseCase(gateway, dummyPlanner);
    const roleUseCase = new ManageRolesUseCase(gateway, dummySelfRoleRepo, dummyPlanner);

    const deletedCat = await channelUseCase.deleteChannel({
      guildId: 'g1',
      channelId: 'cat-1',
      isCategory: true,
    });
    assert.equal(deletedCat.kind, 'category');

    const deletedCh = await channelUseCase.deleteChannel({
      guildId: 'g1',
      channelId: 'ch-10',
      isCategory: false,
      currentChannelId: 'ch-other',
    });
    assert.equal(deletedCh.channelId, 'ch-10');

    await assert.rejects(
      () =>
        channelUseCase.deleteChannel({
          guildId: 'g1',
          channelId: 'ch-10',
          isCategory: false,
          currentChannelId: 'ch-10',
        }),
      (err) => err instanceof ValidationError,
    );

    const deletedRole = await roleUseCase.deleteRole('g1', 'role-5');
    assert.equal(deletedRole.roleId, 'role-5');
    assert.deepEqual(calls.deletedChannels, ['cat-1', 'ch-10']);
    assert.deepEqual(calls.deletedRoles, ['role-5']);
  });

  it('places color catalog roles at top with plain permissions and supports AI role reordering', async () => {
    const calls: {
      roles: CreateRoleInput[];
      channels: CreateChannelInput[];
      editedRoles: EditRoleInput[];
    } = { roles: [], channels: [], editedRoles: [] };
    const gateway = createStubGateway(calls);
    const planner: StructurePlanner = {
      async planRoles() {
        return [
          {
            name: 'pastel pink',
            emoji: '🩷',
            permissions: ['ManageMessages'],
            colorHex: '#F472B6',
            hoist: false,
            mentionable: false,
            positionPlacement: 'top',
            reasoning: 'Role warna pastel pink ditaruh di atas agar warna nama aktif.',
          },
          {
            name: 'sky blue',
            emoji: '🩵',
            permissions: [],
            colorHex: '#38BDF8',
            hoist: false,
            mentionable: false,
            positionPlacement: 'top',
            reasoning: 'Role warna biru langit ditaruh di atas dengan permission standar.',
          },
        ];
      },
      async planCategories() {
        return [];
      },
      async planChannels() {
        return [];
      },
    };
    const roleUseCase = new ManageRolesUseCase(gateway, dummySelfRoleRepo, planner);

    const created = await roleUseCase.createRoles({
      guildId: 'g1',
      descriptionPrompt:
        'buat 2 role color catalog pastel taro di atas semua role dengan permission biasa',
      name: null,
      permissionsRaw: null,
      colorRaw: null,
      hoist: null,
      mentionable: null,
    });
    assert.equal(created.roles.length, 2);
    assert.deepEqual(calls.roles[0]?.permissions, []);
    assert.equal(calls.roles[0]?.hoist, false);
    assert.equal(calls.roles[0]?.position, 'top');
    assert.equal(calls.roles[1]?.position, 'top');

    await roleUseCase.editRole({
      guildId: 'g1',
      roleId: 'role-5',
      descriptionPrompt: 'taro role ini di atas semua role',
      name: null,
      permissionsRaw: null,
      colorRaw: null,
      hoist: null,
      mentionable: null,
    });
    assert.equal(calls.editedRoles[0]?.position, 'top');
  });
});
