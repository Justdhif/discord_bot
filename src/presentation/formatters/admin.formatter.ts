import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  type EmbedBuilder,
  StringSelectMenuBuilder,
} from 'discord.js';
import type {
  BotActivityKind,
  BotPresenceConfig,
  BotPresenceStatus,
} from '../../domain/entities/bot-profile.js';
import type { GuildConfig } from '../../domain/entities/guild-config.js';
import type {
  SelfRoleItem,
  SelfRolePanelMode,
} from '../../domain/entities/self-role-panel.js';
import type {
  CleanupChannelsResult,
  CreatedChannelResult,
  CreatedRoleResult,
  GuildCountsSnapshot,
} from '../../domain/services/discord-gateway.js';
import {
  badge,
  createThemeEmbed,
  GLYPHS,
  sectionLabel,
  subtext,
} from '../theme/bot-theme.js';

export const SELF_ROLE_BUTTON_PREFIX = 'selfrole:toggle:';
export const SELF_ROLE_SELECT_ID = 'selfrole:select';

export function formatServerStatsEmbed(counts: GuildCountsSnapshot): EmbedBuilder {
  return createThemeEmbed('surface', 'Server Statistics', GLYPHS.anchor)
    .setDescription(
      [
        `${badge(counts.guildName)}`,
        '',
        subtext('Ringkasan metrik member & struktur server saat ini'),
      ].join('\n'),
    )
    .addFields(
      { name: 'Total Members', value: `\`${counts.totalMembers}\``, inline: true },
      { name: 'Humans', value: `\`${counts.humans}\``, inline: true },
      { name: 'Bots', value: `\`${counts.bots}\``, inline: true },
      { name: 'Channels', value: `\`${counts.channelCount}\``, inline: true },
      { name: 'Roles', value: `\`${counts.roleCount}\``, inline: true },
      { name: 'Boosts', value: `\`${counts.boostCount}\` (Tier ${counts.boostTier})`, inline: true },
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

export function formatCreatedChannelsEmbed(
  results: CreatedChannelResult[],
  reasonings: string[] = [],
): EmbedBuilder {
  const isAi = reasonings.length > 0;
  const first = results[0];

  if (results.length === 1 && first) {
    const targetRef = `<#${first.channelId}>`;
    const parentRef = first.parentId ? `<#${first.parentId}>` : '`Top-level`';
    const headerBadge = isAi
      ? `${badge(first.kind)} ${badge('ai styled')}`
      : `${badge(first.kind)}`;

    const lines = [
      headerBadge,
      '',
      `${GLYPHS.pointer} **Target:** ${targetRef} (\`${first.name}\`)`,
      `${GLYPHS.branch} **Parent Category:** ${parentRef}`,
    ];

    if (reasonings[0]) {
      lines.push(`${GLYPHS.branch} **AI Note:** ${reasonings[0]}`);
    }

    lines.push('', subtext('Permission overwrites sudah diterapkan sesuai konfigurasi.'));
    return createThemeEmbed('success', 'Channel Created', GLYPHS.check).setDescription(lines.join('\n'));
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

export function formatCreatedRolesEmbed(
  results: CreatedRoleResult[],
  reasonings: string[] = [],
): EmbedBuilder {
  const isAi = reasonings.length > 0;
  const first = results[0];

  if (results.length === 1 && first) {
    const permsSummary =
      first.permissions.length > 0
        ? first.permissions.map((p) => `\`${p}\``).join(', ')
        : '`Default (No extra permissions)`';
    const colorLabel =
      first.colorHex !== null
        ? `\`#${first.colorHex.toString(16).padStart(6, '0').toUpperCase()}\``
        : '`Default`';
    const headerBadge = isAi
      ? `${badge('role builder')} ${badge('ai styled')}`
      : `${badge('role builder')}`;

    const lines = [
      headerBadge,
      '',
      `${GLYPHS.pointer} **Role:** <@&${first.roleId}> (\`${first.name}\`)`,
      `${GLYPHS.branch} **Color:** ${colorLabel}`,
      `${GLYPHS.branch} **Permissions:** ${permsSummary}`,
    ];

    if (reasonings[0]) {
      lines.push(`${GLYPHS.branch} **AI Note:** ${reasonings[0]}`);
    }

    lines.push('', subtext('Role siap digunakan atau dipasang ke panel self-role.'));
    return createThemeEmbed('success', 'Role Created', GLYPHS.check).setDescription(lines.join('\n'));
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
}): {
  embeds: [EmbedBuilder];
  components: Array<ActionRowBuilder<ButtonBuilder> | ActionRowBuilder<StringSelectMenuBuilder>>;
} {
  const roleLines = params.roles.map((item) => `${GLYPHS.pointer} <@&${item.roleId}>`);
  const body = params.description ?? 'Pilih role di bawah ini untuk mengambil atau melepas role sesuai keinginanmu.';

  const embed = createThemeEmbed('surface', params.title, GLYPHS.spark).setDescription(
    [
      `${badge(params.guildName)}`,
      '',
      body,
      '',
      ...roleLines,
      '',
      subtext('Klik ulang untuk melepas role yang sudah terpasang.'),
    ].join('\n'),
  );

  if (params.mode === 'button') {
    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      params.roles.map((item) =>
        new ButtonBuilder()
          .setCustomId(`${SELF_ROLE_BUTTON_PREFIX}${item.roleId}`)
          .setLabel(item.label)
          .setStyle(ButtonStyle.Secondary),
      ),
    );
    return { embeds: [embed], components: [row] };
  }

  const select = new StringSelectMenuBuilder()
    .setCustomId(SELF_ROLE_SELECT_ID)
    .setPlaceholder('Pilih role yang ingin diambil atau dilepas...')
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
): EmbedBuilder {
  return createThemeEmbed('warning', 'Member Kicked', GLYPHS.warn).setDescription(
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
