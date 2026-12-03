import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ConfigureGuildUseCase } from '../src/application/use-cases/configure-guild.use-case.js';
import { parseStatsCounterChannelName } from '../src/application/validation/server-stats-metrics.js';
import { ValidationError } from '../src/domain/errors/domain-error.js';
import type { GuildConfigRepository } from '../src/domain/repositories/guild-config.repository.js';
import type { DiscordGateway } from '../src/domain/services/discord-gateway.js';

describe('Server stats counter updates', () => {
  it('recognizes counter names after automatic member-event updates', () => {
    assert.deepEqual(parseStatsCounterChannelName('◈ Humans: 5'), {
      metric: 'humans',
      roleLabel: null,
    });
  });

  it('updates configured counters and resolves role metrics from the channel label', async () => {
    const updates: Array<{ guildId: string; channelId: string; name: string }> = [];
    const configRepo = {
      async getByGuildId() {
        return { guildId: 'guild-1', statsCategoryId: 'stats-category' };
      },
    };
    const gateway = {
      async getGuildStructureContext() {
        return {
          guildName: 'Guild',
          everyoneRoleId: 'everyone',
          roles: [],
          categories: [],
          channels: [
            { id: 'humans', name: '「🧑」│humans: 1', parentId: 'stats-category' },
            { id: 'bots', name: '「🤖」│bots: 5', parentId: 'stats-category' },
            { id: 'members', name: '「🛡️」│member: 0', parentId: 'stats-category' },
            { id: 'other', name: '「📁」│channels: 1', parentId: 'other-category' },
          ],
        };
      },
      async getGuildCounts(_guildId: string, roleId?: string | null) {
        return {
          guildName: 'Guild',
          totalMembers: 4,
          humans: 3,
          bots: 1,
          onlineCount: 2,
          noRoleCount: 0,
          roleMembersCount: roleId ? 2 : null,
          targetRoleName: roleId ? 'Member' : null,
          roleCount: 4,
          channelCount: 5,
          boostCount: 0,
          boostTier: 0,
        };
      },
      async getGuildRoles() {
        return [{ id: 'member-role', name: 'Member' }];
      },
      async editChannel(input: { guildId: string; channelId: string; name?: string }) {
        updates.push({
          guildId: input.guildId,
          channelId: input.channelId,
          name: input.name ?? '',
        });
      },
    };
    const useCase = new ConfigureGuildUseCase(
      configRepo as unknown as GuildConfigRepository,
      gateway as unknown as DiscordGateway,
    );

    const result = await useCase.updateServerStats('guild-1');

    assert.deepEqual(result, { checkedChannels: 3, updatedChannels: 3 });
    assert.deepEqual(
      updates.map(({ channelId, name }) => [channelId, name]),
      [
        ['humans', '「🧑」│humans: 3'],
        ['bots', '「🤖」│bots: 1'],
        ['members', '「🛡️」│member: 2'],
      ],
    );
  });

  it('requires stats to be configured before refreshing counters', async () => {
    const useCase = new ConfigureGuildUseCase(
      {
        async getByGuildId() {
          return { guildId: 'guild-1', statsCategoryId: null };
        },
      } as unknown as GuildConfigRepository,
      {} as DiscordGateway,
    );

    await assert.rejects(
      useCase.updateServerStats('guild-1'),
      (error: unknown) =>
        error instanceof ValidationError && error.message.includes('/setup-stats'),
    );
  });
});
