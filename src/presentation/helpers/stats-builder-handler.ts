import type {
  ActionRowBuilder,
  ButtonBuilder,
  EmbedBuilder,
  RoleSelectMenuBuilder,
  StringSelectMenuBuilder,
} from 'discord.js';
import {
  assertCommandAllowed,
} from '../../application/validation/command-access.js';
import {
  decodeStatsMetricsMask,
  DEFAULT_STATS_METRICS,
  parseStatsMetricKeys,
} from '../../application/validation/server-stats-metrics.js';
import {
  PermissionError,
  ValidationError,
} from '../../domain/errors/domain-error.js';
import type { ServerStatMetric } from '../../domain/services/discord-gateway.js';
import { COMMAND_REQUIRED_PERMISSIONS } from '../commands/command-permissions.js';
import type { AppUseCases } from '../commands/command-types.js';
import {
  formatCustomStatsCreatedEmbed,
  formatServerStatsEmbed,
  formatStatsBuilderMessage,
} from '../formatters/admin.formatter.js';

export type StatsComponentAction = 'metrics' | 'role' | 'apply' | 'preview';

export function isStatsUpdateAction(customId: string): boolean {
  return customId.startsWith('stats:metrics:') || customId.startsWith('stats:role:');
}

export function applyStatsBuilderUiSelection(params: {
  guildName: string;
  actorId: string;
  customId: string;
  values: string[];
}): {
  embeds: EmbedBuilder[];
  components: Array<
    | ActionRowBuilder<StringSelectMenuBuilder>
    | ActionRowBuilder<RoleSelectMenuBuilder>
    | ActionRowBuilder<ButtonBuilder>
  >;
} {
  const parts = params.customId.split(':');
  const action = parts[1] as StatsComponentAction | undefined;
  const ownerId = parts[2] ?? '';

  if (!ownerId || params.actorId !== ownerId) {
    throw new PermissionError('Jalankan `/setup-stats` sendiri untuk mengubah konfigurasi stats.');
  }

  if (action === 'metrics') {
    const roleToken = parts[3] ?? '0';
    const roleId = roleToken !== '0' ? roleToken : null;
    const nextMetrics = parseStatsMetricKeys(params.values);
    return formatStatsBuilderMessage(params.guildName, ownerId, nextMetrics, roleId);
  }

  if (action === 'role') {
    const mask = Number(parts[3] ?? '0');
    const decoded = decodeStatsMetricsMask(mask);
    const baseMetrics: ServerStatMetric[] =
      decoded.length > 0 ? decoded : [...DEFAULT_STATS_METRICS];
    const selectedRoleId = params.values[0] ?? null;

    let nextMetrics: ServerStatMetric[];
    if (selectedRoleId) {
      nextMetrics = baseMetrics.includes('role_members')
        ? baseMetrics
        : [...baseMetrics, 'role_members'];
    } else {
      const withoutRole = baseMetrics.filter((m) => m !== 'role_members');
      nextMetrics = withoutRole.length > 0 ? withoutRole : [...DEFAULT_STATS_METRICS];
    }

    return formatStatsBuilderMessage(params.guildName, ownerId, nextMetrics, selectedRoleId);
  }

  throw new ValidationError('Aksi update builder stats tidak valid.');
}

export async function handleStatsBuilderComponent(params: {
  guildId: string;
  guildName: string;
  actorId: string;
  memberPermissionBits: bigint | null;
  customId: string;
  values: string[];
  useCases: AppUseCases;
}): Promise<{
  mode: 'update' | 'reply';
  embeds: EmbedBuilder[];
  components?: Array<
    | ActionRowBuilder<StringSelectMenuBuilder>
    | ActionRowBuilder<RoleSelectMenuBuilder>
    | ActionRowBuilder<ButtonBuilder>
  >;
}> {
  assertCommandAllowed({
    userId: params.actorId,
    memberPermissionBits: params.memberPermissionBits,
    requiredPermissionBit: COMMAND_REQUIRED_PERMISSIONS['setup-stats'] ?? null,
    policy: params.useCases.accessPolicy,
  });

  if (isStatsUpdateAction(params.customId)) {
    const panel = applyStatsBuilderUiSelection({
      guildName: params.guildName,
      actorId: params.actorId,
      customId: params.customId,
      values: params.values,
    });
    return { mode: 'update', ...panel };
  }

  const parts = params.customId.split(':');
  const action = parts[1] as StatsComponentAction | undefined;
  const ownerId = parts[2] ?? '';

  if (!ownerId || params.actorId !== ownerId) {
    throw new PermissionError('Jalankan `/setup-stats` sendiri untuk mengubah konfigurasi stats.');
  }

  if (action === 'preview' || action === 'apply') {
    const mask = Number(parts[3] ?? '0');
    const roleToken = parts[4] ?? '0';
    const roleId = roleToken !== '0' ? roleToken : null;
    const metrics = decodeStatsMetricsMask(mask);

    if (metrics.length === 0) {
      throw new ValidationError('Pilih minimal 1 metrik stats terlebih dahulu.');
    }

    if (action === 'preview') {
      if (metrics.includes('role_members') && !roleId) {
        throw new ValidationError(
          'Pilih role khusus pada menu Role Select untuk preview metrik **Role Holders**.',
        );
      }
      const counts = await params.useCases.configureGuild.getServerStatsSnapshot(
        params.guildId,
        roleId,
      );
      return {
        mode: 'reply',
        embeds: [formatServerStatsEmbed(counts, metrics)],
      };
    }

    const created = await params.useCases.configureGuild.setupCustomServerStats(
      params.guildId,
      metrics,
      roleId,
    );
    return {
      mode: 'reply',
      embeds: [formatCustomStatsCreatedEmbed(created)],
    };
  }

  throw new ValidationError('Komponen builder stats tidak dikenali.');
}
