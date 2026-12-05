import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ComponentType,
  InteractionResponseType,
  InteractionType,
  PermissionFlagsBits,
  type APIInteraction,
} from 'discord.js';
import { ManageSocialNotifierUseCase } from '../src/application/use-cases/manage-social-notifier.use-case.js';
import { ValidationError } from '../src/domain/errors/domain-error.js';
import type { SocialNotifierProfile } from '../src/domain/entities/social-notifier.js';
import type { SocialNotifierRepository } from '../src/domain/repositories/social-notifier.repository.js';
import type { CreateChannelInput } from '../src/domain/services/discord-gateway.js';
import { tryExecuteFastHttpInteraction } from '../src/presentation/http/discord-http-interactions.js';

function createNotifierHarness() {
  const profiles = new Map<string, SocialNotifierProfile>();
  const sentMessages: Array<{ channelId: string; content: string }> = [];
  const createdChannels: CreateChannelInput[] = [];
  let channelId: string | null = null;

  const repo: SocialNotifierRepository = {
    async getChannelId() {
      return channelId;
    },
    async setChannelId(_guildId, nextChannelId) {
      channelId = nextChannelId;
    },
    async listProfiles(guildId) {
      return [...profiles.values()].filter((profile) => profile.guildId === guildId);
    },
    async createProfile(profile) {
      const key = `${profile.guildId}:${profile.platform}`;
      if (profiles.has(key)) return false;
      profiles.set(key, profile);
      return true;
    },
    async updateProfile(profile) {
      const key = `${profile.guildId}:${profile.platform}`;
      if (!profiles.has(key)) return false;
      profiles.set(key, profile);
      return true;
    },
    async deleteProfiles(guildId, platforms) {
      for (const platform of platforms) profiles.delete(`${guildId}:${platform}`);
    },
  };

  const gateway = {
    async createChannel(input: CreateChannelInput) {
      createdChannels.push(input);
      return {
        channelId: 'created-channel',
        name: input.name,
        kind: input.kind,
        parentId: input.parentId,
      };
    },
    async getChannelSummary(_guildId: string, selectedChannelId: string) {
      return {
        channelId: selectedChannelId,
        name: 'announcements',
        kind: 'text' as const,
        parentId: null,
      };
    },
    async sendEveryoneNotification(targetChannelId: string, content: string) {
      sentMessages.push({ channelId: targetChannelId, content });
    },
  };

  return {
    useCase: new ManageSocialNotifierUseCase(repo, gateway),
    createdChannels,
    sentMessages,
    get channelId() {
      return channelId;
    },
  };
}

describe('Social notifier', () => {
  it('creates a formatted target channel or saves a selected text channel', async () => {
    const harness = createNotifierHarness();
    const created = await harness.useCase.open('guild-1', null);

    assert.equal(created.channelId, 'created-channel');
    assert.match(harness.createdChannels[0]!.name, /^「📢」│social・notifier$/);
    assert.equal(harness.channelId, 'created-channel');

    const selected = await harness.useCase.open('guild-1', 'selected-channel');
    assert.equal(selected.channelId, 'selected-channel');
    assert.equal(harness.createdChannels.length, 1);
    assert.equal(harness.channelId, 'selected-channel');
  });

  it('validates profile URLs, sends broadcasts, and deletes multiple profiles', async () => {
    const harness = createNotifierHarness();
    await harness.useCase.open('guild-1', 'channel-1');

    await assert.rejects(
      harness.useCase.addProfile({
        guildId: 'guild-1',
        platform: 'instagram',
        profileUrl: 'http://example.com/profile',
      }),
      ValidationError,
    );

    const added = await harness.useCase.addProfile({
      guildId: 'guild-1',
      platform: 'instagram',
      profileUrl: 'https://instagram.com/example',
    });
    assert.equal(added.profileUrl, 'https://instagram.com/example');
    await assert.rejects(
      harness.useCase.addProfile({
        guildId: 'guild-1',
        platform: 'instagram',
        profileUrl: 'https://instagram.com/duplicate',
      }),
      ValidationError,
    );

    const edited = await harness.useCase.editProfile({
      guildId: 'guild-1',
      platform: 'instagram',
      profileUrl: 'https://instagram.com/updated',
    });
    await harness.useCase.addProfile({
      guildId: 'guild-1',
      platform: 'youtube',
      profileUrl: 'https://youtube.com/@example',
    });
    await harness.useCase.broadcast('guild-1', '@everyone updated');
    assert.equal(edited.profileUrl, 'https://instagram.com/updated');
    assert.deepEqual(harness.sentMessages, [
      { channelId: 'channel-1', content: '@everyone updated' },
    ]);

    assert.deepEqual(
      await harness.useCase.deleteProfiles('guild-1', ['instagram', 'youtube']),
      ['instagram', 'youtube'],
    );
    assert.deepEqual(await harness.useCase.listProfiles('guild-1'), []);
  });

  it('opens the HTTP delete form with a multi-platform select', () => {
    const interaction = {
      type: InteractionType.MessageComponent,
      guild_id: 'guild-1',
      data: {
        component_type: ComponentType.Button,
        custom_id: 'notifier:delete:user-1:instagram,youtube',
      },
      member: {
        user: { id: 'user-1' },
        permissions: PermissionFlagsBits.ManageGuild.toString(),
      },
    } as unknown as APIInteraction;

    const response = tryExecuteFastHttpInteraction(interaction, {
      allowedUserIds: new Set(),
    });

    assert.equal(response?.type, InteractionResponseType.Modal);
    const menu = response?.data.components?.[0] as
      | { component?: { min_values?: number; max_values?: number } }
      | undefined;
    assert.equal(menu?.component?.min_values, 1);
    assert.equal(menu?.component?.max_values, 2);
  });
});
