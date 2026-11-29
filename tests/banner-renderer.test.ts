import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createCanvas } from '@napi-rs/canvas';
import { ConfigureGuildUseCase } from '../src/application/use-cases/configure-guild.use-case.js';
import { HandleMemberEventsUseCase } from '../src/application/use-cases/handle-member-events.use-case.js';
import { validateOptionalBannerUrl } from '../src/application/validation/input-guards.js';
import {
  createEmptyGuildConfig,
  type GuildConfig,
} from '../src/domain/entities/guild-config.js';
import { ValidationError } from '../src/domain/errors/domain-error.js';
import type { GuildConfigRepository } from '../src/domain/repositories/guild-config.repository.js';
import type { InviteRepository } from '../src/domain/repositories/invite.repository.js';
import type { DiscordGateway } from '../src/domain/services/discord-gateway.js';
import { CanvasBannerRenderer } from '../src/infrastructure/media/canvas-banner-renderer.js';

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47];

describe('custom welcome and left banner renderer', () => {
  it('validates custom banner URLs strictly', () => {
    assert.equal(
      validateOptionalBannerUrl('https://cdn.example.com/banner.png'),
      'https://cdn.example.com/banner.png',
    );
    assert.throws(
      () => validateOptionalBannerUrl('http://cdn.example.com/banner.png'),
      (err) => err instanceof ValidationError,
    );
    assert.throws(
      () => validateOptionalBannerUrl('https://127.0.0.1/secret.png'),
      (err) => err instanceof ValidationError,
    );
  });

  it('renders valid PNG banners for default and custom background buffers', async () => {
    const renderer = new CanvasBannerRenderer();

    const defaultPng = await renderer.renderMemberBanner({
      kind: 'welcome',
      username: 'justdhif',
      displayName: 'JustDhif',
      avatarUrl: '',
      guildName: 'dcbot HQ',
      memberCount: 42,
      customBackgroundUrl: null,
      customBackgroundBytes: null,
    });
    assert.deepEqual([...defaultPng.slice(0, 4)], PNG_MAGIC);

    const bgCanvas = createCanvas(400, 200);
    const bgCtx = bgCanvas.getContext('2d');
    bgCtx.fillStyle = '#1D4ED8';
    bgCtx.fillRect(0, 0, 400, 200);
    const customBg = new Uint8Array(bgCanvas.toBuffer('image/png'));

    const customPng = await renderer.renderMemberBanner({
      kind: 'left',
      username: 'member_one',
      displayName: 'Member With A Very Long Display Name For Fitting',
      avatarUrl: '',
      guildName: 'dcbot HQ',
      memberCount: 41,
      customBackgroundUrl: null,
      customBackgroundBytes: customBg,
    });
    assert.deepEqual([...customPng.slice(0, 4)], PNG_MAGIC);
    assert.ok(customPng.byteLength > 5_000);
  });

  it('persists custom banner bytes and renders banner on member join', async () => {
    const store = new Map<string, GuildConfig>();
    const configRepo: GuildConfigRepository = {
      async getByGuildId(guildId) {
        return store.get(guildId) ?? createEmptyGuildConfig(guildId);
      },
      async upsert(config) {
        store.set(config.guildId, config);
      },
    };
    const inviteRepo: InviteRepository = {
      async recordJoin() {},
      async recordLeave() {
        return null;
      },
      async getInviterStats(guildId, inviterId) {
        return { guildId, inviterId, regular: 1, left: 0, total: 1 };
      },
      async getTopInviters() {
        return [];
      },
    };
    const dummyGateway = {} as DiscordGateway;

    const configure = new ConfigureGuildUseCase(configRepo, dummyGateway);
    const bgCanvas = createCanvas(200, 100);
    const customBg = new Uint8Array(bgCanvas.toBuffer('image/png'));

    await configure.setWelcomeConfig({
      guildId: 'g1',
      channelId: 'ch-welcome',
      bannerData: customBg,
    });

    const eventsUseCase = new HandleMemberEventsUseCase(
      configRepo,
      inviteRepo,
      dummyGateway,
      new CanvasBannerRenderer(),
    );

    const joined = await eventsUseCase.handleJoin({
      guildId: 'g1',
      guildName: 'dcbot HQ',
      memberCount: 10,
      memberId: 'u1',
      username: 'newuser',
      displayName: 'New User',
      avatarUrl: '',
      isBot: false,
      inviterId: null,
      inviteCode: null,
      joinedAtMs: Date.now(),
    });

    assert.equal(joined.welcomeChannelId, 'ch-welcome');
    assert.ok(joined.bannerPng);
    assert.deepEqual([...joined.bannerPng.slice(0, 4)], PNG_MAGIC);
  });
});
