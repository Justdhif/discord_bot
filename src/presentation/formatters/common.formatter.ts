import {
  DiscordAPIError,
  type EmbedBuilder,
} from 'discord.js';
import { DomainError } from '../../domain/errors/domain-error.js';
import {
  badge,
  createThemeEmbed,
  GLYPHS,
  subtext,
} from '../theme/bot-theme.js';

export function formatSuccessEmbed(
  title: string,
  summary: string,
  hint?: string,
): EmbedBuilder {
  const lines = [`${GLYPHS.check} ${summary}`];
  if (hint) {
    lines.push('', subtext(hint));
  }
  return createThemeEmbed('success', title, GLYPHS.spark).setDescription(lines.join('\n'));
}

export function formatErrorEmbed(error: unknown): EmbedBuilder {
  if (error instanceof DomainError) {
    return createThemeEmbed('danger', 'Action Blocked', GLYPHS.cross).setDescription(
      [
        `${badge(error.code.replace('_', ' '))}`,
        '',
        `> ${error.message}`,
        '',
        subtext('Periksa kembali parameter atau izin role Anda lalu coba lagi.'),
      ].join('\n'),
    );
  }

  if (error instanceof DiscordAPIError) {
    return createThemeEmbed('danger', 'Discord API Error', GLYPHS.cross).setDescription(
      [
        `${badge(`discord ${error.code}`)}`,
        '',
        `> ${error.message}`,
        '',
        subtext('Pastikan permission bot dan pengaturan server Discord sesuai.'),
      ].join('\n'),
    );
  }

  return createThemeEmbed('danger', 'Unexpected Error', GLYPHS.warn).setDescription(
    [
      `${badge('system')}`,
      '',
      '> Terjadi kesalahan saat memproses permintaan ini.',
      '',
      subtext('Pastikan permission bot mencukupi atau hubungi admin server.'),
    ].join('\n'),
  );
}
