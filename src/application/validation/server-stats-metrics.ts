import { ValidationError } from '../../domain/errors/domain-error.js';
import type {
  GuildCountsSnapshot,
  ServerStatMetric,
} from '../../domain/services/discord-gateway.js';
import { formatLowerMiddleDotWords } from './channel-naming.js';

export interface ServerStatMetricOption {
  key: ServerStatMetric;
  bit: number;
  label: string;
  emoji: string;
  description: string;
}

export const SERVER_STAT_METRICS: readonly ServerStatMetricOption[] = [
  {
    key: 'total_members',
    bit: 1 << 0,
    label: 'Members',
    emoji: '👥',
    description: 'Total seluruh member (human + bot)',
  },
  {
    key: 'humans',
    bit: 1 << 1,
    label: 'Humans',
    emoji: '🧑',
    description: 'Jumlah member manusia tanpa bot',
  },
  {
    key: 'bots',
    bit: 1 << 2,
    label: 'Bots',
    emoji: '🤖',
    description: 'Jumlah akun bot di server',
  },
  {
    key: 'online',
    bit: 1 << 3,
    label: 'Online',
    emoji: '🟢',
    description: 'Perkiraan member yang sedang aktif',
  },
  {
    key: 'role_members',
    bit: 1 << 4,
    label: 'Role',
    emoji: '🛡️',
    description: 'Jumlah member pemilik role khusus (pilih di Role Select)',
  },
  {
    key: 'no_role_members',
    bit: 1 << 5,
    label: 'No Role',
    emoji: '👤',
    description: 'Member manusia tanpa role tambahan selain @everyone',
  },
  {
    key: 'channels',
    bit: 1 << 6,
    label: 'Channels',
    emoji: '📁',
    description: 'Total channel & category server',
  },
  {
    key: 'roles',
    bit: 1 << 7,
    label: 'Roles',
    emoji: '🏷️',
    description: 'Total role yang ada di server',
  },
  {
    key: 'boosts',
    bit: 1 << 8,
    label: 'Boosts',
    emoji: '💎',
    description: 'Jumlah Server Boost aktif',
  },
];

export const DEFAULT_STATS_METRICS: ServerStatMetric[] = ['total_members', 'humans', 'bots'];

const METRIC_BY_KEY = new Map<ServerStatMetric, ServerStatMetricOption>(
  SERVER_STAT_METRICS.map((item) => [item.key, item]),
);

const LEGACY_STATS_COUNTERS: ReadonlyArray<{ prefix: string; metric: ServerStatMetric }> = [
  { prefix: '◈ Members: ', metric: 'total_members' },
  { prefix: '◈ Humans: ', metric: 'humans' },
  { prefix: '◈ Bots: ', metric: 'bots' },
];

export function parseStatsCounterChannelName(
  name: string,
): { metric: ServerStatMetric; roleLabel: string | null } | null {
  const legacyCounter = LEGACY_STATS_COUNTERS.find((item) => name.startsWith(item.prefix));
  if (legacyCounter) return { metric: legacyCounter.metric, roleLabel: null };

  const option = SERVER_STAT_METRICS.find((item) =>
    name.startsWith(`「${item.emoji}」│`),
  );
  if (!option) return null;

  const body = name.slice(`「${option.emoji}」│`.length);
  const separatorIndex = body.lastIndexOf(': ');
  if (separatorIndex <= 0) return null;

  return {
    metric: option.key,
    roleLabel: option.key === 'role_members' ? body.slice(0, separatorIndex) : null,
  };
}

export function encodeStatsMetricsMask(metrics: readonly ServerStatMetric[]): number {
  let mask = 0;
  for (const key of metrics) {
    const option = METRIC_BY_KEY.get(key);
    if (option) mask |= option.bit;
  }
  return mask;
}

export function decodeStatsMetricsMask(mask: number): ServerStatMetric[] {
  const safeMask = Number.isInteger(mask) && mask > 0 ? mask : 0;
  return SERVER_STAT_METRICS.filter((item) => (safeMask & item.bit) !== 0).map((item) => item.key);
}

export function parseStatsMetricKeys(rawValues: readonly string[]): ServerStatMetric[] {
  const valid = rawValues.filter((val): val is ServerStatMetric =>
    METRIC_BY_KEY.has(val as ServerStatMetric),
  );
  if (valid.length === 0) {
    throw new ValidationError('Pilih minimal 1 metrik stats yang valid.');
  }
  return [...new Set(valid)];
}

export function getMetricOption(key: ServerStatMetric): ServerStatMetricOption {
  return METRIC_BY_KEY.get(key) ?? SERVER_STAT_METRICS[0]!;
}

export function buildStatChannelDisplayName(
  metric: ServerStatMetric,
  counts: GuildCountsSnapshot,
): string {
  const opt = getMetricOption(metric);
  const prefix = `「${opt.emoji}」│`;
  if (metric === 'total_members') return `${prefix}members: ${counts.totalMembers}`;
  if (metric === 'humans') return `${prefix}humans: ${counts.humans}`;
  if (metric === 'bots') return `${prefix}bots: ${counts.bots}`;
  if (metric === 'online') return `${prefix}online: ${counts.onlineCount}`;
  if (metric === 'no_role_members') return `${prefix}no・role: ${counts.noRoleCount}`;
  if (metric === 'channels') return `${prefix}channels: ${counts.channelCount}`;
  if (metric === 'roles') return `${prefix}roles: ${counts.roleCount}`;
  if (metric === 'boosts') return `${prefix}boosts: ${counts.boostCount}`;

  const roleLabel = formatLowerMiddleDotWords(counts.targetRoleName ?? 'role', 'role').slice(0, 60);
  return `${prefix}${roleLabel}: ${counts.roleMembersCount ?? 0}`;
}

export function getStatMetricValue(
  metric: ServerStatMetric,
  counts: GuildCountsSnapshot,
): string {
  if (metric === 'total_members') return `${counts.totalMembers}`;
  if (metric === 'humans') return `${counts.humans}`;
  if (metric === 'bots') return `${counts.bots}`;
  if (metric === 'online') return `${counts.onlineCount}`;
  if (metric === 'no_role_members') return `${counts.noRoleCount}`;
  if (metric === 'channels') return `${counts.channelCount}`;
  if (metric === 'roles') return `${counts.roleCount}`;
  if (metric === 'boosts') return `${counts.boostCount} (Tier ${counts.boostTier})`;
  return `${counts.roleMembersCount ?? 0}`;
}
