import { VALID_PERMISSION_FLAGS } from '../../domain/entities/discord-permissions.js';
import { ValidationError } from '../../domain/errors/domain-error.js';
import type { PermissionOverwriteSpec } from '../../domain/services/discord-gateway.js';
import type { PlannedPermissionOverwrite } from '../../domain/services/structure-planner.js';

export { VALID_PERMISSION_FLAGS };

export type ChannelPreset = 'public' | 'private' | 'readonly' | 'staff-only';
export type RolePreset = 'admin' | 'mod' | 'member' | 'none';

const NORMALIZED_FLAG_MAP = new Map<string, string>(
  VALID_PERMISSION_FLAGS.map((flag) => [flag.toLowerCase(), flag]),
);

const ROLE_PRESETS: Record<RolePreset, string[]> = {
  admin: ['Administrator'],
  mod: [
    'ViewChannel',
    'SendMessages',
    'ReadMessageHistory',
    'ManageMessages',
    'KickMembers',
    'ModerateMembers',
    'MuteMembers',
    'MoveMembers',
  ],
  member: [
    'ViewChannel',
    'SendMessages',
    'ReadMessageHistory',
    'EmbedLinks',
    'AttachFiles',
    'AddReactions',
    'Connect',
    'Speak',
    'UseApplicationCommands',
  ],
  none: [],
};

function normalizeToken(raw: string): string {
  return raw.trim().replace(/[\s_-]+/g, '').toLowerCase();
}

export function parsePermissionList(raw: string | null | undefined): string[] {
  if (!raw || raw.trim().length === 0) return [];

  const tokens = raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);

  const resolved = new Set<string>();

  for (const token of tokens) {
    const normalized = normalizeToken(token);
    const presetFlags = ROLE_PRESETS[normalized as RolePreset];
    if (presetFlags) {
      for (const flag of presetFlags) resolved.add(flag);
      continue;
    }

    const canonical = NORMALIZED_FLAG_MAP.get(normalized);
    if (!canonical) {
      throw new ValidationError(
        `Permission \`${token}\` tidak dikenal. Contoh valid: \`ViewChannel, SendMessages, ManageMessages, KickMembers, Connect, Administrator\` atau preset \`admin\`, \`mod\`, \`member\`, \`none\`.`,
      );
    }
    resolved.add(canonical);
  }

  return [...resolved];
}

export function buildChannelOverwrites(params: {
  everyoneRoleId: string;
  preset: ChannelPreset | null;
  targetRoleId: string | null;
  allowRaw: string | null;
  denyRaw: string | null;
}): PermissionOverwriteSpec[] {
  const allow = parsePermissionList(params.allowRaw);
  const deny = parsePermissionList(params.denyRaw);
  const overwriteMap = new Map<string, { allow: Set<string>; deny: Set<string> }>();

  const ensureEntry = (roleId: string) => {
    let entry = overwriteMap.get(roleId);
    if (!entry) {
      entry = { allow: new Set<string>(), deny: new Set<string>() };
      overwriteMap.set(roleId, entry);
    }
    return entry;
  };

  if (params.preset === 'private' || params.preset === 'staff-only') {
    const everyone = ensureEntry(params.everyoneRoleId);
    everyone.deny.add('ViewChannel');
    if (params.targetRoleId && params.targetRoleId !== params.everyoneRoleId) {
      const target = ensureEntry(params.targetRoleId);
      target.allow.add('ViewChannel');
      target.allow.add('SendMessages');
      target.allow.add('ReadMessageHistory');
    }
  } else if (params.preset === 'readonly') {
    const everyone = ensureEntry(params.everyoneRoleId);
    everyone.allow.add('ViewChannel');
    everyone.allow.add('ReadMessageHistory');
    everyone.deny.add('SendMessages');
    everyone.deny.add('CreatePublicThreads');
    everyone.deny.add('CreatePrivateThreads');
    if (params.targetRoleId && params.targetRoleId !== params.everyoneRoleId) {
      const target = ensureEntry(params.targetRoleId);
      target.allow.add('ViewChannel');
      target.allow.add('SendMessages');
    }
  } else if (params.preset === 'public') {
    const everyone = ensureEntry(params.everyoneRoleId);
    everyone.allow.add('ViewChannel');
  }

  if (allow.length > 0 || deny.length > 0) {
    const targetId = params.targetRoleId ?? params.everyoneRoleId;
    const entry = ensureEntry(targetId);
    for (const flag of allow) {
      entry.deny.delete(flag);
      entry.allow.add(flag);
    }
    for (const flag of deny) {
      entry.allow.delete(flag);
      entry.deny.add(flag);
    }
  }

  return [...overwriteMap.entries()].map(([targetId, spec]) => ({
    targetId,
    targetType: 'role',
    allow: [...spec.allow],
    deny: [...spec.deny],
  }));
}

export function sanitizePlannedOverwrites(
  planned: PlannedPermissionOverwrite[],
  validRoleIds: Set<string>,
): PermissionOverwriteSpec[] {
  const result: PermissionOverwriteSpec[] = [];

  for (const item of planned) {
    if (!validRoleIds.has(item.roleId)) continue;
    const allow = parsePermissionList(item.allow.join(','));
    const denySet = new Set(parsePermissionList(item.deny.join(',')));
    for (const flag of allow) denySet.delete(flag);
    const deny = [...denySet];
    if (allow.length === 0 && deny.length === 0) continue;

    result.push({
      targetId: item.roleId,
      targetType: 'role',
      allow,
      deny,
    });
  }

  return result;
}
