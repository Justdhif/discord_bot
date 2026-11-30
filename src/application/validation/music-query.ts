import { ValidationError } from '../../domain/errors/domain-error.js';
import { requireNonEmptyText } from './input-guards.js';

export interface ValidatedMusicQuery {
  query: string;
  artist: string | null;
  spotifyTrackId: string | null;
  spotifyUrl: string | null;
}

const SPOTIFY_TRACK_PATTERN =
  /^https?:\/\/open\.spotify\.com\/(?:intl-[a-z]{2,5}(?:-[a-z]{2})?\/)?track\/([a-zA-Z0-9]+)(?:[/?#].*)?$/i;
const SPOTIFY_NON_TRACK_PATTERN =
  /^https?:\/\/open\.spotify\.com\/(?:intl-[a-z]{2,5}(?:-[a-z]{2})?\/)?(playlist|album|artist|show|episode)\//i;
const SPOTIFY_SHORT_LINK_PATTERN = /^https?:\/\/spotify\.link\/[a-zA-Z0-9]+/i;
const ANY_URL_PATTERN = /^https?:\/\//i;

export function parseSpotifyTrackUrl(rawUrl: string): string | null {
  const match = rawUrl.trim().match(SPOTIFY_TRACK_PATTERN);
  return match?.[1] ?? null;
}

export function validateMusicQueryInput(
  rawSong: string,
  rawArtist: string | null | undefined,
): ValidatedMusicQuery {
  const query = requireNonEmptyText(rawSong, 'Judul lagu / link Spotify', 200);
  const artist = rawArtist?.trim() ? requireNonEmptyText(rawArtist, 'Nama artis', 100) : null;

  if (SPOTIFY_NON_TRACK_PATTERN.test(query)) {
    throw new ValidationError(
      'Hanya mendukung link **lagu** Spotify (`open.spotify.com/track/...`), bukan playlist atau album.',
    );
  }

  const spotifyTrackId = parseSpotifyTrackUrl(query);
  if (spotifyTrackId) {
    return {
      query,
      artist,
      spotifyTrackId,
      spotifyUrl: `https://open.spotify.com/track/${spotifyTrackId}`,
    };
  }

  if (SPOTIFY_SHORT_LINK_PATTERN.test(query)) {
    return {
      query,
      artist,
      spotifyTrackId: null,
      spotifyUrl: query,
    };
  }

  if (ANY_URL_PATTERN.test(query)) {
    throw new ValidationError(
      'Masukkan **judul lagu** atau **link lagu Spotify** (`open.spotify.com/track/...`), bukan URL platform lain.',
    );
  }

  return {
    query,
    artist,
    spotifyTrackId: null,
    spotifyUrl: null,
  };
}
