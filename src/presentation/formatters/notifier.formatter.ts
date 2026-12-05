import type { EmbedBuilder } from 'discord.js';
import {
  getSocialPlatformLabel,
  type SocialNotifierProfile,
} from '../../domain/entities/social-notifier.js';
import {
  badge,
  createThemeEmbed,
  GLYPHS,
  subtext,
} from '../theme/bot-theme.js';

export function formatNotifierPanelEmbed(
  channelId: string,
  profiles: readonly SocialNotifierProfile[],
): EmbedBuilder {
  const profileLines =
    profiles.length === 0
      ? ['Belum ada profil yang terdaftar.']
      : profiles.map(
          (profile) =>
            `${GLYPHS.pointer} **${getSocialPlatformLabel(profile.platform)}**`,
        );

  return createThemeEmbed('info', 'Social Notifier', GLYPHS.anchor).setDescription(
    [
      `${badge('social links')}`,
      '',
      `${GLYPHS.pointer} **Channel broadcast:** <#${channelId}>`,
      '',
      ...profileLines,
      '',
      subtext('Add/Edit mengirim @everyone ke channel broadcast. Delete menghapus link tanpa mengirim pesan.'),
    ].join('\n'),
  );
}

export function formatNotifierAnnouncement(
  platformLabel: string,
  profileUrl: string,
  action: 'added' | 'updated',
): string {
  const actionLabel = action === 'added' ? 'Profil baru' : 'Profil diperbarui';
  return [
    '@everyone',
    `◈ **${actionLabel}**`,
    `▸ **${platformLabel}:** ${profileUrl}`,
  ].join('\n');
}

export function formatNotifierChangeEmbed(
  platformLabel: string,
  profileUrl: string,
  action: 'added' | 'updated',
  channelId: string,
): EmbedBuilder {
  return createThemeEmbed('success', 'Notifier Updated', GLYPHS.check).setDescription(
    [
      `${badge(action === 'added' ? 'added' : 'updated')}`,
      '',
      `${GLYPHS.pointer} **Platform:** ${platformLabel}`,
      `${GLYPHS.branch} **Profil:** ${profileUrl}`,
      `${GLYPHS.branch} **Broadcast:** <#${channelId}>`,
    ].join('\n'),
  );
}

export function formatNotifierDeletedEmbed(
  platformLabels: readonly string[],
): EmbedBuilder {
  return createThemeEmbed('success', 'Notifier Deleted', GLYPHS.check).setDescription(
    [
      `${badge(`${platformLabels.length} removed`)}`,
      '',
      `${GLYPHS.pointer} **Platform:** ${platformLabels.join(', ')}`,
      '',
      subtext('Link terhapus dan tidak akan digunakan pada notifikasi berikutnya.'),
    ].join('\n'),
  );
}
