import type { EmbedBuilder } from 'discord.js';
import type { ResolvedSongTrack } from '../../domain/services/music-provider.js';
import {
  applyPublicEmbedVisuals,
  badge,
  createThemeEmbed,
  GLYPHS,
  type PublicEmbedVisuals,
  sectionLabel,
  subtext,
} from '../theme/bot-theme.js';

const MAX_INLINE_LYRICS_CHARS = 2800;

function formatDurationLabel(seconds: number | null): string {
  if (!seconds || seconds <= 0) return '—';
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function formatPlaySongMessage(
  track: ResolvedSongTrack,
  visuals?: PublicEmbedVisuals,
): {
  embeds: EmbedBuilder[];
  files: Array<{ name: string; data: Uint8Array; contentType?: string }>;
} {
  const sourceLabel = track.spotifyUrl ? 'spotify' : 'music';
  const metaBadges = track.lyrics
    ? `${badge(sourceLabel)} ${badge('lyrics')}`
    : badge(sourceLabel);

  const lines = [
    metaBadges,
    '',
    `${GLYPHS.pointer} **${track.title}** — **${track.artist}**`,
    `${GLYPHS.branch} **Durasi:** \`${formatDurationLabel(track.durationSec)}\`${track.album ? ` ${GLYPHS.dot} **Album:** \`${track.album}\`` : ''}`,
  ];

  if (track.spotifyUrl) {
    lines.push(`${GLYPHS.branch} **Spotify:** [Buka di Spotify](${track.spotifyUrl})`);
  }

  const files: Array<{ name: string; data: Uint8Array; contentType?: string }> = [];
  if (track.audioBuffer && track.audioFileName) {
    files.push({
      name: track.audioFileName,
      data: track.audioBuffer,
      contentType: track.audioContentType ?? 'audio/mpeg',
    });
  }

  lines.push('', GLYPHS.divider, sectionLabel('lirik'));

  if (track.lyrics) {
    if (track.lyrics.length <= MAX_INLINE_LYRICS_CHARS) {
      lines.push(track.lyrics);
    } else {
      const cut = track.lyrics.slice(0, MAX_INLINE_LYRICS_CHARS);
      const lastBreak = cut.lastIndexOf('\n');
      const preview = (lastBreak > 1800 ? cut.slice(0, lastBreak) : cut).trimEnd();
      lines.push(`${preview}\n…`);
      files.push({
        name: 'lyrics.txt',
        data: new TextEncoder().encode(`${track.title} — ${track.artist}\n\n${track.lyrics}`),
        contentType: 'text/plain; charset=utf-8',
      });
    }
  } else {
    lines.push(subtext('Lirik tidak tersedia di LRCLIB untuk lagu ini.'));
  }

  if (track.audioNote) {
    lines.push('', subtext(track.audioNote));
  }

  const embed = applyPublicEmbedVisuals(
    createThemeEmbed('info', 'Now Playing', GLYPHS.anchor).setDescription(lines.join('\n')),
    visuals,
  );
  if (track.coverUrl) {
    embed.setThumbnail(track.coverUrl);
  }

  return { embeds: [embed], files };
}
