import type { EmbedBuilder } from 'discord.js';
import type { MemberRankSummary } from '../../application/use-cases/level-member.use-case.js';
import type { InviteStats } from '../../domain/entities/invite-record.js';
import type { MemberLevelRecord } from '../../domain/entities/member-level.js';
import {
  badge,
  createThemeEmbed,
  GLYPHS,
  progressBar,
  sectionLabel,
  subtext,
} from '../theme/bot-theme.js';

export function formatLevelUpMessage(
  userId: string,
  newLevel: number,
  totalXp: number,
): { embeds: [EmbedBuilder] } {
  const embed = createThemeEmbed('success', 'Level Up', GLYPHS.spark).setDescription(
    [
      `${badge('milestone')} Selamat <@${userId}>, kamu naik ke **Level ${newLevel}**!`,
      '',
      `${GLYPHS.branch} **Total XP:** \`${totalXp.toLocaleString('en-US')}\``,
      '',
      subtext('Terus aktif ngobrol untuk mendaki leaderboard.'),
    ].join('\n'),
  );
  return { embeds: [embed] };
}

export function formatRankEmbed(
  username: string,
  avatarUrl: string,
  summary: MemberRankSummary,
): EmbedBuilder {
  const { level, currentLevelXp, nextLevelXp, totalXp, progressRatio } = summary.progress;
  const percent = Math.round(progressRatio * 100);
  const rankLabel = summary.rank ? `#${summary.rank}` : 'Unranked';

  return createThemeEmbed('info', `${username} Rank`, GLYPHS.anchor)
    .setThumbnail(avatarUrl)
    .setDescription(
      [
        `${badge('progression')}`,
        '',
        `\`${progressBar(progressRatio)}\` **${percent}%**`,
        `${GLYPHS.branch} \`${currentLevelXp} / ${nextLevelXp} XP\` menuju Level **${level + 1}**`,
        '',
        subtext('Cooldown XP: 60 detik per pesan aktif'),
      ].join('\n'),
    )
    .addFields(
      { name: 'Rank', value: `\`${rankLabel}\``, inline: true },
      { name: 'Level', value: `\`${level}\``, inline: true },
      { name: 'Total XP', value: `\`${totalXp.toLocaleString('en-US')}\``, inline: true },
    );
}

export function formatLeaderboardEmbed(
  guildName: string,
  entries: MemberLevelRecord[],
): EmbedBuilder {
  const embed = createThemeEmbed('surface', 'XP Leaderboard', GLYPHS.spark);

  if (entries.length === 0) {
    return embed.setDescription(
      [
        `${badge(guildName)}`,
        '',
        '> Belum ada member yang memiliki XP di server ini.',
        '',
        subtext('Mulai kirim pesan untuk masuk peringkat pertama.'),
      ].join('\n'),
    );
  }

  const rows = entries.map((entry, idx) => {
    const medal = idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `\`#${idx + 1}\``;
    return `${medal} <@${entry.userId}> ${GLYPHS.dot} **Lv.${entry.level}** (\`${entry.xp} XP\`)`;
  });

  return embed.setDescription(
    [`${badge(guildName)}`, '', ...rows, '', subtext(`Menampilkan top ${entries.length} member aktif`)].join('\n'),
  );
}

export function formatInvitesEmbed(
  targetUserId: string,
  username: string,
  avatarUrl: string,
  stats: InviteStats,
  topInviters: InviteStats[],
): EmbedBuilder {
  const topLines =
    topInviters.length > 0
      ? topInviters
          .slice(0, 5)
          .map((item, idx) => `\`#${idx + 1}\` <@${item.inviterId}> ${GLYPHS.dot} **${item.total}** invites`)
      : [subtext('Belum ada data invite tercatat.')];

  return createThemeEmbed('info', 'Invite Tracker', GLYPHS.anchor)
    .setThumbnail(avatarUrl)
    .setDescription(
      [
        `${badge(username)}`,
        '',
        `<@${targetUserId}> saat ini memiliki **${stats.total}** net invites.`,
        '',
        `${GLYPHS.divider}`,
        sectionLabel('top inviters'),
        ...topLines,
      ].join('\n'),
    )
    .addFields(
      { name: 'Net Invites', value: `\`${stats.total}\``, inline: true },
      { name: 'Joined', value: `\`${stats.regular}\``, inline: true },
      { name: 'Left', value: `\`${stats.left}\``, inline: true },
    );
}
