import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ManageRolesUseCase } from '../src/application/use-cases/manage-roles.use-case.js';
import { ValidationError } from '../src/domain/errors/domain-error.js';
import type { SelfRolePanel } from '../src/domain/entities/self-role-panel.js';
import type { SelfRoleRepository } from '../src/domain/repositories/self-role.repository.js';
import type { DiscordGateway } from '../src/domain/services/discord-gateway.js';
import type { StructurePlanner } from '../src/domain/services/structure-planner.js';

function createRolePanelHarness(roleNames: Record<string, string>) {
  const panels = new Map<string, SelfRolePanel>();
  const assignedRoles = new Set<string>();
  const gateway = {
    async ensureManageableRole(_guildId: string, roleId: string) {
      return { roleId, name: roleNames[roleId] ?? 'Unknown Role' };
    },
    async assignRole(_guildId: string, _userId: string, roleId: string) {
      const changed = !assignedRoles.has(roleId);
      assignedRoles.add(roleId);
      return changed;
    },
    async removeRole(_guildId: string, _userId: string, roleId: string) {
      return assignedRoles.delete(roleId);
    },
  } as unknown as DiscordGateway;
  const repository: SelfRoleRepository = {
    async savePanel(panel) {
      panels.set(panel.messageId, panel);
    },
    async getPanelByMessageId(messageId) {
      return panels.get(messageId) ?? null;
    },
  };
  const useCase = new ManageRolesUseCase(gateway, repository, {} as StructurePlanner);

  return { useCase, assignedRoles };
}

describe('ManageRolesUseCase self-role panels', () => {
  it('maps unique role-name emojis and makes single reaction choices exclusive', async () => {
    const { useCase, assignedRoles } = createRolePanelHarness({
        '100000000000000001': '🔴 Red',
        '100000000000000002': '🔵 Blue',
    });
    const prepared = await useCase.prepareSelfRolePanel({
      guildId: 'guild-1',
      title: 'Warna',
      description: null,
      rolesRaw: '100000000000000001 100000000000000002',
      mode: 'single',
    });
    assert.deepEqual(
      prepared.roles.map(({ roleId, emoji }) => ({ roleId, emoji })),
      [
        { roleId: '100000000000000001', emoji: '🔴' },
        { roleId: '100000000000000002', emoji: '🔵' },
      ],
    );

    await useCase.saveSelfRolePanel({
      guildId: 'guild-1',
      channelId: 'channel-1',
      messageId: 'message-1',
      ...prepared,
    });
    assignedRoles.add('100000000000000001');

    assert.equal(
      await useCase.applySelfRoleReaction('guild-1', 'user-1', 'message-1', '🔵', 'added'),
      true,
    );
    assert.deepEqual([...assignedRoles], ['100000000000000002']);
    await useCase.applySelfRoleReaction('guild-1', 'user-1', 'message-1', '🔵', 'removed');
    assert.deepEqual([...assignedRoles], []);
  });

  it('rejects missing or duplicate emojis for single panels', async () => {
    const { useCase } = createRolePanelHarness({
      '100000000000000001': 'Red',
      '100000000000000002': '🔴 Red',
      '100000000000000003': '🔴 Rose',
    });

    await assert.rejects(
      useCase.prepareSelfRolePanel({
        guildId: 'guild-1',
        title: 'Warna',
        description: null,
        rolesRaw: '100000000000000001',
        mode: 'single',
      }),
      ValidationError,
    );
    await assert.rejects(
      useCase.prepareSelfRolePanel({
        guildId: 'guild-1',
        title: 'Warna',
        description: null,
        rolesRaw: '100000000000000002 100000000000000003',
        mode: 'single',
      }),
      ValidationError,
    );
  });
});
