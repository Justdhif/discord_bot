import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ManageBotProfileUseCase } from '../src/application/use-cases/manage-bot-profile.use-case.js';
import type { BotPresenceConfig } from '../src/domain/entities/bot-profile.js';
import { ValidationError } from '../src/domain/errors/domain-error.js';
import type { BotPresenceRepository } from '../src/domain/repositories/bot-presence.repository.js';
import type { DiscordGateway } from '../src/domain/services/discord-gateway.js';

function createMocks(presenceApplied = true) {
  let savedPresence: BotPresenceConfig | null = null;
  const gatewayCalls: Array<{ method: string; args: unknown[] }> = [];

  const presenceRepo: BotPresenceRepository = {
    async findPresence() {
      return savedPresence;
    },
    async savePresence(config) {
      savedPresence = config;
      return config;
    },
  };

  const gateway = {
    async updateBotUsername(username: string) {
      gatewayCalls.push({ method: 'updateBotUsername', args: [username] });
      return { username };
    },
    async updateBotNickname(guildId: string, nickname: string | null) {
      gatewayCalls.push({ method: 'updateBotNickname', args: [guildId, nickname] });
      return { nickname };
    },
    async updateBotAvatar(imageData: Uint8Array | null) {
      gatewayCalls.push({ method: 'updateBotAvatar', args: [imageData] });
      return { avatarUrl: 'https://cdn.discordapp.com/avatars/bot/hash.png' };
    },
    async updateBotBanner(imageData: Uint8Array | null) {
      gatewayCalls.push({ method: 'updateBotBanner', args: [imageData] });
      return { bannerUrl: imageData ? 'https://cdn.discordapp.com/banners/bot/hash.png' : null };
    },
    async updateBotPresence(config: BotPresenceConfig) {
      gatewayCalls.push({ method: 'updateBotPresence', args: [config] });
      return { config, applied: presenceApplied };
    },
  } as unknown as DiscordGateway;

  return {
    useCase: new ManageBotProfileUseCase(gateway, presenceRepo),
    gatewayCalls,
    getSavedPresence: () => savedPresence,
    setSavedPresence: (config: BotPresenceConfig) => {
      savedPresence = config;
    },
  };
}

describe('ManageBotProfileUseCase', () => {
  it('validates and updates global username and server nickname', async () => {
    const { useCase, gatewayCalls } = createMocks();

    const globalResult = await useCase.updateName({
      guildId: 'g1',
      scope: 'global',
      name: '  Aesthetic Bot  ',
      reset: false,
    });
    assert.deepEqual(globalResult, { scope: 'global', name: 'Aesthetic Bot' });

    const nickReset = await useCase.updateName({
      guildId: 'g1',
      scope: 'nickname',
      name: null,
      reset: true,
    });
    assert.deepEqual(nickReset, { scope: 'nickname', name: null });
    assert.equal(gatewayCalls.length, 2);

    await assert.rejects(
      () => useCase.updateName({ guildId: 'g1', scope: 'global', name: 'A', reset: false }),
      (error) => error instanceof ValidationError,
    );
  });

  it('requires image data unless reset is true for avatar and banner', async () => {
    const { useCase } = createMocks();

    await assert.rejects(
      () => useCase.updateAvatar({ imageData: null, reset: false }),
      (error) => error instanceof ValidationError,
    );

    const avatarReset = await useCase.updateAvatar({ imageData: null, reset: true });
    assert.equal(avatarReset.reset, true);

    const bannerUpdated = await useCase.updateBanner({
      imageData: new Uint8Array([1, 2, 3]),
      reset: false,
    });
    assert.equal(bannerUpdated.reset, false);
    assert.ok(bannerUpdated.bannerUrl);
  });

  it('persists and restores presence while allowing partial updates', async () => {
    const { useCase, gatewayCalls, getSavedPresence } = createMocks();

    const first = await useCase.updatePresence({
      status: 'dnd',
      activityType: 'watching',
      activityText: 'Server Logs',
      clearActivity: false,
    });
    assert.deepEqual(first, {
      config: {
        status: 'dnd',
        activityType: 'watching',
        activityText: 'Server Logs',
      },
      applied: true,
    });

    const second = await useCase.updatePresence({
      status: 'idle',
      activityType: null,
      activityText: null,
      clearActivity: false,
    });
    assert.deepEqual(second, {
      config: {
        status: 'idle',
        activityType: 'watching',
        activityText: 'Server Logs',
      },
      applied: true,
    });

    const restored = await useCase.restorePresence();
    assert.deepEqual(restored, getSavedPresence());
    assert.equal(gatewayCalls.filter((c) => c.method === 'updateBotPresence').length, 2);

    const cleared = await useCase.updatePresence({
      status: null,
      activityType: null,
      activityText: null,
      clearActivity: true,
    });
    assert.deepEqual(cleared.config, {
      status: 'idle',
      activityType: null,
      activityText: null,
    });
  });

  it('applies presence queued by the HTTP worker and avoids repeating unchanged updates', async () => {
    const { useCase, gatewayCalls, setSavedPresence } = createMocks();
    const queuedPresence: BotPresenceConfig = {
      status: 'online',
      activityType: 'playing',
      activityText: 'v6.1.8',
    };
    setSavedPresence(queuedPresence);

    assert.deepEqual(await useCase.restorePresence(), queuedPresence);
    assert.deepEqual(await useCase.restorePresence(), queuedPresence);
    assert.equal(gatewayCalls.filter((call) => call.method === 'updateBotPresence').length, 1);
  });

  it('returns queued status when the gateway is unavailable in serverless mode', async () => {
    const { useCase, getSavedPresence } = createMocks(false);
    const result = await useCase.updatePresence({
      status: 'online',
      activityType: 'playing',
      activityText: 'v6.1.8',
      clearActivity: false,
    });

    assert.equal(result.applied, false);
    assert.deepEqual(result.config, getSavedPresence());
  });
});
