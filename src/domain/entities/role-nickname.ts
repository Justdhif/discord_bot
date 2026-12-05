export type NicknameTagPosition = 'prefix' | 'suffix';

export interface RoleNicknameRule {
  guildId: string;
  roleId: string;
  tag: string;
  position: NicknameTagPosition;
}

const DISCORD_NICKNAME_MAX_LENGTH = 32;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stripKnownTags(displayName: string, rules: readonly RoleNicknameRule[]): string {
  const uniqueTags = [...new Set(rules.map((r) => r.tag.trim()).filter(Boolean))].sort(
    (a, b) => b.length - a.length,
  );
  if (uniqueTags.length === 0) return displayName.trim();

  let current = displayName.trim();
  let changed = true;
  while (changed) {
    changed = false;
    for (const tag of uniqueTags) {
      const escaped = escapeRegExp(tag);
      const leading = new RegExp(`^${escaped}(?:\\s+|$)`);
      const trailing = new RegExp(`(?:^|\\s+)${escaped}$`);
      if (leading.test(current)) {
        current = current.replace(leading, '').trim();
        changed = true;
      }
      if (trailing.test(current)) {
        current = current.replace(trailing, '').trim();
        changed = true;
      }
    }
  }

  return current || displayName.trim();
}

export function computeTaggedNickname(params: {
  currentDisplayName: string;
  memberRoleIds: readonly string[];
  rules: readonly RoleNicknameRule[];
  rolePositions?: ReadonlyMap<string, number>;
  maxLength?: number;
}): string | null {
  const maxLength = params.maxLength ?? DISCORD_NICKNAME_MAX_LENGTH;
  const roleSet = new Set(params.memberRoleIds);
  const activeRules = params.rules
    .filter((rule) => roleSet.has(rule.roleId))
    .sort((a, b) => {
      const posDiff =
        (params.rolePositions?.get(b.roleId) ?? 0) - (params.rolePositions?.get(a.roleId) ?? 0);
      return posDiff !== 0 ? posDiff : a.roleId.localeCompare(b.roleId);
    });

  const baseName = stripKnownTags(params.currentDisplayName, params.rules);
  const prefixes = activeRules
    .filter((r) => r.position === 'prefix')
    .map((r) => r.tag.trim())
    .filter(Boolean);
  const suffixes = activeRules
    .filter((r) => r.position === 'suffix')
    .map((r) => r.tag.trim())
    .filter(Boolean);

  const prefixText = prefixes.length > 0 ? `${prefixes.join(' ')} ` : '';
  const suffixText = suffixes.length > 0 ? ` ${suffixes.join(' ')}` : '';
  const reservedLength = [...prefixText].length + [...suffixText].length;

  let nextName: string;
  if (reservedLength >= maxLength) {
    nextName = [...`${prefixText}${suffixText}`.trim()].slice(0, maxLength).join('');
  } else {
    const available = maxLength - reservedLength;
    const clippedBase = [...baseName].slice(0, available).join('').trim();
    nextName = `${prefixText}${clippedBase}${suffixText}`.trim();
  }

  if (!nextName || nextName === params.currentDisplayName) {
    return null;
  }
  return nextName;
}
