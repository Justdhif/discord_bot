import {
  ActionRowBuilder,
  ButtonBuilder,
  ChannelSelectMenuBuilder,
  ChannelType,
  type EmbedBuilder,
  RoleSelectMenuBuilder,
  StringSelectMenuBuilder,
} from 'discord.js';
import {
  encodeStatsMetricsMask,
  getMetricOption,
  getStatMetricValue,
  SERVER_STAT_METRICS,
} from '../../application/validation/server-stats-metrics.js';
import type {
  BotActivityKind,
  BotPresenceConfig,
  BotPresenceStatus,
} from '../../domain/entities/bot-profile.js';
import type { GuildConfig } from '../../domain/entities/guild-config.js';
import type { RoleNicknameRule } from '../../domain/entities/role-nickname.js';
import type {
  SelfRoleItem,
  SelfRolePanelMode,
} from '../../domain/entities/self-role-panel.js';
import type {
  CleanupChannelsResult,
  CreatedChannelResult,
  CreatedCustomStatsResult,
  CreatedRoleResult,
  GuildCountsSnapshot,
  ServerStatMetric,
} from '../../domain/services/discord-gateway.js';
import {
  applyPublicEmbedVisuals,
  badge,
  createThemeEmbed,
  GLYPHS,
  type PublicEmbedVisuals,
  resolveDefaultEmbedBannerGifUrl,
  sectionLabel,
  subtext,
} from '../theme/bot-theme.js';
import { createInteractiveButton } from '../theme/button-theme.js';

export const SELF_ROLE_BUTTON_PREFIX = 'selfrole:toggle:';
export const SELF_ROLE_SELECT_ID = 'selfrole:select';
export const STATS_BUILDER_PREFIX = 'stats:';

export function formatServerStatsEmbed(
  counts: GuildCountsSnapshot,
  selectedMetrics?: ServerStatMetric[],
  visuals?: PublicEmbedVisuals,
): EmbedBuilder {
  const embed = applyPublicEmbedVisuals(
    createThemeEmbed('surface', 'Server Statistics', GLYPHS.anchor),
    visuals,
  ).setDescription(
    [
      `${badge(counts.guildName)}`,
      '',
      subtext('Ringkasan metrik member & struktur server saat ini'),
    ].join('\n'),
  );

  if (selectedMetrics && selectedMetrics.length > 0) {
    return embed.addFields(
      selectedMetrics.map((metric) => {
        const opt = getMetricOption(metric);
        const title =
          metric === 'role_members' && counts.targetRoleName
            ? `${opt.emoji} ${counts.targetRoleName}`
            : `${opt.emoji} ${opt.label}`;
        return {
          name: title,
          value: `\`${getStatMetricValue(metric, counts)}\``,
          inline: true,
        };
      }),
    );
  }

  const fields = [
    { name: '👥 Total Members', value: `\`${counts.totalMembers}\``, inline: true },
    { name: '🧑 Humans', value: `\`${counts.humans}\``, inline: true },
    { name: '🤖 Bots', value: `\`${counts.bots}\``, inline: true },
    { name: '🟢 Online', value: `\`${counts.onlineCount}\``, inline: true },
    { name: '👤 No Role', value: `\`${counts.noRoleCount}\``, inline: true },
    { name: '📁 Channels', value: `\`${counts.channelCount}\``, inline: true },
    { name: '🏷️ Roles', value: `\`${counts.roleCount}\``, inline: true },
    { name: '💎 Boosts', value: `\`${counts.boostCount}\` (Tier ${counts.boostTier})`, inline: true },
  ];

  if (counts.targetRoleName && counts.roleMembersCount !== null) {
    fields.push({
      name: `🛡️ ${counts.targetRoleName}`,
      value: `\`${counts.roleMembersCount}\``,
      inline: true,
    });
  }

  return embed.addFields(fields);
}

export function formatStatsBuilderMessage(
  guildName: string,
  ownerId: string,
  metrics: ServerStatMetric[],
  targetRoleId: string | null,
): {
  embeds: [EmbedBuilder];
  components: Array<
    | ActionRowBuilder<StringSelectMenuBuilder>
    | ActionRowBuilder<RoleSelectMenuBuilder>
    | ActionRowBuilder<ButtonBuilder>
  >;
} {
  const mask = encodeStatsMetricsMask(metrics);
  const roleToken = targetRoleId ?? '0';

  const selectedLines = metrics.map((key) => {
    const opt = getMetricOption(key);
    const suffix =
      key === 'role_members'
        ? targetRoleId
          ? ` (<@&${targetRoleId}>)`
          : ' _(pilih role di bawah)_'
        : '';
    return `${GLYPHS.pointer} ${opt.emoji} **${opt.label}**${suffix}`;
  });

  const roleSummary = targetRoleId ? `<@&${targetRoleId}>` : '`Belum dipilih (opsional)`';

  const embed = createThemeEmbed('info', 'Server Stats Builder', GLYPHS.spark).setDescription(
    [
      `${badge(guildName)} ${badge(`${metrics.length} metrics`)}`,
      '',
      sectionLabel('pilihan stats aktif'),
      ...selectedLines,
      '',
      `${GLYPHS.branch} **Role Khusus:** ${roleSummary}`,
      '',
      subtext('Pilih metrik & role di bawah, lalu klik Create Stats Channels atau Preview Summary.'),
    ].join('\n'),
  );

  const metricsMenu = new StringSelectMenuBuilder()
    .setCustomId(`stats:metrics:${ownerId}:${roleToken}`)
    .setPlaceholder('Pilih metrik stats yang ingin ditampilkan...')
    .setMinValues(1)
    .setMaxValues(SERVER_STAT_METRICS.length)
    .addOptions(
      SERVER_STAT_METRICS.map((opt) => ({
        label: opt.label,
        value: opt.key,
        description: opt.description.slice(0, 100),
        emoji: opt.emoji,
        default: metrics.includes(opt.key),
      })),
    );

  const roleMenu = new RoleSelectMenuBuilder()
    .setCustomId(`stats:role:${ownerId}:${mask}`)
    .setPlaceholder('Pilih role khusus (untuk metrik Role Holders)...')
    .setMinValues(1)
    .setMaxValues(1);
  if (targetRoleId) {
    roleMenu.setDefaultRoles(targetRoleId);
  }

  const buttons = new ActionRowBuilder<ButtonBuilder>().addComponents(
    createInteractiveButton(`stats:apply:${ownerId}:${mask}:${roleToken}`, '✅'),
    createInteractiveButton(`stats:preview:${ownerId}:${mask}:${roleToken}`, '📊'),
  );

  return {
    embeds: [embed],
    components: [
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(metricsMenu),
      new ActionRowBuilder<RoleSelectMenuBuilder>().addComponents(roleMenu),
      buttons,
    ],
  };
}

export function formatCustomStatsCreatedEmbed(result: CreatedCustomStatsResult): EmbedBuilder {
  const channelLines = result.channels.map(
    (ch) => `${GLYPHS.branch} <#${ch.channelId}> (\`${ch.name}\`)`,
  );

  return createThemeEmbed('success', 'Server Stats Created', GLYPHS.check).setDescription(
    [
      `${badge(result.counts.guildName)} ${badge(`${result.channels.length} counters`)}`,
      '',
      `${GLYPHS.pointer} **Category:** **${result.categoryName}**`,
      ...channelLines,
      '',
      subtext('Counter voice channel terkunci dan siap menampilkan statistik server.'),
    ].join('\n'),
  );
}

export function formatSetupStatusEmbed(
  guildName: string,
  config: GuildConfig,
): EmbedBuilder {
  const ch = (id: string | null) => (id ? `<#${id}>` : '`Not set`');
  const rl = (id: string | null) => (id ? `<@&${id}>` : '`Not set`');

  return createThemeEmbed('info', 'Bot Configuration', GLYPHS.anchor).setDescription(
    [
      `${badge(guildName)}`,
      '',
      sectionLabel('verification'),
      `${GLYPHS.pointer} **Verify Channel:** ${ch(config.verifyChannelId)} ${GLYPHS.dot} Role: ${rl(config.verifyRoleId)}`,
      '',
      GLYPHS.divider,
      sectionLabel('server stats'),
      `${GLYPHS.pointer} ${ch(config.statsTotalChannelId)} ${GLYPHS.dot} ${ch(config.statsHumansChannelId)} ${GLYPHS.dot} ${ch(config.statsBotsChannelId)}`,
      '',
      subtext('Gunakan /setup-verify atau /setup-stats untuk mengubah konfigurasi.'),
    ].join('\n'),
  );
}

function formatSingleChannelEmbed(
  result: CreatedChannelResult,
  title: string,
  footerNote: string,
  reasoning: string | null = null,
): EmbedBuilder {
  const targetRef = `<#${result.channelId}>`;
  const parentRef = result.parentId ? `<#${result.parentId}>` : '`Top-level`';
  const headerBadge = reasoning
    ? `${badge(result.kind)} ${badge('ai styled')}`
    : `${badge(result.kind)}`;

  const lines = [
    headerBadge,
    '',
    `${GLYPHS.pointer} **Target:** ${targetRef} (\`${result.name}\`)`,
    `${GLYPHS.branch} **Parent Category:** ${parentRef}`,
  ];

  if (reasoning) {
    lines.push(`${GLYPHS.branch} **AI Note:** ${reasoning}`);
  }

  lines.push('', subtext(footerNote));
  return createThemeEmbed('success', title, GLYPHS.check).setDescription(lines.join('\n'));
}

export function formatEditedChannelEmbed(
  result: CreatedChannelResult,
  reasoning: string | null = null,
): EmbedBuilder {
  const title = result.kind === 'category' ? 'Category Updated' : 'Channel Updated';
  return formatSingleChannelEmbed(
    result,
    title,
    'Perubahan channel/category berhasil diterapkan.',
    reasoning,
  );
}

export function formatCreatedChannelsEmbed(
  results: CreatedChannelResult[],
  reasonings: string[] = [],
): EmbedBuilder {
  const first = results[0];

  if (results.length === 1 && first) {
    return formatSingleChannelEmbed(
      first,
      'Channel Created',
      'Permission overwrites sudah diterapkan sesuai konfigurasi.',
      reasonings[0] ?? null,
    );
  }

  const lines = [
    `${badge(`${results.length} items`)} ${badge('ai styled')}`,
    '',
    ...results.map((item, idx) => {
      const isChildUnderCreatedCategory =
        item.kind !== 'category' &&
        item.parentId !== null &&
        results.some((candidate) => candidate.kind === 'category' && candidate.channelId === item.parentId);

      if (isChildUnderCreatedCategory) {
        return `${GLYPHS.branch} <#${item.channelId}> (\`${item.kind}\`)`;
      }

      const parentRef = item.parentId ? ` ${GLYPHS.dot} <#${item.parentId}>` : '';
      const note = reasonings[idx] ? `\n${GLYPHS.branch} ${reasonings[idx]}` : '';
      return `${GLYPHS.pointer} <#${item.channelId}> (\`${item.kind}\`)${parentRef}${note}`;
    }),
    '',
    subtext('Seluruh channel/category dan permission sudah diterapkan.'),
  ];

  return createThemeEmbed('success', 'Channels Created', GLYPHS.check).setDescription(lines.join('\n'));
}

function formatSingleRoleEmbed(
  result: CreatedRoleResult,
  title: string,
  footerNote: string,
  reasoning: string | null = null,
): EmbedBuilder {
  const permsSummary =
    result.permissions.length > 0
      ? result.permissions.map((p) => `\`${p}\``).join(', ')
      : '`Default (No extra permissions)`';
  const colorLabel =
    result.colorHex !== null
      ? `\`#${result.colorHex.toString(16).padStart(6, '0').toUpperCase()}\``
      : '`Default`';
  const headerBadge = reasoning
    ? `${badge('role builder')} ${badge('ai styled')}`
    : `${badge('role builder')}`;

  const lines = [
    headerBadge,
    '',
    `${GLYPHS.pointer} **Role:** <@&${result.roleId}> (\`${result.name}\`)`,
    `${GLYPHS.branch} **Color:** ${colorLabel}`,
    `${GLYPHS.branch} **Permissions:** ${permsSummary}`,
  ];

  if (typeof result.position === 'number') {
    lines.push(`${GLYPHS.branch} **Posisi:** \`#${result.position}\``);
  }

  if (reasoning) {
    lines.push(`${GLYPHS.branch} **AI Note:** ${reasoning}`);
  }

  lines.push('', subtext(footerNote));
  return createThemeEmbed('success', title, GLYPHS.check).setDescription(lines.join('\n'));
}

export function formatEditedRoleEmbed(
  result: CreatedRoleResult,
  reasoning: string | null = null,
): EmbedBuilder {
  return formatSingleRoleEmbed(
    result,
    'Role Updated',
    'Perubahan role berhasil diterapkan.',
    reasoning,
  );
}

export function formatCreatedRolesEmbed(
  results: CreatedRoleResult[],
  reasonings: string[] = [],
): EmbedBuilder {
  const first = results[0];

  if (results.length === 1 && first) {
    return formatSingleRoleEmbed(
      first,
      'Role Created',
      'Role siap digunakan atau dipasang ke panel self-role.',
      reasonings[0] ?? null,
    );
  }

  const lines = [
    `${badge(`${results.length} roles`)} ${badge('ai styled')}`,
    '',
    ...results.map((item, idx) => {
      const color =
        item.colorHex !== null
          ? `\`#${item.colorHex.toString(16).padStart(6, '0').toUpperCase()}\``
          : '`Default`';
      const perms =
        item.permissions.length > 0
          ? item.permissions.map((p) => `\`${p}\``).join(', ')
          : '`Default`';
      const note = reasonings[idx] ? `\n${GLYPHS.branch} ${reasonings[idx]}` : '';
      return `${GLYPHS.pointer} <@&${item.roleId}> ${GLYPHS.dot} ${color}\n${GLYPHS.branch} **Perms:** ${perms}${note}`;
    }),
    '',
    subtext('Seluruh role siap digunakan atau dipasang ke panel self-role.'),
  ];

  return createThemeEmbed('success', 'Roles Created', GLYPHS.check).setDescription(lines.join('\n'));
}

export function formatSelfRolePanelMessage(params: {
  guildName: string;
  title: string;
  description: string | null;
  mode: SelfRolePanelMode;
  roles: SelfRoleItem[];
  visuals?: PublicEmbedVisuals;
}): {
  embeds: [EmbedBuilder];
  components: Array<ActionRowBuilder<ButtonBuilder> | ActionRowBuilder<StringSelectMenuBuilder>>;
} {
  const roleLines = params.roles.map((item) => {
    if (!item.emoji) return item.label;

    const displayEmoji = item.emoji === '\u2764' ? '\u2764\uFE0F' : item.emoji;
    return `${displayEmoji} ${item.label.replace(item.emoji, '').trim()}`;
  });
  const description = params.description?.trim();

  const embed = applyPublicEmbedVisuals(
    createThemeEmbed('surface', params.title, GLYPHS.spark),
    params.visuals,
  ).setDescription(
    [
      `${badge(params.guildName)}`,
      ...(description ? ['', description] : []),
      '',
      ...roleLines,
    ].join('\n'),
  );

  if (params.mode === 'button') {
    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      params.roles.map((item) =>
        createInteractiveButton(
          `${SELF_ROLE_BUTTON_PREFIX}${item.roleId}`,
          '🏷️',
          item.label,
        ),
      ),
    );
    return { embeds: [embed], components: [row] };
  }

  if (params.mode === 'single') {
    return { embeds: [embed], components: [] };
  }

  const select = new StringSelectMenuBuilder()
    .setCustomId(SELF_ROLE_SELECT_ID)
    .setPlaceholder('Pilih satu atau beberapa role...')
    .setMinValues(1)
    .setMaxValues(params.roles.length)
    .addOptions(
      params.roles.map((item) => ({
        label: item.label,
        value: item.roleId,
      })),
    );

  return {
    embeds: [embed],
    components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)],
  };
}

export function formatKickEmbed(
  targetTag: string,
  targetId: string,
  actorId: string,
  reason: string,
  visuals?: PublicEmbedVisuals,
): EmbedBuilder {
  return applyPublicEmbedVisuals(
    createThemeEmbed('warning', 'Member Kicked', GLYPHS.warn),
    visuals,
  ).setDescription(
    [
      `${badge('moderation')}`,
      '',
      `${GLYPHS.pointer} **Target:** **${targetTag}** (\`${targetId}\`)`,
      `${GLYPHS.branch} **Moderator:** <@${actorId}>`,
      `${GLYPHS.branch} **Alasan:** ${reason}`,
      '',
      subtext('Tindakan tercatat pada audit log server.'),
    ].join('\n'),
  );
}

const STATUS_LABELS: Record<BotPresenceStatus, string> = {
  online: 'Online',
  idle: 'Idle',
  dnd: 'Do Not Disturb',
  invisible: 'Invisible',
};

const ACTIVITY_LABELS: Record<BotActivityKind, string> = {
  playing: 'Playing',
  listening: 'Listening to',
  watching: 'Watching',
  competing: 'Competing in',
  custom: 'Custom',
};

export function formatBotNameEmbed(
  scope: 'global' | 'nickname',
  name: string | null,
  guildName: string,
): EmbedBuilder {
  const scopeLabel = scope === 'global' ? 'Global Username' : `Server Nickname (${guildName})`;
  const displayValue = name ? `**${name}**` : '`Reset ke username asli`';

  return createThemeEmbed('success', 'Bot Name Updated', GLYPHS.check).setDescription(
    [
      `${badge('bot profile')} ${badge(scope)}`,
      '',
      `${GLYPHS.pointer} **Scope:** \`${scopeLabel}\``,
      `${GLYPHS.branch} **Nama:** ${displayValue}`,
      '',
      subtext(
        scope === 'global'
          ? 'Username global diperbarui (Discord membatasi perubahan terlalu sering).'
          : 'Nickname bot hanya berubah di server ini.',
      ),
    ].join('\n'),
  );
}

export function formatBotAvatarEmbed(avatarUrl: string, reset: boolean): EmbedBuilder {
  const embed = createThemeEmbed('success', 'Bot Avatar Updated', GLYPHS.check)
    .setDescription(
      [
        `${badge('bot profile')} ${badge('avatar')}`,
        '',
        `${GLYPHS.pointer} **Status:** ${reset ? '`Reset ke default`' : '`PP baru terpasang`'}`,
        '',
        subtext('Foto profil global bot telah diperbarui.'),
      ].join('\n'),
    )
    .setThumbnail(avatarUrl);

  return embed;
}

export function formatBotBannerEmbed(bannerUrl: string | null, reset: boolean): EmbedBuilder {
  const embed = createThemeEmbed('success', 'Bot Banner Updated', GLYPHS.check).setDescription(
    [
      `${badge('bot profile')} ${badge('banner')}`,
      '',
      `${GLYPHS.pointer} **Status:** ${reset ? '`Banner dihapus`' : '`Banner baru terpasang`'}`,
      '',
      subtext('Banner profil global bot telah diperbarui.'),
    ].join('\n'),
  );

  if (bannerUrl && !reset) {
    embed.setImage(bannerUrl);
  }
  return embed;
}

export function formatBotPresenceEmbed(config: BotPresenceConfig): EmbedBuilder {
  const activityValue = config.activityText
    ? `**${ACTIVITY_LABELS[config.activityType ?? 'playing']}** \`${config.activityText}\``
    : '`Tidak ada aktivitas`';

  return createThemeEmbed('success', 'Bot Status Updated', GLYPHS.check).setDescription(
    [
      `${badge('bot profile')} ${badge('presence')}`,
      '',
      `${GLYPHS.pointer} **Status:** \`${STATUS_LABELS[config.status]}\``,
      `${GLYPHS.branch} **Aktivitas:** ${activityValue}`,
      '',
      subtext('Status tersimpan di database dan otomatis dipulihkan saat bot restart.'),
    ].join('\n'),
  );
}

export function formatEmbedBannerUpdatedEmbed(bannerUrl: string | null): EmbedBuilder {
  const isCustom = bannerUrl !== null;
  const previewUrl = bannerUrl ?? resolveDefaultEmbedBannerGifUrl();

  return createThemeEmbed(
    'success',
    isCustom ? 'Embed Banner Updated' : 'Embed Banner Reset',
    GLYPHS.spark,
  )
    .setDescription(
      [
        `${badge('embed visual')} ${badge(isCustom ? 'custom' : 'default')}`,
        '',
        `${GLYPHS.pointer} **Mode:** \`${isCustom ? 'Custom Banner' : 'Default Bot Banner'}\``,
        `${GLYPHS.branch} **Preview:** Tampil di bawah ini`,
        '',
        subtext('Semua embed publik berikutnya di server ini otomatis memakai banner tersebut.'),
      ].join('\n'),
    )
    .setImage(previewUrl);
}

export function formatRoleNicknameRuleEmbed(rule: RoleNicknameRule): EmbedBuilder {
  const posLabel = rule.position === 'prefix' ? 'Depan (Prefix)' : 'Belakang (Suffix)';
  return createThemeEmbed('success', 'Nickname Tag Saved', GLYPHS.check).setDescription(
    [
      `${badge('nickname')} ${badge(rule.position)}`,
      '',
      `${GLYPHS.pointer} **Role:** <@&${rule.roleId}>`,
      `${GLYPHS.branch} **Tag:** \`${rule.tag}\``,
      `${GLYPHS.branch} **Posisi:** \`${posLabel}\``,
      '',
      subtext('Otomatis diterapkan ke nickname member saat role ini dimiliki/diubah.'),
    ].join('\n'),
  );
}

export function formatRoleNicknameRemovedEmbed(roleId: string): EmbedBuilder {
  return createThemeEmbed('success', 'Nickname Tag Removed', GLYPHS.check).setDescription(
    [
      badge('nickname'),
      '',
      `${GLYPHS.pointer} **Role:** <@&${roleId}>`,
      '',
      subtext('Aturan tag nickname untuk role ini telah dihapus.'),
    ].join('\n'),
  );
}

export function formatRoleNicknameListEmbed(rules: readonly RoleNicknameRule[]): EmbedBuilder {
  const lines =
    rules.length === 0
      ? ['Belum ada aturan tag nickname di server ini.']
      : rules.map(
          (r) =>
            `${GLYPHS.pointer} <@&${r.roleId}> ${GLYPHS.dot} \`${r.tag}\` (${r.position === 'prefix' ? 'Depan' : 'Belakang'})`,
        );

  return createThemeEmbed('info', 'Role Nickname Rules', GLYPHS.anchor).setDescription(
    [
      `${badge('nickname')} ${badge(`${rules.length} rules`)}`,
      '',
      ...lines,
      '',
      subtext('Gunakan /setup-nickname set untuk menambah atau mengubah tag role.'),
    ].join('\n'),
  );
}

export function formatCleanupResultEmbed(result: CleanupChannelsResult): EmbedBuilder {
  const totalDeleted = result.deletedChannels + result.deletedCategories;
  const note = result.keptCurrentChannel
    ? 'Channel saat ini dipertahankan agar riwayat perintah tetap terbaca.'
    : 'Cleanup selesai dijalankan sesuai cakupan yang dipilih.';

  return createThemeEmbed('success', 'Server Cleanup Complete', GLYPHS.check).setDescription(
    [
      `${badge('cleanup')} ${badge(`${totalDeleted} deleted`)}`,
      '',
      `${GLYPHS.pointer} **Channel Dihapus:** \`${result.deletedChannels}\``,
      `${GLYPHS.branch} **Category Dihapus:** \`${result.deletedCategories}\``,
      `${GLYPHS.branch} **Dilewati / Terproteksi:** \`${result.skippedCount}\``,
      '',
      subtext(note),
    ].join('\n'),
  );
}

export function formatDeletedTargetEmbed(params: {
  title: string;
  badgeLabel: string;
  name: string;
  targetId: string;
  note: string;
}): EmbedBuilder {
  return createThemeEmbed('success', params.title, GLYPHS.check).setDescription(
    [
      badge(params.badgeLabel),
      '',
      `${GLYPHS.pointer} **Deleted:** \`${params.name}\``,
      `${GLYPHS.branch} **Target ID:** \`${params.targetId}\``,
      '',
      subtext(params.note),
    ].join('\n'),
  );
}

export function formatBulkDeletedTargetsEmbed(params: {
  title: string;
  badgeLabel: string;
  deletedCategories: Array<{ channelId: string; name: string }>;
  deletedChannels: Array<{ channelId: string; name: string }>;
  note: string;
}): EmbedBuilder {
  const lines = [badge(params.badgeLabel), ''];
  if (params.deletedCategories.length > 0) {
    lines.push(
      `${GLYPHS.pointer} **Category (${params.deletedCategories.length}):** ${params.deletedCategories
        .map((c) => `\`${c.name}\``)
        .join(', ')}`,
    );
  }
  if (params.deletedChannels.length > 0) {
    lines.push(
      `${GLYPHS.branch} **Channel (${params.deletedChannels.length}):** ${params.deletedChannels
        .map((c) => `\`${c.name}\``)
        .join(', ')}`,
    );
  }
  lines.push('', subtext(params.note));
  return createThemeEmbed('success', params.title, GLYPHS.check).setDescription(lines.join('\n'));
}

const TEMP_VOICE_CONTROL_ROWS: ReadonlyArray<ReadonlyArray<{ id: string; emoji: string; label: string }>> = [
  [
    { id: 'tv:rename', emoji: '✏️', label: 'Rename' },
    { id: 'tv:limit', emoji: '👥', label: 'Limit' },
    { id: 'tv:lock', emoji: '🔒', label: 'Lock' },
    { id: 'tv:unlock', emoji: '🔓', label: 'Unlock' },
    { id: 'tv:visibility', emoji: '👁️', label: 'Hide/Show' },
  ],
  [
    { id: 'tv:permit', emoji: '✅', label: 'Permit' },
    { id: 'tv:kick', emoji: '🚫', label: 'Kick' },
    { id: 'tv:claim', emoji: '👑', label: 'Claim' },
    { id: 'tv:transfer', emoji: '🔁', label: 'Transfer' },
    { id: 'tv:info', emoji: 'ℹ️', label: 'Info' },
  ],
];

export function formatTempVoiceControlMessage(
  guildName: string,
  hubChannelId: string,
  visuals?: PublicEmbedVisuals,
): {
  embeds: EmbedBuilder[];
  components: Array<ActionRowBuilder<ButtonBuilder>>;
} {
  const legendLines = TEMP_VOICE_CONTROL_ROWS.map(
    (row) => `${GLYPHS.branch} ${row.map((btn) => `${btn.emoji} ${btn.label}`).join(` ${GLYPHS.dot} `)}`,
  );

  const embed = applyPublicEmbedVisuals(
    createThemeEmbed('info', 'Voice Room Control', GLYPHS.anchor).setDescription(
      [
        `${badge(guildName)} ${badge('temp voice')}`,
        '',
        sectionLabel('cara pakai'),
        `${GLYPHS.pointer} Masuk ke <#${hubChannelId}> untuk membuat voice room pribadi otomatis.`,
        `${GLYPHS.branch} Gunakan tombol ikon di bawah selama Anda berada di dalam room.`,
        '',
        GLYPHS.divider,
        sectionLabel('kontrol tersedia'),
        ...legendLines,
        '',
        subtext('Room kosong otomatis terhapus setelah seluruh member keluar.'),
      ].join('\n'),
    ),
    visuals,
  );

  const components = TEMP_VOICE_CONTROL_ROWS.map((row) =>
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      ...row.map((btn) =>
        createInteractiveButton(btn.id, btn.emoji),
      ),
    ),
  );

  return { embeds: [embed], components };
}

export function formatTempVoiceSetupBuilderMessage(
  guildName: string,
  ownerId: string,
  selectedCategoryId: string | null = null,
): {
  embeds: EmbedBuilder[];
  components: Array<ActionRowBuilder<ChannelSelectMenuBuilder | ButtonBuilder>>;
} {
  const categoryLabel = selectedCategoryId
    ? `<#${selectedCategoryId}>`
    : '`Buat category TEMP VOICE baru`';

  const embed = createThemeEmbed('info', 'Temp Voice Setup', GLYPHS.anchor).setDescription(
    [
      `${badge(guildName)} ${badge('join to create')}`,
      '',
      sectionLabel('target penempatan'),
      `${GLYPHS.pointer} **Category:** ${categoryLabel}`,
      `${GLYPHS.branch} Hub \`➕│join・to・create\` & panel kontrol akan dibuat di dalamnya.`,
      '',
      subtext('Pilih category di dropdown, atau klik tombol di bawah untuk langsung membuat category baru.'),
    ].join('\n'),
  );

  const select = new ChannelSelectMenuBuilder()
    .setCustomId(`tv:sc:${ownerId}`)
    .setPlaceholder('Pilih category yang sudah ada (opsional)...')
    .addChannelTypes(ChannelType.GuildCategory)
    .setMinValues(0)
    .setMaxValues(1);
  if (selectedCategoryId) {
    select.setDefaultChannels(selectedCategoryId);
  }

  const row1 = new ActionRowBuilder<ChannelSelectMenuBuilder>().addComponents(select);
  const row2 = new ActionRowBuilder<ButtonBuilder>().addComponents(
    createInteractiveButton(`tv:sg:${ownerId}:${selectedCategoryId ?? 'new'}`, '🎛️'),
  );

  return { embeds: [embed], components: [row1, row2] };
}
