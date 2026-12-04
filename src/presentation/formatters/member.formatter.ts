import {
  AttachmentBuilder,
  type EmbedBuilder,
  type GuildMember,
  type MessageCreateOptions,
} from 'discord.js';
import type {
  MemberJoinResult,
  MemberLeaveResult,
} from '../../application/use-cases/handle-member-events.use-case.js';
import type { VerifyMemberResult } from '../../application/use-cases/verify-member.use-case.js';
import {
  applyPublicEmbedVisuals,
  badge,
  createThemeEmbed,
  GLYPHS,
  type PublicEmbedVisuals,
  subtext,
} from '../theme/bot-theme.js';

export function formatWelcomeMessage(
  member: GuildMember,
  joinResult: MemberJoinResult,
): MessageCreateOptions {
  const lines = [
    `${badge('arrival')} Selamat datang di **${member.guild.name}**, <@${member.id}>.`,
    '',
    `${GLYPHS.pointer} **Member:** \`#${member.guild.memberCount}\``,
    `${GLYPHS.branch} **Akun Dibuat:** <t:${Math.floor(member.user.createdTimestamp / 1000)}:R>`,
  ];

  if (joinResult.inviterId) {
    const inviteMeta = joinResult.inviterTotalInvites !== null
      ? `(\`${joinResult.inviterTotalInvites}\` total invites)`
      : '';
    lines.push(`${GLYPHS.branch} **Diundang Oleh:** <@${joinResult.inviterId}> ${inviteMeta}`.trim());
  }

  lines.push('', subtext('Semoga betah dan jangan lupa cek peraturan server.'));

  const embed = createThemeEmbed('surface', 'Member Joined', GLYPHS.spark)
    .setDescription(lines.join('\n'));

  const files: AttachmentBuilder[] = [];
  if (joinResult.bannerPng) {
    files.push(new AttachmentBuilder(Buffer.from(joinResult.bannerPng), { name: 'welcome-banner.png' }));
    embed.setImage('attachment://welcome-banner.png');
  } else {
    embed.setThumbnail(member.user.displayAvatarURL({ size: 256 }));
  }

  return {
    content: `<@${member.id}>`,
    embeds: [embed],
    files,
  };
}

export function formatLeaveMessage(
  memberTag: string,
  avatarUrl: string,
  guildName: string,
  memberCount: number,
  leaveResult: MemberLeaveResult,
): MessageCreateOptions {
  const lines = [
    `${badge('departure')} **${memberTag}** baru saja meninggalkan **${guildName}**.`,
    '',
    `${GLYPHS.pointer} **Sisa Member:** \`${memberCount}\``,
  ];

  if (leaveResult.inviterId) {
    lines.push(`${GLYPHS.branch} **Diundang Oleh:** <@${leaveResult.inviterId}>`);
  }

  lines.push('', subtext('Terima kasih sudah sempat singgah bersama kami.'));

  const embed = createThemeEmbed('warning', 'Member Left', GLYPHS.anchor)
    .setDescription(lines.join('\n'));

  const files: AttachmentBuilder[] = [];
  if (leaveResult.bannerPng) {
    files.push(new AttachmentBuilder(Buffer.from(leaveResult.bannerPng), { name: 'left-banner.png' }));
    embed.setImage('attachment://left-banner.png');
  } else {
    embed.setThumbnail(avatarUrl);
  }

  return {
    embeds: [embed],
    files,
  };
}

export function formatVerifyPanelMessage(
  guildName: string,
  roleId: string,
  customTitle?: string | null,
  customDescription?: string | null,
  visuals?: PublicEmbedVisuals,
): {
  embeds: [EmbedBuilder];
  components: [];
} {
  const title = customTitle?.trim() || 'Server Verification';
  const body =
    customDescription?.trim() ||
    'Verifikasi member dilakukan oleh Admin/Staff pada pesan member (**Apps → Verify**) atau melalui command `/verify`.';

  const embed = applyPublicEmbedVisuals(
    createThemeEmbed('info', title, GLYPHS.check),
    visuals,
  ).setDescription(
    [
      `${badge('gate')} **${guildName}**`,
      '',
      body,
      '',
      `${GLYPHS.branch} **Role Verifikasi:** <@&${roleId}>`,
      '',
      subtext('Verifikasi oleh staff • Reaction ✅ & role otomatis'),
    ].join('\n'),
  );

  return { embeds: [embed], components: [] };
}

export function formatVerifySuccessEmbed(
  userId: string,
  result: VerifyMemberResult,
  reacted: boolean,
): EmbedBuilder {
  const isNew = result.status === 'verified';
  const note = reacted
    ? isNew
      ? 'Reaction ✅ ditambahkan dan role verifikasi telah dipasang.'
      : 'Reaction ✅ ditambahkan • Member sudah memiliki role verifikasi.'
    : isNew
      ? 'Role verifikasi berhasil dipasang.'
      : 'Member sudah memiliki role verifikasi sebelumnya.';

  return createThemeEmbed(
    'success',
    isNew ? 'Member Verified' : 'Already Verified',
    GLYPHS.check,
  ).setDescription(
    [
      `${badge('verification')} ${badge(isNew ? 'approved' : 'active')}`,
      '',
      `${GLYPHS.pointer} **Member:** <@${userId}>`,
      `${GLYPHS.branch} **Role:** <@&${result.roleId}>`,
      '',
      subtext(note),
    ].join('\n'),
  );
}
