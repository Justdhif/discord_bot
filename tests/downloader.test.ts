import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  type APIInteraction,
  ComponentType,
  InteractionResponseType,
  InteractionType,
  PermissionFlagsBits,
  type REST,
} from 'discord.js';
import { ManageDownloaderUseCase } from '../src/application/use-cases/manage-downloader.use-case.js';
import { parseDownloaderUrl } from '../src/application/validation/downloader-url.js';
import type { DownloaderConfig } from '../src/domain/entities/downloader.js';
import { ValidationError } from '../src/domain/errors/domain-error.js';
import type { DownloaderRepository } from '../src/domain/repositories/downloader.repository.js';
import type {
  CreatedChannelResult,
  DiscordGateway,
} from '../src/domain/services/discord-gateway.js';
import { ApiDownloaderClient } from '../src/infrastructure/downloader/api-downloader.client.js';
import type { AppUseCases } from '../src/presentation/commands/command-types.js';
import {
  executeHttpInteraction,
  isEphemeralHttpInteraction,
  resolveInitialHttpAck,
  tryExecuteFastHttpInteraction,
} from '../src/presentation/http/discord-http-interactions.js';
import {
  GLYPHS,
  heading,
} from '../src/presentation/theme/bot-theme.js';

function createDownloaderHarness(fetchFn: typeof fetch) {
  const configs = new Map<string, DownloaderConfig>();
  const channels = new Map<string, CreatedChannelResult>();
  let seq = 0;

  const repo: DownloaderRepository = {
    async getConfigByGuildId(guildId) {
      return configs.get(guildId) ?? null;
    },
    async upsertConfig(config) {
      configs.set(config.guildId, { ...config });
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

describe('Media Downloader (Spotify, TikTok, Instagram)', () => {
  it('validates Spotify track, TikTok, and Instagram URLs and rejects invalid/playlist URLs', () => {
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
    assert.deepEqual(parseDownloaderUrl('https://tt.site/t/ZSk123abc'), {
      platform: 'tiktok',
      canonicalUrl: 'https://vt.tiktok.com/ZSk123abc',
    });
    assert.deepEqual(parseDownloaderUrl('https://www.instagram.com/reel/Dc8-_DptXHe/?igsh=1'), {
      platform: 'instagram',
      canonicalUrl: 'https://www.instagram.com/reel/Dc8-_DptXHe/',
    });

    assert.throws(
      () => parseDownloaderUrl('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M'),
      ValidationError,
    );
    assert.throws(() => parseDownloaderUrl('https://example.com/file.mp4'), ValidationError);
  });

  it('sets up dedicated category + channel, enforces channel restriction, and downloads via HTTP', async () => {
    const fakeMp3 = new Uint8Array([0x49, 0x44, 0x33, 0x03, 0x00, 0x00]);
    const apiRequests: Array<{ url: string; apiKey: string | null }> = [];

    const stubFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const headers = new Headers(init?.headers);
      if (url.startsWith('https://api-downloader.netlify.app/api/')) {
        apiRequests.push({ url, apiKey: headers.get('x-api-key') });
        return Response.json({
          success: true,
          provider: 'spotisaver',
          data: {
            title: 'homesick',
            artist: 'wave to earth',
            album: '0.1 flaws and all.',
            thumbnail: 'https://i.scdn.co/image/cover.jpg',
            type: 'audio',
            primaryDownload: {
              url: 'https://cdn.example.com/homesick.mp3',
              type: 'audio',
              quality: '320kbps',
            },
            downloads: [
              {
                url: 'https://cdn.example.com/homesick.mp3',
                type: 'audio',
                quality: '320kbps',
              },
            ],
          },
        });
      }
      if (url === 'https://cdn.example.com/homesick.mp3') {
        return new Response(fakeMp3, {
          status: 200,
          headers: { 'content-type': 'audio/mpeg' },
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
    assert.equal(channels.get(cfg.categoryId)?.name, '➜ │ ↳゛ 𝗠𝗘𝗗𝗜𝗔 𝗗𝗢𝗪𝗡𝗟𝗢𝗔𝗗𝗘𝗥 ˎˊ-');
    assert.equal(channels.get(cfg.channelId)?.name, '「📥」│media・downloader');
    assert.equal(channels.get(cfg.channelId)?.parentId, cfg.categoryId);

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
      data: { component_type: ComponentType.Button, custom_id: 'dl:open' },
    } as unknown as APIInteraction;
    const fastModal = tryExecuteFastHttpInteraction(openBtn, { allowedUserIds: new Set() });
    assert.equal(fastModal?.type, InteractionResponseType.Modal);
    assert.equal(fastModal?.data.custom_id, 'dl:m:go');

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
        id: 'cmd-dl',
        name: 'download',
        type: 1,
        options: [{ name: 'url', type: 3, value: 'https://open.spotify.com/track/2FZIabCRMEWAYfN69Ijn1U' }],
      },
    } as unknown as APIInteraction;
    assert.equal(isEphemeralHttpInteraction(wrongChannelDownload), false);
    const blockedRes = await executeHttpInteraction(wrongChannelDownload, { rest, useCases });
    assert.equal(blockedRes.embeds[0]?.title, heading(GLYPHS.cross, 'Action Blocked'));

    const modalDownload = {
      id: 'int-dl-modal',
      token: 'tok-dl-modal',
      version: 1,
      type: InteractionType.ModalSubmit,
      guild_id: 'g1',
      channel_id: cfg.channelId,
      member: {
        permissions: '0',
        roles: [],
        user: { id: '100000000000000002', username: 'member', discriminator: '0', avatar: null },
      },
      data: {
        custom_id: 'dl:m:go',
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
    assert.equal(dlRes.files?.[0]?.name, 'wave-to-earth-homesick.mp3');
    assert.deepEqual(dlRes.files?.[0]?.data, fakeMp3);
    assert.equal(apiRequests[0]?.apiKey, 'secret-key');
    assert.ok(apiRequests[0]?.url.includes('/api/spotify/download?url='));
  });
});
