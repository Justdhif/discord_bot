import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  type APIInteraction,
  ButtonStyle,
  ComponentType,
  InteractionResponseType,
  InteractionType,
  PermissionFlagsBits,
  type REST,
} from 'discord.js';
import { ManageDownloaderUseCase } from '../src/application/use-cases/manage-downloader.use-case.js';
import { parseDownloaderUrl } from '../src/application/validation/downloader-url.js';
import {
  DEFAULT_DISCORD_ATTACHMENT_BYTES,
  type DownloaderConfig,
  type DownloaderMessageSnapshot,
  NETLIFY_STREAM_ATTACHMENT_BYTES,
  resolveGuildAttachmentLimitBytes,
} from '../src/domain/entities/downloader.js';
import { ValidationError } from '../src/domain/errors/domain-error.js';
import type { DownloaderRepository } from '../src/domain/repositories/downloader.repository.js';
import type {
  CreatedChannelResult,
  DiscordGateway,
} from '../src/domain/services/discord-gateway.js';
import { ApiDownloaderClient } from '../src/infrastructure/downloader/api-downloader.client.js';
import type { AppUseCases } from '../src/presentation/commands/command-types.js';
import {
  addAttachmentDownloadButton,
  formatDownloadedMediaMessage,
  formatDownloaderLyricsCopyMessage,
  formatDownloaderLyricsMessage,
} from '../src/presentation/formatters/downloader.formatter.js';
import {
  buildDownloaderLyricsModal,
  fetchDownloaderLyrics,
  isDownloaderLyricsBackAction,
  isDownloaderLyricsAction,
  isDownloaderLyricsCopyAction,
} from '../src/presentation/helpers/downloader-handler.js';
import {
  executeHttpInteraction,
  isEphemeralHttpInteraction,
  patchInteractionOriginalMessage,
  resolveInitialHttpAck,
  tryExecuteFastHttpInteraction,
} from '../src/presentation/http/discord-http-interactions.js';
import {
  GLYPHS,
  heading,
} from '../src/presentation/theme/bot-theme.js';

function createDownloaderHarness(fetchFn: typeof fetch) {
  const configs = new Map<string, DownloaderConfig>();
  const messageSnapshots = new Map<string, DownloaderMessageSnapshot>();
  const channels = new Map<string, CreatedChannelResult>();
  let seq = 0;

  const repo: DownloaderRepository = {
    async getConfigByGuildId(guildId) {
      return configs.get(guildId) ?? null;
    },
    async upsertConfig(config) {
      configs.set(config.guildId, { ...config });
    },
    async saveMessageSnapshot(messageId, snapshot) {
      messageSnapshots.set(messageId, snapshot);
    },
    async getMessageSnapshot(messageId) {
      return messageSnapshots.get(messageId) ?? null;
    },
  };

  const gateway = {
    async createChannel(input: Parameters<DiscordGateway['createChannel']>[0]): Promise<CreatedChannelResult> {
      seq += 1;
      const created: CreatedChannelResult = {
        channelId: `dl-ch-${seq}`,
        name: input.name,
        kind: input.kind,
        parentId: input.parentId ?? null,
      };
      channels.set(created.channelId, created);
      return created;
    },
  } as unknown as DiscordGateway;

  const client = new ApiDownloaderClient({
    baseUrl: 'https://api-downloader.netlify.app',
    apiKey: 'secret-key',
    fetchFn,
  });

  return {
    useCase: new ManageDownloaderUseCase(repo, gateway, client),
    configs,
    channels,
  };
}

describe('Media Downloader (Spotify, YouTube, TikTok, Instagram, Query)', () => {
  it('validates Spotify, YouTube, TikTok, Instagram, and song queries while rejecting invalid/playlist URLs', () => {
    assert.deepEqual(
      parseDownloaderUrl('https://open.spotify.com/intl-id/track/2FZIabCRMEWAYfN69Ijn1U?si=abc'),
      {
        platform: 'spotify',
        canonicalUrl: 'https://open.spotify.com/track/2FZIabCRMEWAYfN69Ijn1U',
      },
    );
    assert.deepEqual(parseDownloaderUrl('spotify:track:2FZIabCRMEWAYfN69Ijn1U'), {
      platform: 'spotify',
      canonicalUrl: 'https://open.spotify.com/track/2FZIabCRMEWAYfN69Ijn1U',
    });
    assert.deepEqual(parseDownloaderUrl('https://youtu.be/RxiTWxP9Xf4?si=xyz'), {
      platform: 'youtube',
      canonicalUrl: 'https://www.youtube.com/watch?v=RxiTWxP9Xf4',
    });
    assert.deepEqual(parseDownloaderUrl('https://music.youtube.com/watch?v=RxiTWxP9Xf4&list=RD'), {
      platform: 'youtube',
      canonicalUrl: 'https://www.youtube.com/watch?v=RxiTWxP9Xf4',
    });
    assert.deepEqual(parseDownloaderUrl('https://tt.site/t/ZSk123abc'), {
      platform: 'tiktok',
      canonicalUrl: 'https://vt.tiktok.com/ZSk123abc',
    });
    assert.deepEqual(parseDownloaderUrl('https://www.instagram.com/reel/Dc8-_DptXHe/?igsh=1'), {
      platform: 'instagram',
      canonicalUrl: 'https://www.instagram.com/reel/Dc8-_DptXHe/',
    });
    assert.deepEqual(parseDownloaderUrl('  homesick wave to earth  '), {
      platform: 'query',
      canonicalUrl: 'homesick wave to earth',
    });

    assert.throws(
      () => parseDownloaderUrl('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M'),
      ValidationError,
    );
    assert.throws(() => parseDownloaderUrl('https://www.youtube.com/@wavetoearth'), ValidationError);
    assert.throws(() => parseDownloaderUrl('https://example.com/file.mp4'), ValidationError);
  });

  it('keeps a download link when the audio is attached and its source URL is too long', async () => {
    const baseUrl = 'https://api-downloader.netlify.app';
    const streamPath = '/api/audio/stream?q=spotify%3Atrack%3Atrack-id';
    const streamUrl = `${baseUrl}${streamPath}`;
    const longAudioUrl = `https://cdn.example.com/audio?token=${'x'.repeat(520)}`;
    const client = new ApiDownloaderClient({
      baseUrl,
      fetchFn: async (input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.startsWith(`${baseUrl}/api/play?`)) {
          return Response.json({
            success: true,
            provider: 'spotify',
            data: {
              title: 'Track',
              type: 'audio',
              audio: {
                url: longAudioUrl,
                streamPath,
                type: 'audio',
                quality: '320kbps',
              },
              lyrics: { plainLyrics: 'Track lyrics' },
            },
          });
        }
        if (url === longAudioUrl) return new Response('Not found', { status: 404 });
        if (url === streamUrl) {
          return new Response(new Uint8Array([0x49, 0x44, 0x33]), {
            headers: { 'content-type': 'audio/mpeg' },
          });
        }
        return new Response('Not found', { status: 404 });
      },
    });

    const result = await client.extractAndFetch(
      'spotify',
      'https://open.spotify.com/track/track-id',
    );
    assert.ok(result.attachedFile);
    const message = formatDownloadedMediaMessage(result);
    assert.equal(message.attachmentDownloadLabel, 'Download 320kbps');
    const buttons = addAttachmentDownloadButton(
      message.components,
      'https://cdn.discordapp.com/attachments/audio.mp3',
      message.attachmentDownloadLabel!,
    )[0]!.toJSON().components;
    const downloadButton = buttons[0];
    assert.ok(downloadButton && 'url' in downloadButton);
    if (downloadButton && 'url' in downloadButton) {
      assert.equal(downloadButton.style, ButtonStyle.Link);
      assert.equal(downloadButton.url, 'https://cdn.discordapp.com/attachments/audio.mp3');
    }
  });

  it('switches between lyrics, track summary, and a private copyable lyrics response', async () => {
    const fetchLyrics: typeof fetch = async () =>
      Response.json([{ syncedLyrics: '[00:01.00]First line\n[00:02.00]Second line' }]);
    const lyrics = await fetchDownloaderLyrics('dl:l:homesick|wave to earth', fetchLyrics);
    assert.equal(lyrics, 'First line\nSecond line');

    const lyricsView = formatDownloaderLyricsMessage('homesick', 'wave to earth', lyrics);
    const lyricButtons = lyricsView.components[0]!.toJSON().components;
    const backId = lyricButtons[0] && 'custom_id' in lyricButtons[0] ? lyricButtons[0].custom_id : '';
    const copyId = lyricButtons[1] && 'custom_id' in lyricButtons[1] ? lyricButtons[1].custom_id : '';
    assert.equal(backId, 'dl:b:homesick|wave to earth');
    assert.equal(copyId, 'dl:c:homesick|wave to earth');
    assert.ok(isDownloaderLyricsBackAction(backId));
    assert.ok(isDownloaderLyricsCopyAction(copyId));
    assert.ok(
      formatDownloaderLyricsCopyMessage('homesick', lyrics)
        .toJSON().description?.includes('First line'),
    );
    assert.ok(isDownloaderLyricsAction('dl:l:homesick|wave to earth'));
  });

  it('updates the downloader message for lyrics and back actions while keeping copy private', async () => {
    const user = {
      id: '100000000000000002',
      username: 'member',
      discriminator: '0',
      avatar: null,
    };
    const makeButtonInteraction = (customId: string) =>
      ({
        id: 'lyrics-interaction',
        application_id: 'app',
        token: 'token',
        version: 1,
        type: InteractionType.MessageComponent,
        guild_id: 'g1',
        channel_id: 'c1',
        member: { permissions: '0', roles: [], user },
        data: { component_type: ComponentType.Button, custom_id: customId },
        message: {
          id: 'message',
          channel_id: 'c1',
          author: user,
          content: 'Original content',
          embeds: [{ type: 'rich', thumbnail: { url: 'https://example.com/cover.jpg' } }],
          components: [],
          attachments: [{ id: 'audio-attachment', filename: 'track.mp3', description: null }],
        },
      }) as unknown as APIInteraction;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => Response.json([{ plainLyrics: 'First line\nSecond line' }]);
    const snapshot: DownloaderMessageSnapshot = {
      content: null,
      embeds: [{ title: 'Original card', description: 'Original details', color: 0x22c55e }],
      components: [
        {
          type: 1,
          components: [{ type: 2, style: 5, label: 'Download', url: 'https://example.com/audio' }],
        },
      ],
      attachments: [{ id: 'audio-attachment', filename: 'track.mp3', description: null }],
    };

    try {
      const runtime = {
        rest: {} as REST,
        useCases: {
          manageDownloader: {
            async saveMessageSnapshot() {},
            async getMessageSnapshot() {
              return snapshot;
            },
          },
        } as unknown as AppUseCases,
      };
      const lyricsInteraction = makeButtonInteraction('dl:l:homesick|wave to earth');
      const lyricsResponse = await executeHttpInteraction(lyricsInteraction, runtime);
      assert.ok(lyricsResponse.embeds[0]?.description?.includes('First line'));
      assert.equal(lyricsResponse.content, 'Original content');
      assert.equal(lyricsResponse.attachments?.[0]?.id, 'audio-attachment');
      assert.equal(resolveInitialHttpAck(lyricsInteraction).type, InteractionResponseType.DeferredMessageUpdate);

      const backResponse = await executeHttpInteraction(
        makeButtonInteraction('dl:b:homesick|wave to earth'),
        runtime,
      );
      assert.equal(backResponse.embeds[0]?.title, 'Original card');
      assert.equal(backResponse.content, null);
      assert.equal(backResponse.components?.length, 1);
      assert.equal(backResponse.attachments?.[0]?.id, 'audio-attachment');

      const copyInteraction = makeButtonInteraction('dl:c:homesick|wave to earth');
      const copyResponse = await executeHttpInteraction(copyInteraction, runtime);
      assert.ok(copyResponse.embeds[0]?.description?.includes('Second line'));
      assert.equal(
        resolveInitialHttpAck(copyInteraction).type,
        InteractionResponseType.DeferredChannelMessageWithSource,
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('sets up dedicated category + channel, enforces channel restriction, and downloads via /api/play and /api/tiktok', async () => {
    const fakeMp3 = new Uint8Array([0x49, 0x44, 0x33, 0x03, 0x00, 0x00]);
    const fakeMp4 = new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70]);
    const apiRequests: Array<{ url: string; apiKey: string | null }> = [];
    const longLyrics = Array.from({ length: 120 }, (_, i) => `Line ${i + 1}: all my days belong to you`).join('\n');

    const stubFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const headers = new Headers(init?.headers);
      if (url.startsWith('https://api-downloader.netlify.app/api/play?')) {
        apiRequests.push({ url, apiKey: headers.get('x-api-key') });
        const parsed = new URL(url);
        const query = parsed.searchParams.get('q') ?? '';
        const isQuerySearch = query === 'homesick wave to earth';
        return Response.json({
          success: true,
          provider: 'youtube-play',
          data: {
            title: 'homesick',
            artist: 'wave to earth',
            album: '0.1 flaws and all.',
            duration: '3:52',
            thumbnail: 'https://i.scdn.co/image/cover.jpg',
            type: 'audio',
            audio: {
              url: isQuerySearch
                ? 'https://cdn.example.com/homesick-query.mp3'
                : 'https://cdn.example.com/blocked.mp3',
              streamUrl: 'https://api-downloader.netlify.app/api/audio/stream?q=homesick%20wave%20to%20earth',
              streamPath: '/api/audio/stream?q=homesick%20wave%20to%20earth',
              type: 'audio',
              quality: '128kbps',
            },
            lyrics: {
              trackName: 'homesick',
              artistName: 'wave to earth',
              plainLyrics: isQuerySearch ? longLyrics : 'I wanna go home\nAll my days are gray',
              lines: [],
            },
          },
        });
      }
      if (url.startsWith('https://itunes.apple.com/search?')) {
        if (url.includes('nevoursness')) {
          return Response.json({ results: [] });
        }
        return Response.json({
          results: [
            {
              trackName: 'homesick',
              artistName: 'wave to earth',
              collectionName: '0.1 flaws and all.',
              artworkUrl100: 'https://is1-ssl.mzstatic.com/image/thumb/cover/100x100bb.jpg',
              trackTimeMillis: 232000,
            },
            {
              trackName: 'Homesick',
              artistName: 'Noah Kahan',
              collectionName: 'Stick Season',
              artworkUrl100: 'https://is1-ssl.mzstatic.com/image/thumb/cover2/100x100bb.jpg',
              trackTimeMillis: 195000,
            },
            {
              trackName: 'Homesick',
              artistName: 'Dua Lipa',
              collectionName: 'Dua Lipa',
              artworkUrl100: 'https://is1-ssl.mzstatic.com/image/thumb/cover3/100x100bb.jpg',
              trackTimeMillis: 230000,
            },
          ],
        });
      }
      if (url.startsWith('https://lrclib.net/api/search?')) {
        return Response.json([
          {
            trackName: 'homesick',
            artistName: 'wave to earth',
            plainLyrics: 'I wanna go home\nAll my days are gray',
          },
        ]);
      }
      if (url.startsWith('https://api-downloader.netlify.app/api/tiktok/download?')) {
        apiRequests.push({ url, apiKey: headers.get('x-api-key') });
        return Response.json({
          success: true,
          provider: 'tiktok',
          data: {
            title: 'Late night acoustic session',
            author: 'Wave To Earth',
            authorProfile: {
              name: 'Wave To Earth',
              username: 'wavetoearth',
              avatar: 'https://cdn.example.com/avatar.jpg',
            },
            caption: 'live acoustic clip #indie',
            duration: '0:42',
            mediaCount: 1,
            stats: {
              views: 125000,
              likes: 18400,
              comments: 312,
              shares: 940,
            },
            thumbnail: 'https://cdn.example.com/tt-cover.jpg',
            type: 'video',
            primaryDownload: {
              url: 'https://cdn.example.com/tt-clip.mp4',
              type: 'video',
              quality: 'HD',
            },
            downloads: [
              {
                url: 'https://cdn.example.com/tt-clip.mp4',
                type: 'video',
                quality: 'HD',
              },
            ],
          },
        });
      }
      if (url === 'https://cdn.example.com/blocked.mp3') {
        return new Response('Forbidden', { status: 403 });
      }
      if (url === 'https://api-downloader.netlify.app/api/audio/stream?q=homesick%20wave%20to%20earth') {
        apiRequests.push({ url, apiKey: headers.get('x-api-key') });
        return new Response(fakeMp3, {
          status: 200,
          headers: { 'content-type': 'audio/mpeg' },
        });
      }
      if (url === 'https://cdn.example.com/homesick-query.mp3') {
        return new Response(fakeMp3, {
          status: 200,
          headers: { 'content-type': 'audio/mpeg' },
        });
      }
      if (url === 'https://cdn.example.com/tt-clip.mp4') {
        return new Response(fakeMp4, {
          status: 200,
          headers: { 'content-type': 'video/mp4' },
        });
      }
      return new Response('Not Found', { status: 404 });
    };

    const { useCase, configs, channels } = createDownloaderHarness(stubFetch);
    const useCases = {
      manageDownloader: useCase,
      accessPolicy: { allowedUserIds: new Set<string>() },
    } as unknown as AppUseCases;

    const rest = {
      async get(route: string) {
        if (route.endsWith('/roles')) return [];
        return { id: 'g1', name: 'Nusa Server', icon: null };
      },
      async post() {
        return { id: 'dl-panel-1' };
      },
    } as unknown as REST;

    const setupCmd = {
      id: 'int-sd',
      token: 'tok-sd',
      version: 1,
      type: InteractionType.ApplicationCommand,
      guild_id: 'g1',
      member: {
        permissions: PermissionFlagsBits.ManageChannels.toString(),
        roles: [],
        user: { id: '100000000000000001', username: 'admin', discriminator: '0', avatar: null },
      },
      data: { id: 'cmd-sd', name: 'setup-downloader', type: 1, options: [] },
    } as unknown as APIInteraction;

    assert.equal(isEphemeralHttpInteraction(setupCmd), true);
    const setupPicker = await executeHttpInteraction(setupCmd, { rest, useCases });
    assert.equal(setupPicker.embeds[0]?.title, heading(GLYPHS.anchor, 'Media Downloader Setup'));

    const applySetup = {
      id: 'int-sg',
      token: 'tok-sg',
      version: 1,
      type: InteractionType.MessageComponent,
      guild_id: 'g1',
      member: {
        permissions: PermissionFlagsBits.ManageChannels.toString(),
        roles: [],
        user: { id: '100000000000000001', username: 'admin', discriminator: '0', avatar: null },
      },
      data: { component_type: ComponentType.Button, custom_id: 'dl:sg:100000000000000001:new' },
    } as unknown as APIInteraction;
    const setupDone = await executeHttpInteraction(applySetup, { rest, useCases });
    assert.equal(setupDone.embeds[0]?.title, heading(GLYPHS.spark, 'Media Downloader Ready'));

    const cfg = configs.get('g1')!;
    assert.ok(cfg.categoryId);
    assert.ok(cfg.spotifyChannelId);
    assert.ok(cfg.tiktokChannelId);
    assert.ok(cfg.instagramChannelId);
    assert.equal(channels.get(cfg.categoryId)?.name, '➜ │ ↳゛ 𝗠𝗘𝗗𝗜𝗔 𝗗𝗢𝗪𝗡𝗟𝗢𝗔𝗗𝗘𝗥 ˎˊ-');
    assert.equal(channels.get(cfg.spotifyChannelId)?.name, '「🎵」│spotify');
    assert.equal(channels.get(cfg.tiktokChannelId)?.name, '「🎬」│tiktok');
    assert.equal(channels.get(cfg.instagramChannelId)?.name, '「📸」│instagram');
    assert.equal(channels.get(cfg.spotifyChannelId)?.parentId, cfg.categoryId);
    assert.equal(channels.get(cfg.tiktokChannelId)?.parentId, cfg.categoryId);
    assert.equal(channels.get(cfg.instagramChannelId)?.parentId, cfg.categoryId);

    const openBtn = {
      id: 'int-dl-open',
      token: 'tok-dl-open',
      version: 1,
      type: InteractionType.MessageComponent,
      guild_id: 'g1',
      member: {
        permissions: '0',
        user: { id: '100000000000000002', username: 'member', discriminator: '0', avatar: null },
      },
      data: { component_type: ComponentType.Button, custom_id: 'dl:open:spotify' },
    } as unknown as APIInteraction;
    const fastModal = tryExecuteFastHttpInteraction(openBtn, { allowedUserIds: new Set() });
    assert.equal(fastModal?.type, InteractionResponseType.Modal);
    assert.equal(fastModal?.data.custom_id, 'dl:m:spotify');

    const wrongChannelDownload = {
      id: 'int-dl-wrong',
      token: 'tok-dl-wrong',
      version: 1,
      type: InteractionType.ApplicationCommand,
      guild_id: 'g1',
      channel_id: 'other-ch',
      member: {
        permissions: '0',
        roles: [],
        user: { id: '100000000000000002', username: 'member', discriminator: '0', avatar: null },
      },
      data: {
        id: 'cmd-play',
        name: 'play',
        type: 1,
        options: [{ name: 'query', type: 3, value: 'https://open.spotify.com/track/2FZIabCRMEWAYfN69Ijn1U' }],
      },
    } as unknown as APIInteraction;
    assert.equal(isEphemeralHttpInteraction(wrongChannelDownload), false);
    const blockedRes = await executeHttpInteraction(wrongChannelDownload, { rest, useCases });
    assert.equal(blockedRes.embeds[0]?.title, heading(GLYPHS.cross, 'Action Blocked'));

    const crossChannelPlay = {
      ...wrongChannelDownload,
      id: 'int-play-in-tiktok',
      channel_id: cfg.tiktokChannelId,
    } as unknown as APIInteraction;
    const crossChannelRes = await executeHttpInteraction(crossChannelPlay, { rest, useCases });
    assert.equal(crossChannelRes.embeds[0]?.title, heading(GLYPHS.cross, 'Action Blocked'));

    const crossPlatformInSpotify = {
      ...wrongChannelDownload,
      id: 'int-tiktok-in-spotify',
      channel_id: cfg.spotifyChannelId,
      data: {
        id: 'cmd-play',
        name: 'play',
        type: 1,
        options: [{ name: 'query', type: 3, value: 'https://vt.tiktok.com/ZSk123abc' }],
      },
    } as unknown as APIInteraction;
    const crossPlatformRes = await executeHttpInteraction(crossPlatformInSpotify, { rest, useCases });
    assert.equal(crossPlatformRes.embeds[0]?.title, heading(GLYPHS.cross, 'Action Blocked'));

    const modalDownload = {
      id: 'int-dl-modal',
      token: 'tok-dl-modal',
      version: 1,
      type: InteractionType.ModalSubmit,
      guild_id: 'g1',
      channel_id: cfg.spotifyChannelId,
      member: {
        permissions: '0',
        roles: [],
        user: { id: '100000000000000002', username: 'member', discriminator: '0', avatar: null },
      },
      data: {
        custom_id: 'dl:m:spotify',
        components: [
          {
            type: ComponentType.Label,
            component: {
              type: ComponentType.TextInput,
              custom_id: 'url',
              value: 'https://open.spotify.com/track/2FZIabCRMEWAYfN69Ijn1U',
            },
          },
        ],
      },
    } as unknown as APIInteraction;
    assert.equal(resolveInitialHttpAck(modalDownload).data?.flags, undefined);
    const dlRes = await executeHttpInteraction(modalDownload, { rest, useCases });
    assert.equal(dlRes.embeds[0]?.title, heading(GLYPHS.spark, 'Download Ready'));
    assert.ok(!dlRes.embeds[0]?.description?.includes('I wanna go home'));
    assert.equal(dlRes.files?.length, 1);
    assert.equal(dlRes.files?.[0]?.name, 'wave-to-earth-homesick.mp3');
    assert.deepEqual(Buffer.from(dlRes.files?.[0]?.data ?? []), Buffer.from(fakeMp3));
    assert.equal(dlRes.followupFiles?.length, 1);
    assert.equal(dlRes.followupFiles?.[0]?.name, 'bot-banner.mp4');
    assert.equal(dlRes.followupFiles?.[0]?.contentType, 'video/mp4');
    const dlButtons = (dlRes.components?.[0] as { components?: Array<{ custom_id?: string; label?: string }> } | undefined)?.components ?? [];
    assert.equal(dlButtons.length, 2);
    assert.equal(dlButtons[1]?.custom_id, 'dl:l:homesick|wave to earth');
    assert.ok(isDownloaderLyricsAction(dlButtons[1]?.custom_id ?? ''));
    const lyricsModal = await buildDownloaderLyricsModal(dlButtons[1]!.custom_id!, stubFetch);
    assert.equal(lyricsModal.toJSON().custom_id, 'dl:m:lyrics');

    const notFoundQuery = {
      ...wrongChannelDownload,
      id: 'int-dl-notfound',
      channel_id: cfg.spotifyChannelId,
      data: {
        id: 'cmd-play',
        name: 'play',
        type: 1,
        options: [{ name: 'query', type: 3, value: 'nevoursness - joon' }],
      },
    } as unknown as APIInteraction;
    const notFoundRes = await executeHttpInteraction(notFoundQuery, { rest, useCases });
    assert.equal(notFoundRes.embeds[0]?.title, heading(GLYPHS.cross, 'Action Blocked'));
    assert.ok(notFoundRes.embeds[0]?.description?.includes('hanya menerima link lagu'));
    assert.equal(apiRequests[0]?.apiKey, 'secret-key');
    assert.ok(apiRequests[0]?.url.includes('/api/play?q='));
    assert.equal(apiRequests[1]?.url, 'https://api-downloader.netlify.app/api/audio/stream?q=homesick%20wave%20to%20earth');
    assert.equal(apiRequests[1]?.apiKey, 'secret-key');

    const youtubeBlockedInPlay = {
      ...wrongChannelDownload,
      id: 'int-dl-yt-blocked',
      channel_id: cfg.spotifyChannelId,
      data: {
        id: 'cmd-play',
        name: 'play',
        type: 1,
        options: [{ name: 'query', type: 3, value: 'https://youtu.be/RxiTWxP9Xf4' }],
      },
    } as unknown as APIInteraction;
    const ytBlockedRes = await executeHttpInteraction(youtubeBlockedInPlay, { rest, useCases });
    assert.equal(ytBlockedRes.embeds[0]?.title, heading(GLYPHS.cross, 'Action Blocked'));

    const longUrlFallback = await new ApiDownloaderClient({
      baseUrl: 'https://api-downloader.netlify.app',
      fetchFn: async (input) => {
        const u = typeof input === 'string' ? input : input.toString();
        if (u.includes('/api/play?')) {
          return Response.json({
            success: true,
            provider: 'spotidown',
            data: {
              title: 'Television / So Far So Good',
              artist: 'Rex Orange County',
              type: 'audio',
              audio: {
                url: `https://rapid.spotidown.app/v2?token=${'a'.repeat(560)}`,
                streamPath: '/api/audio/stream?q=https%3A%2F%2Fopen.spotify.com%2Ftrack%2F27rZYxE4l21wTaovX4WTnI',
                type: 'audio',
                quality: '128kbps',
              },
            },
          });
        }
        return new Response('Too Large', { status: 413 });
      },
    }).extractAndFetch('spotify', 'https://open.spotify.com/track/27rZYxE4l21wTaovX4WTnI');
    assert.equal(longUrlFallback.attachedFile, null);
    assert.ok(longUrlFallback.downloads.some((d) => d.url.length <= 512 && d.url.includes('/api/audio/stream')));
    const oversizedMsg = formatDownloadedMediaMessage(longUrlFallback);
    assert.ok(oversizedMsg.components.length === 1);

    const tiktokDownload = {
      ...wrongChannelDownload,
      id: 'int-dl-tt',
      channel_id: cfg.tiktokChannelId,
      data: {
        id: 'cmd-tt',
        name: 'tiktok',
        type: 1,
        options: [{ name: 'url', type: 3, value: 'https://vt.tiktok.com/ZSk123abc' }],
      },
    } as unknown as APIInteraction;
    assert.equal(isEphemeralHttpInteraction(tiktokDownload), false);
    const ttRes = await executeHttpInteraction(tiktokDownload, { rest, useCases });
    assert.equal(ttRes.embeds[0]?.title, heading(GLYPHS.spark, 'Download Ready'));
    assert.ok(ttRes.embeds[0]?.description?.includes('@wavetoearth'));
    assert.ok(ttRes.embeds[0]?.description?.includes('👁️ `125K`'));
    assert.ok(ttRes.embeds[0]?.description?.includes('❤️ `18.4K`'));
    assert.ok(ttRes.embeds[0]?.description?.includes('live acoustic clip #indie'));
    assert.equal(ttRes.files?.[0]?.name, 'wave-to-earth-late-night-acoustic-session.mp4');
    assert.deepEqual(Buffer.from(ttRes.files?.[0]?.data ?? []), Buffer.from(fakeMp4));

    const instagramInTiktok = {
      ...wrongChannelDownload,
      id: 'int-ig-wrong-ch',
      channel_id: cfg.tiktokChannelId,
      data: {
        id: 'cmd-ig',
        name: 'instagram',
        type: 1,
        options: [{ name: 'url', type: 3, value: 'https://www.instagram.com/reel/Dc8-_DptXHe/' }],
      },
    } as unknown as APIInteraction;
    const igWrongRes = await executeHttpInteraction(instagramInTiktok, { rest, useCases });
    assert.equal(igWrongRes.embeds[0]?.title, heading(GLYPHS.cross, 'Action Blocked'));
  });

  it('streams audio within guild boost & Netlify limits, aborts oversized chunked streams, and falls back on Discord 413', async () => {
    assert.equal(resolveGuildAttachmentLimitBytes(0), DEFAULT_DISCORD_ATTACHMENT_BYTES);
    assert.equal(resolveGuildAttachmentLimitBytes(2), NETLIFY_STREAM_ATTACHMENT_BYTES);

    let streamCanceled = false;
    const chunkedClient = new ApiDownloaderClient({
      baseUrl: 'https://api-downloader.netlify.app',
      fetchFn: async (input) => {
        const u = typeof input === 'string' ? input : input.toString();
        if (u.includes('/api/tiktok/download?')) {
          return Response.json({
            success: true,
            provider: 'tiktok',
            data: {
              title: 'Chunked Video',
              type: 'video',
              primaryDownload: {
                url: 'https://cdn.example.com/chunked.mp4',
                type: 'video',
                quality: 'HD',
              },
            },
          });
        }
        const oversizedStream = new ReadableStream<Uint8Array>({
          pull(controller) {
            controller.enqueue(new Uint8Array(64 * 1024));
          },
          cancel() {
            streamCanceled = true;
          },
        });
        return new Response(oversizedStream, {
          status: 200,
          headers: { 'content-type': 'video/mp4' },
        });
      },
    });

    const aborted = await chunkedClient.extractAndFetch(
      'tiktok',
      'https://vt.tiktok.com/ZSk123abc',
      128 * 1024,
    );
    assert.equal(streamCanceled, true);
    assert.equal(aborted.attachedFile, null);

    let compressorCalled = false;
    const compressedClient = new ApiDownloaderClient({
      baseUrl: 'https://api-downloader.netlify.app',
      fetchFn: async (input) => {
        const u = typeof input === 'string' ? input : input.toString();
        if (u.includes('/api/play?')) {
          return Response.json({
            success: true,
            provider: 'spotidown',
            data: {
              title: 'Television / So Far So Good',
              artist: 'Rex Orange County',
              duration: 263,
              type: 'audio',
              audio: {
                url: 'https://cdn.example.com/big.mp3',
                type: 'audio',
                quality: '320kbps',
              },
            },
          });
        }
        return new Response(new Uint8Array(10.5 * 1024 * 1024), {
          status: 200,
          headers: { 'content-type': 'audio/mpeg' },
        });
      },
      compressAudioFn: async ({ maxBytes }) => {
        compressorCalled = true;
        return { data: Buffer.alloc(Math.floor(maxBytes * 0.8), 0x41), bitrate: '256k' };
      },
    });
    const compressedRes = await compressedClient.extractAndFetch(
      'spotify',
      'https://open.spotify.com/track/27rZYxE4l21wTaovX4WTnI',
      DEFAULT_DISCORD_ATTACHMENT_BYTES,
    );
    assert.equal(compressorCalled, true);
    assert.ok(compressedRes.attachedFile);
    assert.ok(compressedRes.attachedFile.data.byteLength <= DEFAULT_DISCORD_ATTACHMENT_BYTES);

    let patchCalls = 0;
    const mockRest = {
      async patch(_route: string, opts: { files?: unknown[] }) {
        patchCalls += 1;
        if (opts.files && opts.files.length > 0) {
          throw Object.assign(new Error('Request entity too large'), { status: 413, code: 40005 });
        }
        return {};
      },
    } as unknown as REST;

    await patchInteractionOriginalMessage(mockRest, 'app-1', 'tok-1', {
      embeds: [],
      components: [],
      files: [{ name: 'test.mp3', data: new Uint8Array([1, 2, 3]), contentType: 'audio/mpeg' }],
    });
    assert.equal(patchCalls, 2);
  });

  it('adds a Discord attachment download button after the upload response', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    let patchCalls = 0;
    const mockRest = {
      async patch(_route: string, opts: { body?: Record<string, unknown> }) {
        patchCalls += 1;
        bodies.push(opts.body ?? {});
        if (patchCalls === 1) {
          return {
            attachments: [
              {
                id: 'attachment-1',
                filename: 'audio.mp3',
                url: 'https://cdn.discordapp.com/attachments/audio.mp3',
              },
            ],
          };
        }
        return {};
      },
    } as unknown as REST;

    await patchInteractionOriginalMessage(mockRest, 'app-1', 'tok-1', {
      embeds: [],
      components: [{ type: ComponentType.ActionRow, components: [] }],
      files: [{ name: 'audio.mp3', data: new Uint8Array([1, 2, 3]) }],
      attachmentDownloadLabel: 'Download 320kbps',
    });

    assert.equal(patchCalls, 2);
    const secondBody = bodies[1]!;
    const rows = secondBody.components as Array<{
      components: Array<{ style?: number; url?: string }>;
    }>;
    assert.equal(rows[0]?.components[0]?.style, ButtonStyle.Link);
    assert.equal(
      rows[0]?.components[0]?.url,
      'https://cdn.discordapp.com/attachments/audio.mp3',
    );
    assert.deepEqual(secondBody.attachments, [
      { id: 'attachment-1', filename: 'audio.mp3', description: undefined },
    ]);
  });
});
