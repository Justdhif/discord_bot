import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { describe, it } from 'node:test';
import {
  type APIInteraction,
  InteractionType,
  MessageFlags,
  PermissionFlagsBits,
} from 'discord.js';
import type { AppUseCases } from '../src/presentation/commands/command-types.js';
import {
  executeHttpInteraction,
  isEphemeralHttpInteraction,
} from '../src/presentation/http/discord-http-interactions.js';
import {
  signInternalPayload,
  verifyDiscordSignature,
  verifyInternalPayload,
} from '../src/presentation/http/discord-signature.js';
import {
  GLYPHS,
  heading,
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
    } as unknown as APIInteraction;

    assert.equal(isEphemeralHttpInteraction(publicCmd), false);
    assert.equal(isEphemeralHttpInteraction(adminCmd), false);
    assert.equal(isEphemeralHttpInteraction(component), true);
  });

  it('executes HTTP chat commands, enforces permissions, and handles components', async () => {
    let ensuredBotRoleForGuild: string | null = null;
    const useCases = {
      configureGuild: {
        async setupServerStats() {
          return {
            channels: {
              categoryId: 'c1',
              totalChannelId: 't1',
              humansChannelId: 'h1',
              botsChannelId: 'b1',
            },
            counts: { totalMembers: 42 },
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

    const okRes = await executeHttpInteraction(adminInteraction, { rest, useCases });
    assert.equal(okRes.embeds[0]?.title, heading(GLYPHS.spark, 'Server Stats Created'));
    assert.equal(ensuredBotRoleForGuild, 'g1');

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
});
