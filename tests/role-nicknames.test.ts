import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { InteractionType, type APIInteraction } from 'discord.js';
import { ManageRoleNicknamesUseCase } from '../src/application/use-cases/manage-role-nicknames.use-case.js';
import {
  computeTaggedNickname,
  type RoleNicknameRule,
} from '../src/domain/entities/role-nickname.js';
import type { RoleNicknameRepository } from '../src/domain/repositories/role-nickname.repository.js';
import type { DiscordGateway } from '../src/domain/services/discord-gateway.js';
import type { AppUseCases } from '../src/presentation/commands/command-types.js';
import { executeHttpInteraction } from '../src/presentation/http/discord-http-interactions.js';

describe('Role-based nickname prefix/suffix', () => {
  const rules: RoleNicknameRule[] = [
    { guildId: 'g1', roleId: 'role-verify', tag: '[✓]', position: 'prefix' },
    { guildId: 'g1', roleId: 'role-aries', tag: '♈', position: 'suffix' },
    { guildId: 'g1', roleId: 'role-gemini', tag: '♊', position: 'suffix' },
  ];

  it('adds prefix and suffix without erasing user nickname and strips removed role tags', () => {
    const verified = computeTaggedNickname({
      currentDisplayName: 'Budi Santoso',
      memberRoleIds: ['role-verify'],
      rules,
    });
    assert.equal(verified, '[✓] Budi Santoso');

    const withZodiac = computeTaggedNickname({
      currentDisplayName: verified!,
      memberRoleIds: ['role-verify', 'role-aries'],
      rules,
    });
    assert.equal(withZodiac, '[✓] Budi Santoso ♈');

    const unchanged = computeTaggedNickname({
      currentDisplayName: withZodiac!,
      memberRoleIds: ['role-verify', 'role-aries'],
      rules,
    });
    assert.equal(unchanged, null);

    const switchedZodiac = computeTaggedNickname({
      currentDisplayName: withZodiac!,
      memberRoleIds: ['role-verify', 'role-gemini'],
      rules,
    });
    assert.equal(switchedZodiac, '[✓] Budi Santoso ♊');

    const cleared = computeTaggedNickname({
      currentDisplayName: switchedZodiac!,
      memberRoleIds: [],
      rules,
    });
    assert.equal(cleared, 'Budi Santoso');
  });

  it('orders multiple prefix and suffix tags by highest role position leftmost', () => {
    const multiRules: RoleNicknameRule[] = [
      { guildId: 'g1', roleId: 'role-low-pre', tag: '[M]', position: 'prefix' },
      { guildId: 'g1', roleId: 'role-high-pre', tag: '[✓]', position: 'prefix' },
      { guildId: 'g1', roleId: 'role-low-suf', tag: '♈', position: 'suffix' },
      { guildId: 'g1', roleId: 'role-high-suf', tag: '👑', position: 'suffix' },
    ];
    const rolePositions = new Map<string, number>([
      ['role-low-pre', 5],
      ['role-high-pre', 20],
      ['role-low-suf', 3],
      ['role-high-suf', 15],
    ]);

    const next = computeTaggedNickname({
      currentDisplayName: 'Dhif',
      memberRoleIds: ['role-low-pre', 'role-high-pre', 'role-low-suf', 'role-high-suf'],
      rules: multiRules,
      rolePositions,
    });
    assert.equal(next, '[✓] [M] Dhif 👑 ♈');
  });

  it('clamps long base nicknames to 32 characters while preserving tags', () => {
    const next = computeTaggedNickname({
      currentDisplayName: 'SuperLongNicknameThatExceedsThirtyTwoChars',
      memberRoleIds: ['role-verify', 'role-aries'],
      rules,
    });
    assert.ok(next);
    assert.ok([...next].length <= 32);
    assert.ok(next.startsWith('[✓] '));
    assert.ok(next.endsWith(' ♈'));
  });

  it('handles /setup-nickname set, list, sync, and remove via HTTP', async () => {
    const store = new Map<string, RoleNicknameRule>();
    const repo: RoleNicknameRepository = {
      listByGuild: async (guildId) => [...store.values()].filter((r) => r.guildId === guildId),
      upsert: async (rule) => {
        store.set(`${rule.guildId}:${rule.roleId}`, rule);
      },
      remove: async (guildId, roleId) => store.delete(`${guildId}:${roleId}`),
    };

    let nickname = 'Dhif';
    const gateway = {
      getGuildRoles: async () => [
        { id: 'r-zodiac', name: '♌│leo', unicodeEmoji: null },
        { id: 'r-vip', name: 'vip', unicodeEmoji: '👑' },
        { id: 'r-plain', name: 'member', unicodeEmoji: null },
      ],
      syncMemberNickname: async (
        _guildId: string,
        _userId: string,
        computeNext: (name: string, roles: string[]) => string | null,
      ) => {
        const next = computeNext(nickname, ['r-zodiac']);
        if (!next) return false;
        nickname = next;
        return true;
      },
    } as unknown as DiscordGateway;

    const useCases = {
      accessPolicy: { allowedUserIds: new Set<string>() },
      manageRoleNicknames: new ManageRoleNicknamesUseCase(repo, gateway),
    } as unknown as AppUseCases;
    const rest = {} as never;

    const setRes = await executeHttpInteraction(
      {
        id: 'i-nick-1',
        application_id: 'app-1',
        type: InteractionType.ApplicationCommand,
        guild_id: 'g1',
        channel_id: 'c1',
        token: 't1',
        version: 1,
        member: { user: { id: 'u1', username: 'admin' }, permissions: String(1n << 27n) },
        data: {
          id: 'cmd-nick',
          name: 'setup-nickname',
          type: 1,
          options: [
            {
              name: 'set',
              type: 1,
              options: [
                { name: 'role', type: 8, value: 'r-zodiac' },
                { name: 'position', type: 3, value: 'suffix' },
                { name: 'source', type: 3, value: 'role_icon' },
              ],
            },
          ],
        },
      } as unknown as APIInteraction,
      { rest, useCases },
    );
    assert.ok(setRes.embeds[0]?.description?.includes('<@&r-zodiac>'));
    assert.ok(setRes.embeds[0]?.description?.includes('♌'));

    const customSetRes = await executeHttpInteraction(
      {
        id: 'i-nick-1b',
        application_id: 'app-1',
        type: InteractionType.ApplicationCommand,
        guild_id: 'g1',
        channel_id: 'c1',
        token: 't1b',
        version: 1,
        member: { user: { id: 'u1', username: 'admin' }, permissions: String(1n << 27n) },
        data: {
          id: 'cmd-nick',
          name: 'setup-nickname',
          type: 1,
          options: [
            {
              name: 'set',
              type: 1,
              options: [
                { name: 'role', type: 8, value: 'r-plain' },
                { name: 'position', type: 3, value: 'prefix' },
                { name: 'source', type: 3, value: 'custom' },
                { name: 'tag', type: 3, value: '[✓]' },
              ],
            },
          ],
        },
      } as unknown as APIInteraction,
      { rest, useCases },
    );
    assert.ok(customSetRes.embeds[0]?.description?.includes('[✓]'));

    const listRes = await executeHttpInteraction(
      {
        id: 'i-nick-2',
        application_id: 'app-1',
        type: InteractionType.ApplicationCommand,
        guild_id: 'g1',
        channel_id: 'c1',
        token: 't2',
        version: 1,
        member: { user: { id: 'u1', username: 'admin' }, permissions: String(1n << 27n) },
        data: {
          id: 'cmd-nick',
          name: 'setup-nickname',
          type: 1,
          options: [{ name: 'list', type: 1, options: [] }],
        },
      } as unknown as APIInteraction,
      { rest, useCases },
    );
    assert.ok(listRes.embeds[0]?.description?.includes('♌'));

    const syncRes = await executeHttpInteraction(
      {
        id: 'i-nick-3',
        application_id: 'app-1',
        type: InteractionType.ApplicationCommand,
        guild_id: 'g1',
        channel_id: 'c1',
        token: 't3',
        version: 1,
        member: { user: { id: 'u1', username: 'admin' }, permissions: String(1n << 27n) },
        data: {
          id: 'cmd-nick',
          name: 'setup-nickname',
          type: 1,
          options: [
            {
              name: 'sync',
              type: 1,
              options: [{ name: 'user', type: 6, value: 'u2' }],
            },
          ],
        },
      } as unknown as APIInteraction,
      { rest, useCases },
    );
    assert.equal(nickname, 'Dhif ♌');
    assert.ok(syncRes.embeds[0]?.description?.includes('berhasil diperbarui'));

    const removeRes = await executeHttpInteraction(
      {
        id: 'i-nick-4',
        application_id: 'app-1',
        type: InteractionType.ApplicationCommand,
        guild_id: 'g1',
        channel_id: 'c1',
        token: 't4',
        version: 1,
        member: { user: { id: 'u1', username: 'admin' }, permissions: String(1n << 27n) },
        data: {
          id: 'cmd-nick',
          name: 'setup-nickname',
          type: 1,
          options: [
            {
              name: 'remove',
              type: 1,
              options: [{ name: 'role', type: 8, value: 'r-zodiac' }],
            },
          ],
        },
      } as unknown as APIInteraction,
      { rest, useCases },
    );
    assert.ok(removeRes.embeds[0]?.description?.includes('telah dihapus'));
    assert.equal(store.size, 1);
  });
});
