import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { InteractionResponseType, InteractionType, type APIInteraction } from 'discord.js';
import { ManageAmPremiumUseCase } from '../src/application/use-cases/manage-am-premium.use-case.js';
import { ValidationError } from '../src/domain/errors/domain-error.js';
import type { AmPremiumClient } from '../src/domain/services/am-premium-client.js';
import type { DiscordGateway } from '../src/domain/services/discord-gateway.js';
import type { AppUseCases } from '../src/presentation/commands/command-types.js';
import {
  AM_SEND_LINK_BTN_ID,
  AM_VERIFY_LINK_BTN_ID,
  formatAmPremiumPanelMessage,
} from '../src/presentation/formatters/am-premium.formatter.js';
import {
  AM_SEND_LINK_MODAL_ID,
  AM_VERIFY_LINK_MODAL_ID,
} from '../src/presentation/helpers/am-premium-handler.js';
import {
  executeHttpInteraction,
  tryExecuteFastHttpInteraction,
} from '../src/presentation/http/discord-http-interactions.js';

describe('AM Premium Generator', () => {
  it('supports existing or auto-created channel and validates inputs', async () => {
    const createdChannels: Array<{ name: string; parentId: string | null }> = [];
    const gateway = {
      createChannel: async (input: { name: string; parentId: string | null }) => {
        createdChannels.push({ name: input.name, parentId: input.parentId });
        return { channelId: 'ch-new-am', name: input.name };
      },
    } as unknown as DiscordGateway;

    const client: AmPremiumClient = {
      sendLink: async (email) => ({ success: true, message: `Link dikirim ke ${email}` }),
      verifyLink: async (input) => ({
        success: true,
        isPremium: true,
        message: `Verified ${input.link}`,
      }),
    };

    const useCase = new ManageAmPremiumUseCase(gateway, client);

    const existing = await useCase.setupPanelChannel({ guildId: 'g1', channelId: 'ch-old' });
    assert.deepEqual(existing, { channelId: 'ch-old', created: false });
    assert.equal(createdChannels.length, 0);

    const created = await useCase.setupPanelChannel({ guildId: 'g1', categoryId: 'cat-1' });
    assert.deepEqual(created, { channelId: 'ch-new-am', created: true });
    assert.equal(createdChannels[0]?.parentId, 'cat-1');

    await assert.rejects(() => useCase.sendLink('invalid-email'), ValidationError);
    await assert.rejects(() => useCase.verifyLink('  '), ValidationError);
  });

  it('renders panel with 2 labeled buttons and handles HTTP setup, modal open, and submit', async () => {
    const panel = formatAmPremiumPanelMessage('Test Guild');
    const buttons = panel.components[0].toJSON().components as Array<{
      custom_id?: string;
      label?: string;
    }>;
    assert.equal(buttons.length, 2);
    assert.equal(buttons[0]?.custom_id, AM_SEND_LINK_BTN_ID);
    assert.equal(buttons[0]?.label, 'Kirim Link');
    assert.equal(buttons[1]?.custom_id, AM_VERIFY_LINK_BTN_ID);
    assert.equal(buttons[1]?.label, 'Verifikasi Link');

    const policy = { allowedUserIds: new Set<string>() };
    const postedBodies: unknown[] = [];
    const rest = {
      get: async (route: string) => {
        if (route.includes('/guilds/g1/roles')) return [];
        return { id: 'g1', name: 'Test Guild', icon: null };
      },
      post: async (_route: string, opts: { body: unknown }) => {
        postedBodies.push(opts.body);
        return { id: 'msg-am-1' };
      },
    } as never;

    const client: AmPremiumClient = {
      sendLink: async (email) => ({ success: true, message: `Dikirim ke ${email}` }),
      verifyLink: async ({ link, email }) => ({
        success: true,
        isPremium: true,
        message: `Aktif untuk ${email ?? 'akun'} (${link})`,
      }),
    };
    const gateway = {
      createChannel: async () => ({ channelId: 'ch-am-gen', name: '✨│am·premium' }),
    } as unknown as DiscordGateway;
    const useCases = {
      accessPolicy: policy,
      manageAmPremium: new ManageAmPremiumUseCase(gateway, client),
    } as unknown as AppUseCases;

    const setupRes = await executeHttpInteraction(
      {
        id: 'i-am-1',
        application_id: 'app-1',
        type: InteractionType.ApplicationCommand,
        guild_id: 'g1',
        channel_id: 'ch-cmd',
        token: 't1',
        version: 1,
        member: { user: { id: '100000000000000001', username: 'admin' }, permissions: String(1n << 4n) },
        data: { id: 'cmd-am', name: 'setup-ampremium', type: 1, options: [] },
      } as unknown as APIInteraction,
      { rest, useCases },
    );
    assert.equal(postedBodies.length, 1);
    assert.ok(setupRes.embeds[0]?.description?.includes('<#ch-am-gen>'));

    const sendModal = tryExecuteFastHttpInteraction(
      {
        type: InteractionType.MessageComponent,
        guild_id: 'g1',
        member: { user: { id: 'u2' } },
        data: { component_type: 2, custom_id: AM_SEND_LINK_BTN_ID },
      } as unknown as APIInteraction,
      policy,
    );
    assert.equal(sendModal?.type, InteractionResponseType.Modal);
    assert.equal(sendModal?.data?.custom_id, AM_SEND_LINK_MODAL_ID);

    const verifyModal = tryExecuteFastHttpInteraction(
      {
        type: InteractionType.MessageComponent,
        guild_id: 'g1',
        member: { user: { id: 'u2' } },
        data: { component_type: 2, custom_id: AM_VERIFY_LINK_BTN_ID },
      } as unknown as APIInteraction,
      policy,
    );
    assert.equal(verifyModal?.type, InteractionResponseType.Modal);
    assert.equal(verifyModal?.data?.custom_id, AM_VERIFY_LINK_MODAL_ID);

    const sendSubmit = await executeHttpInteraction(
      {
        id: 'i-am-2',
        application_id: 'app-1',
        type: InteractionType.ModalSubmit,
        guild_id: 'g1',
        channel_id: 'ch-am-gen',
        token: 't2',
        version: 1,
        member: { user: { id: 'u2', username: 'user' }, permissions: '0' },
        data: {
          custom_id: AM_SEND_LINK_MODAL_ID,
          components: [{ type: 1, components: [{ type: 4, custom_id: 'email', value: 'a@b.com' }] }],
        },
      } as unknown as APIInteraction,
      { rest, useCases },
    );
    assert.ok(sendSubmit.embeds[0]?.description?.includes('Dikirim ke a@b.com'));

    const verifySubmit = await executeHttpInteraction(
      {
        id: 'i-am-3',
        application_id: 'app-1',
        type: InteractionType.ModalSubmit,
        guild_id: 'g1',
        channel_id: 'ch-am-gen',
        token: 't3',
        version: 1,
        member: { user: { id: 'u2', username: 'user' }, permissions: '0' },
        data: {
          custom_id: AM_VERIFY_LINK_MODAL_ID,
          components: [
            { type: 1, components: [{ type: 4, custom_id: 'link', value: 'https://am.test/oob' }] },
            { type: 1, components: [{ type: 4, custom_id: 'email', value: 'a@b.com' }] },
          ],
        },
      } as unknown as APIInteraction,
      { rest, useCases },
    );
    assert.ok(verifySubmit.embeds[0]?.description?.includes('Aktif untuk a@b.com'));
  });
});
