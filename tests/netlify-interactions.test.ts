import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { describe, it } from 'node:test';
import {
  type APIInteraction,
  Collection,
  ComponentType,
  InteractionResponseType,
  InteractionType,
  MessageFlags,
  PermissionFlagsBits,
} from 'discord.js';
import {
  decodeStatsMetricsMask,
  encodeStatsMetricsMask,
} from '../src/application/validation/server-stats-metrics.js';
import interactionsHandler from '../netlify/functions/interactions.js';
import type { AppUseCases } from '../src/presentation/commands/command-types.js';
import {
  executeHttpInteraction,
  isEphemeralHttpInteraction,
  resolveInitialHttpAck,
  tryExecuteFastHttpInteraction,
} from '../src/presentation/http/discord-http-interactions.js';
import {
  signInternalPayload,
  verifyDiscordSignature,
  verifyInternalPayload,
} from '../src/presentation/http/discord-signature.js';
import {
  applyPublicEmbedVisuals,
  buildGatewayPublicVisuals,
  createThemeEmbed,
  DEFAULT_ROLE_ICON_URL,
  emojiToTwemojiUrl,
  GLYPHS,
  heading,
  resolveMemberRoleVisuals,
} from '../src/presentation/theme/bot-theme.js';

describe('Netlify HTTP interactions & signature verification', () => {
  it('verifies Ed25519 Discord signatures and rejects tampered payloads', () => {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const spki = publicKey.export({ format: 'der', type: 'spki' });
    const rawPublicKeyHex = spki.subarray(spki.length - 32).toString('hex');

    const timestamp = '1732870000';
    const rawBody = JSON.stringify({ type: InteractionType.Ping });
    const signatureHex = sign(null, Buffer.from(timestamp + rawBody, 'utf8'), privateKey).toString(
      'hex',
    );

    assert.equal(verifyDiscordSignature(rawBody, signatureHex, timestamp, rawPublicKeyHex), true);
    assert.equal(
      verifyDiscordSignature(`${rawBody} `, signatureHex, timestamp, rawPublicKeyHex),
      false,
    );
    assert.equal(verifyDiscordSignature(rawBody, 'deadbeef', timestamp, rawPublicKeyHex), false);
  });

  it('signs and verifies internal worker handoff payloads within time skew window', () => {
    const nowMs = 1_732_870_000_000;
    const ts = '1732870000';
    const body = '{"hello":"world"}';
    const secret = 'test-secret-token';

    const sig = signInternalPayload(ts, body, secret);
    assert.equal(verifyInternalPayload(ts, sig, body, secret, nowMs), true);
    assert.equal(verifyInternalPayload(ts, sig, '{"hello":"tampered"}', secret, nowMs), false);
    assert.equal(verifyInternalPayload('1732869000', sig, body, secret, nowMs), false);
  });

  it('determines ephemeral vs public deferral correctly', () => {
    const publicCmd = {
      type: InteractionType.ApplicationCommand,
      data: { name: 'server-stats' },
    } as unknown as APIInteraction;
    const adminCmd = {
      type: InteractionType.ApplicationCommand,
      data: { name: 'setup-verify' },
    } as unknown as APIInteraction;
    const component = {
      type: InteractionType.MessageComponent,
      data: { custom_id: 'verify:member' },
    } as unknown as APIInteraction;

    assert.equal(isEphemeralHttpInteraction(publicCmd), false);
    assert.equal(isEphemeralHttpInteraction(adminCmd), true);
    assert.equal(isEphemeralHttpInteraction(component), true);
  });

  it('routes the lyrics button through the message-update worker, not a modal', async () => {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const publicKeyHex = publicKey
      .export({ format: 'der', type: 'spki' })
      .subarray(-32)
      .toString('hex');
    const payload = {
      id: 'lyrics-button',
      application_id: 'app',
      token: 'interaction-token',
      version: 1,
      type: InteractionType.MessageComponent,
      guild_id: 'guild',
      channel_id: 'channel',
      member: {
        permissions: '0',
        roles: [],
        user: { id: 'user', username: 'member', discriminator: '0', avatar: null },
      },
      data: { component_type: ComponentType.Button, custom_id: 'dl:l:homesick|wave to earth' },
      message: { id: 'message', channel_id: 'channel', embeds: [], components: [] },
    };
    const rawBody = JSON.stringify(payload);
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const signature = sign(
      null,
      Buffer.from(timestamp + rawBody, 'utf8'),
      privateKey,
    ).toString('hex');
    const previousPublicKey = process.env.DISCORD_PUBLIC_KEY;
    const previousToken = process.env.DISCORD_TOKEN;
    const originalFetch = globalThis.fetch;
    process.env.DISCORD_PUBLIC_KEY = publicKeyHex;
    process.env.DISCORD_TOKEN = 'test-token';
    globalThis.fetch = async () => new Response(null, { status: 200 });

    try {
      const response = await interactionsHandler(
        new Request('https://bot.example/.netlify/functions/interactions', {
          method: 'POST',
          headers: {
            'x-signature-ed25519': signature,
            'x-signature-timestamp': timestamp,
          },
          body: rawBody,
        }),
      );
      const result = (await response.json()) as { type: number };
      assert.equal(result.type, InteractionResponseType.DeferredMessageUpdate);
    } finally {
      globalThis.fetch = originalFetch;
      if (previousPublicKey === undefined) delete process.env.DISCORD_PUBLIC_KEY;
      else process.env.DISCORD_PUBLIC_KEY = previousPublicKey;
      if (previousToken === undefined) delete process.env.DISCORD_TOKEN;
      else process.env.DISCORD_TOKEN = previousToken;
    }
  });

  it('executes HTTP chat commands, stats builder interactions, and enforces permissions', async () => {
    let ensuredBotRoleForGuild: string | null = null;
    let customStatsCall: { metrics: string[]; roleId: string | null } | null = null;
    const useCases = {
      configureGuild: {
        async setupCustomServerStats(
          _guildId: string,
          metrics: string[],
          roleId: string | null,
        ) {
          customStatsCall = { metrics, roleId };
          return {
            categoryId: 'c1',
            categoryName: '➜ │ ↳゛ 𝗦𝗘𝗥𝗩𝗘𝗥 𝗦𝗧𝗔𝐓𝐒 ˎˊ-',
            channels: metrics.map((metric, idx) => ({
              metric,
              channelId: `stat-${idx}`,
              name: `counter-${metric}`,
            })),
            counts: { guildName: 'Aesthetic Guild' },
          };
        },
      },
      manageRoles: {
        async ensureBotControlRole(guildId: string) {
          ensuredBotRoleForGuild = guildId;
        },
      },
      verifyMember: {
        async verify() {
          return { status: 'verified', roleId: 'role-99' };
        },
      },
      accessPolicy: { allowedUserIds: new Set<string>() },
    } as unknown as AppUseCases;

    const rest = {
      async get() {
        return { id: 'g1', name: 'Aesthetic Guild' };
      },
      async post() {
        return { id: 'm1' };
      },
    } as never;

    const adminInteraction = {
      id: 'int-1',
      application_id: 'app-1',
      token: 'tok-1',
      version: 1,
      type: InteractionType.ApplicationCommand,
      guild_id: 'g1',
      channel_id: 'ch1',
      member: {
        permissions: PermissionFlagsBits.ManageGuild.toString(),
        user: { id: 'u1', username: 'owner', discriminator: '0', avatar: null },
      },
      data: {
        id: 'cmd-1',
        name: 'setup-stats',
        type: 1,
      },
    } as unknown as APIInteraction;

    const fastSetup = tryExecuteFastHttpInteraction(adminInteraction, useCases.accessPolicy);
    assert.equal(fastSetup?.type, InteractionResponseType.ChannelMessageWithSource);
    assert.equal(fastSetup?.data.flags, MessageFlags.Ephemeral);
    assert.equal(fastSetup?.data.embeds?.[0]?.title, heading(GLYPHS.spark, 'Server Stats Builder'));

    const okRes = await executeHttpInteraction(adminInteraction, { rest, useCases });
    assert.equal(okRes.embeds[0]?.title, heading(GLYPHS.spark, 'Server Stats Builder'));
    assert.equal(okRes.components?.length, 3);
    assert.equal(ensuredBotRoleForGuild, null);

    const mask = encodeStatsMetricsMask(['bots', 'no_role_members', 'role_members']);
    assert.deepEqual(decodeStatsMetricsMask(mask), ['bots', 'role_members', 'no_role_members']);

    const roleSelectInteraction = {
      id: 'int-role',
      application_id: 'app-1',
      token: 'tok-role',
      version: 1,
      type: InteractionType.MessageComponent,
      guild_id: 'g1',
      channel_id: 'ch1',
      message: { id: 'msg-builder' },
      member: {
        permissions: PermissionFlagsBits.ManageGuild.toString(),
        user: { id: 'u1', username: 'owner', discriminator: '0', avatar: null },
      },
      data: {
        component_type: 6,
        custom_id: `stats:role:u1:${encodeStatsMetricsMask(['bots', 'no_role_members'])}`,
        values: ['777777777777777777'],
      },
    } as unknown as APIInteraction;

    assert.equal(
      resolveInitialHttpAck(roleSelectInteraction).type,
      InteractionResponseType.DeferredMessageUpdate,
    );
    const fastRoleUpdate = tryExecuteFastHttpInteraction(roleSelectInteraction, useCases.accessPolicy);
    assert.equal(fastRoleUpdate?.type, InteractionResponseType.UpdateMessage);
    assert.ok(fastRoleUpdate?.data.embeds?.[0]?.description?.includes('<@&777777777777777777>'));

    const updatedBuilder = await executeHttpInteraction(roleSelectInteraction, { rest, useCases });
    assert.equal(updatedBuilder.embeds[0]?.title, heading(GLYPHS.spark, 'Server Stats Builder'));
    assert.ok(updatedBuilder.embeds[0]?.description?.includes('<@&777777777777777777>'));

    const applyInteraction = {
      ...roleSelectInteraction,
      data: {
        component_type: 2,
        custom_id: `stats:apply:u1:${mask}:777777777777777777`,
      },
    } as unknown as APIInteraction;

    assert.equal(
      resolveInitialHttpAck(applyInteraction).type,
      InteractionResponseType.DeferredChannelMessageWithSource,
    );
    const createdRes = await executeHttpInteraction(applyInteraction, { rest, useCases });
    assert.equal(createdRes.embeds[0]?.title, heading(GLYPHS.check, 'Server Stats Created'));
    assert.deepEqual(customStatsCall, {
      metrics: ['bots', 'role_members', 'no_role_members'],
      roleId: '777777777777777777',
    });

    const nonAdminInteraction = {
      ...adminInteraction,
      member: {
        permissions: PermissionFlagsBits.SendMessages.toString(),
        user: { id: 'u2', username: 'member', discriminator: '0', avatar: null },
      },
    } as unknown as APIInteraction;

    const deniedRes = await executeHttpInteraction(nonAdminInteraction, { rest, useCases });
    assert.equal(deniedRes.flags, MessageFlags.Ephemeral);
    assert.equal(deniedRes.embeds[0]?.title, heading(GLYPHS.cross, 'Action Blocked'));

    const lockedUseCases = {
      ...useCases,
      accessPolicy: { allowedUserIds: new Set(['999999999999999999']) },
    } as unknown as AppUseCases;
    const unlistedAdminRes = await executeHttpInteraction(adminInteraction, {
      rest,
      useCases: lockedUseCases,
    });
    assert.equal(unlistedAdminRes.embeds[0]?.title, heading(GLYPHS.cross, 'Action Blocked'));

    const verifyClick = {
      id: 'int-2',
      application_id: 'app-1',
      token: 'tok-2',
      version: 1,
      type: InteractionType.MessageComponent,
      guild_id: 'g1',
      channel_id: 'ch1',
      message: { id: 'msg-1' },
      member: {
        permissions: '0',
        user: { id: 'u2', username: 'member', discriminator: '0', avatar: null },
      },
      data: {
        component_type: 2,
        custom_id: 'verify:member',
      },
    } as unknown as APIInteraction;

    const verifyRes = await executeHttpInteraction(verifyClick, { rest, useCases });
    assert.equal(verifyRes.embeds[0]?.title, heading(GLYPHS.spark, 'Verification Complete'));
  });

  it('lets channel managers set the bot presence through the HTTP command path', async () => {
    let updateCount = 0;
    let submittedText: string | null = null;
    const useCases = {
      accessPolicy: { allowedUserIds: new Set<string>() },
      manageBotProfile: {
        async updatePresence(input: { activityText: string | null }) {
          updateCount += 1;
          submittedText = input.activityText;
          return {
            config: {
              status: 'online',
              activityType: 'playing',
              activityText: input.activityText,
            },
            applied: false,
          };
        },
      },
    } as unknown as AppUseCases;

    const interaction = {
      id: 'presence-int',
      application_id: 'app-1',
      token: 'tok-presence',
      version: 1,
      type: InteractionType.ApplicationCommand,
      guild_id: 'g1',
      channel_id: 'ch1',
      member: {
        permissions: PermissionFlagsBits.ManageChannels.toString(),
        user: { id: 'admin-1', username: 'admin', discriminator: '0', avatar: null },
      },
      data: {
        id: 'presence-command',
        name: 'bot-presence',
        type: 1,
        options: [
          { name: 'activity_type', type: 3, value: 'playing' },
          { name: 'activity_text', type: 3, value: 'v6.1.8' },
        ],
      },
    } as unknown as APIInteraction;

    const result = await executeHttpInteraction(interaction, {
      rest: {} as never,
      useCases,
    });
    assert.equal(submittedText, 'v6.1.8');
    assert.equal(result.embeds[0]?.description?.includes('v6.1.8'), true);
    assert.equal(result.embeds[0]?.description?.includes('Gateway bot menyinkronkan'), true);

    const denied = await executeHttpInteraction(
      {
        ...interaction,
        member: {
          permissions: PermissionFlagsBits.SendMessages.toString(),
          user: { id: 'member-1', username: 'member', discriminator: '0', avatar: null },
        },
      } as unknown as APIInteraction,
      { rest: {} as never, useCases },
    );
    assert.equal(denied.embeds[0]?.title, heading(GLYPHS.cross, 'Action Blocked'));
    assert.equal(updateCount, 1);
  });

  it('resolves role-priority emoji icon, white circle default, and role color on public embeds', () => {
    assert.equal(
      DEFAULT_ROLE_ICON_URL,
      'https://cdn.jsdelivr.net/gh/twitter/twemoji@14.0.2/assets/72x72/26aa.png',
    );
    assert.equal(
      emojiToTwemojiUrl('🛡️'),
      'https://cdn.jsdelivr.net/gh/twitter/twemoji@14.0.2/assets/72x72/1f6e1.png',
    );

    const noEmojiResult = resolveMemberRoleVisuals(
      [{ id: 'g1', name: '@everyone', position: 0, color: 0 }],
      'g1',
    );
    assert.equal(noEmojiResult.roleIconUrl, DEFAULT_ROLE_ICON_URL);
    assert.equal(noEmojiResult.roleColorHex, null);

    const priorityResult = resolveMemberRoleVisuals(
      [
        { id: 'r1', name: '🌿│member', position: 1, color: 0x22c55e },
        { id: 'r2', name: '👑│owner', position: 5, color: 0xf59e0b },
        { id: 'r3', name: '🛡️│mod', position: 3, color: 0x38bdf8 },
      ],
      'g1',
    );
    assert.equal(priorityResult.roleIconUrl, emojiToTwemojiUrl('👑'));
    assert.equal(priorityResult.roleColorHex, 0xf59e0b);

    const customIconResult = resolveMemberRoleVisuals(
      [
        { id: 'r2', name: '👑│owner', position: 5, color: 0xf59e0b },
        { id: 'r9', name: 'Booster', position: 8, color: 0xa855f7, icon: 'abc123' },
      ],
      'g1',
    );
    assert.equal(
      customIconResult.roleIconUrl,
      'https://cdn.discordapp.com/role-icons/r9/abc123.png?size=128',
    );
    assert.equal(customIconResult.roleColorHex, 0xa855f7);

    const embed = applyPublicEmbedVisuals(
      createThemeEmbed('info', 'Panel').setDescription('Konten panel'),
      {
        actorId: '123456',
        actorUsername: 'didip0644_14058',
        roleIconUrl: priorityResult.roleIconUrl,
        roleColorHex: priorityResult.roleColorHex,
        guildIconUrl: 'https://cdn.discordapp.com/icons/g1/icon.png',
      },
    ).toJSON();

    assert.equal(embed.author?.name, 'didip0644_14058');
    assert.equal(embed.author?.icon_url, emojiToTwemojiUrl('👑'));
    assert.equal(embed.color, 0xf59e0b);
    assert.ok(embed.description?.includes('<@123456>'));
    assert.equal(
      embed.image?.url,
      'https://raw.githubusercontent.com/Justdhif/discord_bot/main/public/banners/embed-banner.gif',
    );
  });

  it('handles interactive /category, /channel, and /role direct modals and delete dropdown', async () => {
    const policy = { allowedUserIds: new Set<string>() };
    const rest = {} as never;
    const recorded: {
      editedChannelInput: Record<string, unknown> | null;
      deletedChannelInput: Record<string, unknown> | null;
      deletedBulkInput: { guildId: string; categoryIds: string[]; channelIds: string[] } | null;
      createdRoleInput: Record<string, unknown> | null;
    } = {
      editedChannelInput: null,
      deletedChannelInput: null,
      deletedBulkInput: null,
      createdRoleInput: null,
    };

    const useCases = {
      accessPolicy: policy,
      manageChannels: {
        async edit(input: Record<string, unknown>) {
          recorded.editedChannelInput = input;
          return {
            channel: {
              channelId: String(input.channelId),
              name: '「🔥」│general・chat',
              kind: 'text',
              parentId: 'cat-1',
            },
            reasoning: 'Permission channel disinkronkan langsung.',
          };
        },
        async listCategoryChildren(_guildId: string, categoryIds: string[]) {
          return categoryIds.includes('cat-1')
            ? [
                { id: 'ch-101', name: 'general-chat', parentId: 'cat-1' },
                { id: 'ch-102', name: 'voice-lounge', parentId: 'cat-1' },
              ]
            : [];
        },
        async deleteChannelsBulk(input: {
          guildId: string;
          categoryIds: string[];
          channelIds: string[];
        }) {
          recorded.deletedBulkInput = input;
          return {
            deletedCategories: input.categoryIds.map((id) => ({
              channelId: id,
              name: `cat-${id}`,
              kind: 'category' as const,
              parentId: null,
            })),
            deletedChannels: input.channelIds.map((id) => ({
              channelId: id,
              name: `ch-${id}`,
              kind: 'text' as const,
              parentId: 'cat-1',
            })),
          };
        },
        async deleteChannel(input: Record<string, unknown>) {
          recorded.deletedChannelInput = input;
          return {
            channelId: String(input.channelId),
            name: '「💬」│general・chat',
            kind: 'text',
            parentId: 'cat-1',
          };
        },
      },
      manageRoles: {
        async createRoles(input: Record<string, unknown>) {
          recorded.createdRoleInput = input;
          return {
            roles: [
              {
                roleId: 'role-1',
                name: '💎│vip member',
                permissions: ['ViewChannel'],
                colorHex: 0xa855f7,
              },
            ],
            reasonings: [],
          };
        },
      },
    } as unknown as AppUseCases;

    const categoryCmd = {
      id: 'i-cat',
      application_id: 'app-1',
      token: 'tok-cat',
      version: 1,
      type: InteractionType.ApplicationCommand,
      guild_id: 'g1',
      channel_id: 'ch1',
      member: {
        permissions: PermissionFlagsBits.ManageChannels.toString(),
        user: { id: 'u1', username: 'owner', discriminator: '0', avatar: null },
      },
      data: { id: 'c-cat', name: 'category', type: 1 },
    } as unknown as APIInteraction;

    const hubRes = tryExecuteFastHttpInteraction(categoryCmd, policy);
    assert.equal(hubRes?.type, InteractionResponseType.ChannelMessageWithSource);
    assert.equal(hubRes?.data.flags, MessageFlags.Ephemeral);
    assert.equal(hubRes?.data.components?.length, 1);

    const clickCreateCat = {
      id: 'i-cat-c',
      application_id: 'app-1',
      token: 'tok-cat-c',
      version: 1,
      type: InteractionType.MessageComponent,
      guild_id: 'g1',
      channel_id: 'ch1',
      member: {
        permissions: PermissionFlagsBits.ManageChannels.toString(),
        user: { id: 'u1', username: 'owner', discriminator: '0', avatar: null },
      },
      data: { component_type: 2, custom_id: 'm:cat:go:c:u1' },
    } as unknown as APIInteraction;

    const createModalRes = tryExecuteFastHttpInteraction(clickCreateCat, policy);
    assert.equal(createModalRes?.type, InteractionResponseType.Modal);
    assert.equal(createModalRes?.data.custom_id, 'm:cat:m:c');

    const editModalRes = tryExecuteFastHttpInteraction(
      {
        ...clickCreateCat,
        data: { component_type: 2, custom_id: 'm:ch:go:e:u1' },
      } as unknown as APIInteraction,
      policy,
    );
    assert.equal(editModalRes?.type, InteractionResponseType.Modal);
    assert.equal(editModalRes?.data.custom_id, 'm:ch:m:e');

    const deleteDropdownRes = tryExecuteFastHttpInteraction(
      {
        ...clickCreateCat,
        data: { component_type: 2, custom_id: 'm:ch:go:d:u1' },
      } as unknown as APIInteraction,
      policy,
    );
    assert.equal(deleteDropdownRes?.type, InteractionResponseType.UpdateMessage);
    assert.equal(deleteDropdownRes?.data.components?.length, 2);

    const pickDeleteChannelRes = tryExecuteFastHttpInteraction(
      {
        ...clickCreateCat,
        data: { component_type: 8, custom_id: 'm:ch:st:d:u1', values: ['ch-98', 'ch-99'] },
      } as unknown as APIInteraction,
      policy,
    );
    assert.equal(pickDeleteChannelRes?.type, InteractionResponseType.UpdateMessage);

    const deleteExecRes = await executeHttpInteraction(
      {
        ...clickCreateCat,
        message: { components: pickDeleteChannelRes?.data.components },
        data: { component_type: 2, custom_id: 'm:ch:do:d:u1:bulk' },
      } as unknown as APIInteraction,
      { rest, useCases },
    );
    assert.deepEqual(recorded.deletedBulkInput?.channelIds, ['ch-98', 'ch-99']);
    assert.equal(deleteExecRes.embeds[0]?.title, heading(GLYPHS.check, 'Channels Deleted'));

    const deleteCatPanelRes = tryExecuteFastHttpInteraction(
      {
        ...clickCreateCat,
        data: { component_type: 2, custom_id: 'm:cat:go:d:u1' },
      } as unknown as APIInteraction,
      policy,
    );
    assert.equal(deleteCatPanelRes?.type, InteractionResponseType.UpdateMessage);

    const pickCatInteraction = {
      ...clickCreateCat,
      data: { component_type: 8, custom_id: 'm:cat:st:d:u1', values: ['cat-1', 'cat-2'] },
    } as unknown as APIInteraction;
    assert.equal(resolveInitialHttpAck(pickCatInteraction).type, InteractionResponseType.DeferredMessageUpdate);
    const catWithChildrenRes = await executeHttpInteraction(pickCatInteraction, { rest, useCases });
    assert.equal(catWithChildrenRes.components?.length, 3);

    const pickChildChannelsRes = await executeHttpInteraction(
      {
        ...clickCreateCat,
        message: { components: catWithChildrenRes.components },
        data: { component_type: 3, custom_id: 'm:cat:sc:d:u1', values: ['ch-101', 'ch-102'] },
      } as unknown as APIInteraction,
      { rest, useCases },
    );
    assert.equal(pickChildChannelsRes.components?.length, 3);

    const deleteCatExecRes = await executeHttpInteraction(
      {
        ...clickCreateCat,
        message: { components: pickChildChannelsRes.components },
        data: { component_type: 2, custom_id: 'm:cat:do:d:u1' },
      } as unknown as APIInteraction,
      { rest, useCases },
    );
    assert.deepEqual(recorded.deletedBulkInput?.categoryIds, ['cat-1', 'cat-2']);
    assert.deepEqual(recorded.deletedBulkInput?.channelIds, ['ch-101', 'ch-102']);
    assert.equal(deleteCatExecRes.embeds[0]?.title, heading(GLYPHS.check, 'Categories Deleted'));

    const editChannelModalSubmit = {
      id: 'i-ch-edit-m',
      application_id: 'app-1',
      token: 'tok-ch-edit-m',
      version: 1,
      type: InteractionType.ModalSubmit,
      guild_id: 'g1',
      channel_id: 'ch1',
      member: {
        permissions: PermissionFlagsBits.ManageChannels.toString(),
        user: { id: 'u1', username: 'owner', discriminator: '0', avatar: null },
      },
      data: {
        custom_id: 'm:ch:m:e',
        components: [
          {
            type: ComponentType.Label,
            component: { type: ComponentType.ChannelSelect, custom_id: 'target', values: ['ch-99'] },
          },
          {
            type: ComponentType.Label,
            component: { type: ComponentType.TextInput, custom_id: 'name', value: '🔥' },
          },
          {
            type: ComponentType.Label,
            component: { type: ComponentType.StringSelect, custom_id: 'action', values: ['sync'] },
          },
        ],
      },
    } as unknown as APIInteraction;

    const editChannelRes = await executeHttpInteraction(editChannelModalSubmit, { rest, useCases });
    assert.equal(recorded.editedChannelInput?.channelId, 'ch-99');
    assert.equal(recorded.editedChannelInput?.name, null);
    assert.equal(recorded.editedChannelInput?.emoji, '🔥');
    assert.equal(recorded.editedChannelInput?.syncCategory, true);
    assert.equal(editChannelRes.embeds[0]?.title, heading(GLYPHS.check, 'Channel Updated'));

    const roleModalSubmit = {
      id: 'i-rl-m',
      application_id: 'app-1',
      token: 'tok-rl-m',
      version: 1,
      type: InteractionType.ModalSubmit,
      guild_id: 'g1',
      channel_id: 'ch1',
      member: {
        permissions: PermissionFlagsBits.ManageRoles.toString(),
        user: { id: 'u1', username: 'owner', discriminator: '0', avatar: null },
      },
      data: {
        custom_id: 'm:rl:m:c',
        components: [
          {
            type: ComponentType.Label,
            component: { type: ComponentType.TextInput, custom_id: 'name', value: '💎 vip member' },
          },
          {
            type: ComponentType.Label,
            component: { type: ComponentType.TextInput, custom_id: 'permissions', value: 'ViewChannel' },
          },
          {
            type: ComponentType.Label,
            component: { type: ComponentType.TextInput, custom_id: 'color', value: '#A855F7' },
          },
          {
            type: ComponentType.Label,
            component: {
              type: ComponentType.StringSelect,
              custom_id: 'options',
              values: ['hoist', 'mentionable'],
            },
          },
        ],
      },
    } as unknown as APIInteraction;

    assert.equal(
      resolveInitialHttpAck(roleModalSubmit).type,
      InteractionResponseType.DeferredChannelMessageWithSource,
    );
    assert.equal(isEphemeralHttpInteraction(roleModalSubmit), true);

    const roleCreatedRes = await executeHttpInteraction(roleModalSubmit, { rest, useCases });
    assert.equal(recorded.createdRoleInput?.name, '💎 vip member');
    assert.equal(recorded.createdRoleInput?.emoji, '💎');
    assert.equal(recorded.createdRoleInput?.colorRaw, '#A855F7');
    assert.equal(recorded.createdRoleInput?.hoist, true);
    assert.equal(recorded.createdRoleInput?.mentionable, true);
    assert.equal(roleCreatedRes.embeds[0]?.title, heading(GLYPHS.check, 'Role Created'));
  });

  it('uses the interaction member roles instead of stale cached membership for public visuals', async () => {
    const roles = new Collection([
      ['owner', {
        id: 'owner',
        name: '👑│owner',
        position: 5,
        color: 0xf59e0b,
        icon: null,
        unicodeEmoji: null,
      }],
      ['male', {
        id: 'male',
        name: '♂│male',
        position: 2,
        color: 0x64748b,
        icon: null,
        unicodeEmoji: null,
      }],
    ]);
    const interaction = {
      guild: {
        roles: { cache: roles },
        members: {
          cache: new Collection([
            ['user', { roles: { cache: new Collection([['male', roles.get('male')]]) } }],
          ]),
        },
        iconURL: () => null,
      },
      guildId: 'guild',
      user: {
        id: 'user',
        username: 'member',
        displayAvatarURL: () => 'https://cdn.example.com/avatar.png',
      },
      member: { roles: ['owner', 'male'] },
    } as unknown as Parameters<typeof buildGatewayPublicVisuals>[0];

    const visuals = await buildGatewayPublicVisuals(interaction);
    assert.equal(visuals.roleIconUrl, emojiToTwemojiUrl('👑'));
    assert.equal(visuals.roleColorHex, 0xf59e0b);
  });
});
