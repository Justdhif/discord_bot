import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ButtonStyle, ComponentType } from 'discord.js';
import { rolePanelCommand } from '../src/presentation/commands/role.command.js';
import {
  buildRolePanelModal,
  parseRolePanelModalData,
} from '../src/presentation/helpers/role-panel-handler.js';
import {
  formatSelfRolePanelMessage,
  SELF_ROLE_SELECT_ID,
} from '../src/presentation/formatters/admin.formatter.js';
import { createInteractiveButton } from '../src/presentation/theme/button-theme.js';

describe('interactive button theme', () => {
  it('creates secondary icon-only buttons and preserves explicit labels', () => {
    const iconButton = createInteractiveButton('test:icon', '✅').toJSON();
    assert.equal(iconButton.style, ButtonStyle.Secondary);
    assert.equal(iconButton.label, undefined);
    assert.equal(iconButton.emoji?.name, '✅');

    const labeledButton = createInteractiveButton('test:role', '🏷️', 'Member').toJSON();
    assert.equal(labeledButton.style, ButtonStyle.Secondary);
    assert.equal(labeledButton.label, 'Member');
  });

  it('creates a multiple self-role panel with a select menu', () => {
    const command = rolePanelCommand.toJSON();
    assert.equal(command.options?.length ?? 0, 0);

    const panel = formatSelfRolePanelMessage({
      guildName: 'Server',
      title: 'Pilih Role',
      description: null,
      mode: 'multiple',
      roles: [{ roleId: 'role-1', label: 'Member' }],
    });
    const component = panel.components[0]?.toJSON().components[0];

    assert.equal(component?.type, ComponentType.StringSelect);
    assert.equal(component?.custom_id, SELF_ROLE_SELECT_ID);
    assert.match(panel.embeds[0].data.description ?? '', /Member/);
    assert.doesNotMatch(panel.embeds[0].data.description ?? '', /<@&role-1>/);
    assert.doesNotMatch(
      panel.embeds[0].data.description ?? '',
      /Pilih satu atau beberapa role|Pilih ulang role/,
    );
  });

  it('creates a single self-role panel without a select menu', () => {
    const panel = formatSelfRolePanelMessage({
      guildName: 'Server',
      title: 'Pilih Warna',
      description: null,
      mode: 'single',
      roles: [{ roleId: 'role-1', label: '🔴 Red', emoji: '🔴' }],
      visuals: { actorUsername: 'Admin' },
    });

    assert.deepEqual(panel.components, []);
    assert.match(panel.embeds[0].data.description ?? '', /🔴 Red/);
    assert.doesNotMatch(panel.embeds[0].data.description ?? '', /🔴 \|/);
    assert.doesNotMatch(panel.embeds[0].data.description ?? '', /<@&role-1>/);
    assert.doesNotMatch(
      panel.embeds[0].data.description ?? '',
      /React dengan emoji|Gunakan reaction/,
    );
    assert.ok(panel.embeds[0].data.image?.url?.includes('/banners/embed-banner.gif'));
  });

  it('builds a role panel form with a mode selector', () => {
    const modal = buildRolePanelModal().toJSON();
    const formComponents = modal.components.flatMap((row) =>
      'component' in row && row.component ? [row.component] : [],
    );

    assert.equal(formComponents[0]?.type, ComponentType.ChannelSelect);
    assert.equal(formComponents[2]?.type, ComponentType.RoleSelect);
    assert.equal(formComponents[3]?.type, ComponentType.StringSelect);
    assert.deepEqual(
      parseRolePanelModalData({
        text: { title: 'Pilih Role', description: null },
        selects: {
          channel: ['channel-1'],
          roles: ['role-1', 'role-2'],
          mode: ['multiple'],
        },
      }),
      {
        channelId: 'channel-1',
        title: 'Pilih Role',
        description: null,
        rolesRaw: 'role-1 role-2',
        mode: 'multiple',
      },
    );
    assert.throws(() =>
      parseRolePanelModalData({
        text: {},
        selects: { channel: ['channel-1'], roles: ['role-1'] },
      }),
    );
  });
});
