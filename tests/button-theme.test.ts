import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ButtonStyle } from 'discord.js';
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
});
