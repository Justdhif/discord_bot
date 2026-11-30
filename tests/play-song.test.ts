import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  type APIInteraction,
  InteractionType,
  type REST,
} from 'discord.js';
import { PlaySongUseCase } from '../src/application/use-cases/play-song.use-case.js';
import {
  parseSpotifyTrackUrl,
  validateMusicQueryInput,
} from '../src/application/validation/music-query.js';
import { ValidationError } from '../src/domain/errors/domain-error.js';
import { SongResolver } from '../src/infrastructure/music/song-resolver.js';
import type { AppUseCases } from '../src/presentation/commands/command-types.js';
import { formatPlaySongMessage } from '../src/presentation/formatters/music.formatter.js';
import {
  executeHttpInteraction,
  isEphemeralHttpInteraction,
} from '../src/presentation/http/discord-http-interactions.js';
import {
  GLYPHS,
  heading,
} from '../src/presentation/theme/bot-theme.js';

describe('/play Music & Lyrics', () => {
  it('validates song queries, Spotify track links, and rejects playlist/album links', () => {
    assert.equal(parseSpotifyTrackUrl('https://open.spotify.com/track/2FZIabCRMEWAYfN69Ijn1U?si=abc'), '2FZIabCRMEWAYfN69Ijn1U');
    assert.equal(parseSpotifyTrackUrl('https://open.spotify.com/intl-id/track/2FZIabCRMEWAYfN69Ijn1U'), '2FZIabCRMEWAYfN69Ijn1U');

    const titleOnly = validateMusicQueryInput('homesick', 'wave to earth');
    assert.equal(titleOnly.query, 'homesick');
    assert.equal(titleOnly.artist, 'wave to earth');
    assert.equal(titleOnly.spotifyUrl, null);

    const track = validateMusicQueryInput('https://open.spotify.com/track/2FZIabCRMEWAYfN69Ijn1U?si=xyz', null);
    assert.equal(track.spotifyUrl, 'https://open.spotify.com/track/2FZIabCRMEWAYfN69Ijn1U');

    assert.throws(
      () => validateMusicQueryInput('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M', null),
      ValidationError,
    );
    assert.throws(
      () => validateMusicQueryInput('https://open.spotify.com/album/abc123', null),
      ValidationError,
    );
    assert.throws(
      () => validateMusicQueryInput('https://example.com/random', null),
      ValidationError,
    );
  });

  it('resolves Spotify track metadata, LRCLIB lyrics, preview audio, and formats HTTP /play response', async () => {
    const fakeAudio = new Uint8Array([0x00, 0x00, 0x00, 0x20, 0x66, 0x74, 0x79, 0x70]);
    const stubFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('https://open.spotify.com/track/')) {
        return new Response(
          [
            '<meta property="og:title" content="homesick"/>',
            '<meta property="og:description" content="wave to earth · 0.1 flaws and all. · Song · 2023"/>',
            '<meta property="og:image" content="https://i.scdn.co/image/cover.jpg"/>',
          ].join('\n'),
          { status: 200 },
        );
      }
      if (url.startsWith('https://open.spotify.com/oembed')) {
        return Response.json({ title: 'homesick', thumbnail_url: 'https://i.scdn.co/image/cover.jpg' });
      }
      if (url.startsWith('https://itunes.apple.com/search')) {
        return Response.json({
          results: [
            {
              trackName: 'homesick',
              artistName: 'wave to earth',
              collectionName: '0.1 flaws and all.',
              trackTimeMillis: 300_000,
              previewUrl: 'https://cdn.example.com/preview.m4a',
            },
          ],
        });
      }
      if (url.startsWith('https://lrclib.net/api/get')) {
        return Response.json({ plainLyrics: 'When you wake up in the morning\nLooking for the sun' });
      }
      if (url === 'https://cdn.example.com/preview.m4a') {
        return new Response(fakeAudio, { status: 200 });
      }
      return new Response('Not Found', { status: 404 });
    };

    const resolver = new SongResolver({ enableLocalYtDlp: false, fetchFn: stubFetch });
    const playSong = new PlaySongUseCase(resolver);
    const useCases = {
      playSong,
      accessPolicy: { allowedUserIds: new Set<string>() },
    } as unknown as AppUseCases;
    const rest = {
      async get(route: string) {
        if (route.endsWith('/roles')) return [];
        return { id: 'g1', name: 'Music Guild', icon: null };
      },
    } as unknown as REST;

    const interaction = {
      id: 'int-play',
      token: 'tok-play',
      version: 1,
      type: InteractionType.ApplicationCommand,
      guild_id: 'g1',
      member: {
        permissions: '0',
        roles: [],
        user: { id: '100000000000000001', username: 'listener', discriminator: '0', avatar: null },
      },
      data: {
        id: 'cmd-play',
        name: 'play',
        type: 1,
        options: [{ name: 'song', type: 3, value: 'https://open.spotify.com/track/2FZIabCRMEWAYfN69Ijn1U' }],
      },
    } as unknown as APIInteraction;

    assert.equal(isEphemeralHttpInteraction(interaction), false);
    const res = await executeHttpInteraction(interaction, { rest, useCases });
    assert.equal(res.embeds[0]?.title, heading(GLYPHS.anchor, 'Now Playing'));
    assert.equal(res.embeds[0]?.thumbnail?.url, 'https://i.scdn.co/image/cover.jpg');
    assert.ok(res.embeds[0]?.description?.includes('When you wake up in the morning'));
    assert.equal(res.files?.[0]?.name, 'wave-to-earth-homesick-preview.m4a');
    assert.deepEqual(res.files?.[0]?.data, fakeAudio);

    const longFormatted = formatPlaySongMessage({
      title: 'Long Track',
      artist: 'Artist',
      album: null,
      coverUrl: null,
      spotifyUrl: null,
      durationSec: 210,
      lyrics: 'Line of lyrics\n'.repeat(300),
      audioBuffer: new Uint8Array([1, 2, 3]),
      audioFileName: 'artist-long-track.mp3',
      audioContentType: 'audio/mpeg',
      audioNote: null,
    });
    assert.equal(longFormatted.files.length, 2);
    assert.equal(longFormatted.files[0]?.name, 'artist-long-track.mp3');
    assert.equal(longFormatted.files[1]?.name, 'lyrics.txt');
  });
});
