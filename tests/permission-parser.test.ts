import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  parseOptionalHexColor,
  parseRoleIdsInput,
} from '../src/application/validation/input-guards.js';
import {
  buildChannelOverwrites,
  parsePermissionList,
} from '../src/application/validation/permission-parser.js';
import { ValidationError } from '../src/domain/errors/domain-error.js';

describe('validation and permission parser', () => {
  it('parses case-insensitive permissions and presets', () => {
    const flags = parsePermissionList('view_channel, send messages, mod');
    assert.ok(flags.includes('ViewChannel'));
    assert.ok(flags.includes('SendMessages'));
    assert.ok(flags.includes('KickMembers'));
  });

  it('rejects unknown permission flags with ValidationError', () => {
    assert.throws(
      () => parsePermissionList('ViewChannel, FlyToMoon'),
      (error) => error instanceof ValidationError,
    );
  });

  it('builds private channel overwrites with explicit overrides', () => {
    const overwrites = buildChannelOverwrites({
      everyoneRoleId: 'everyone',
      preset: 'private',
      targetRoleId: 'staff',
      allowRaw: 'ManageMessages',
      denyRaw: 'SendMessages',
    });

    const everyone = overwrites.find((o) => o.targetId === 'everyone');
    const staff = overwrites.find((o) => o.targetId === 'staff');

    assert.ok(everyone?.deny.includes('ViewChannel'));
    assert.ok(staff?.allow.includes('ViewChannel'));
    assert.ok(staff?.allow.includes('ManageMessages'));
    assert.ok(staff?.deny.includes('SendMessages'));
    assert.ok(!staff?.allow.includes('SendMessages'));
  });

  it('validates hex colors and deduplicates role mentions', () => {
    assert.equal(parseOptionalHexColor('#38BDF8'), 0x38bdf8);
    assert.throws(
      () => parseOptionalHexColor('not-hex'),
      (error) => error instanceof ValidationError,
    );

    const ids = parseRoleIdsInput('<@&123456789012345678> <@&123456789012345678>, 987654321098765432', 5);
    assert.deepEqual(ids, ['123456789012345678', '987654321098765432']);
  });
});
