import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ComponentType,
  InteractionResponseType,
  InteractionType,
  PermissionFlagsBits,
  type APIInteraction,
  type REST,
} from 'discord.js';
import { SendMessageUseCase } from '../src/application/use-cases/send-message.use-case.js';
import { ValidationError } from '../src/domain/errors/domain-error.js';
import type { SendCopyableMessageInput } from '../src/domain/services/discord-gateway.js';
import type { AppUseCases } from '../src/presentation/commands/command-types.js';
import { tryExecuteFastHttpInteraction } from '../src/presentation/http/discord-http-interactions.js';
import { executeHttpInteraction } from '../src/presentation/http/discord-http-interactions.js';

function createSendMessageHarness() {
  const sentMessages: SendCopyableMessageInput[] = [];
  const useCase = new SendMessageUseCase({
    async getChannelSummary(_guildId, channelId) {
      return {
        channelId,
        name: channelId,
        kind: channelId === 'voice-channel' ? 'voice' : 'text',
        parentId: null,
      };
    },
    async sendCopyableMessage(input) {
      sentMessages.push(input);
      return { messageId: 'message-1' };
    },
  });
  return { useCase, sentMessages };
}

describe('Send message command', () => {
  it('sends a copyable message to a selected text channel and validates content', async () => {
    const { useCase, sentMessages } = createSendMessageHarness();
    const input: SendCopyableMessageInput = {
      guildId: 'guild-1',
      channelId: 'rules-channel',
      content: 'Please read the rules.',
      button: { customId: 'sendmsg:copy', label: 'Salin', emoji: '📋' },
    };

    assert.deepEqual(await useCase.send(input), { messageId: 'message-1' });
    assert.deepEqual(sentMessages, [input]);
    await assert.rejects(useCase.send({ ...input, content: '   ' }), ValidationError);
    await assert.rejects(useCase.send({ ...input, content: 'x'.repeat(2001) }), ValidationError);
    await assert.rejects(
      useCase.send({ ...input, channelId: 'voice-channel' }),
      ValidationError,
    );
  });

  it('opens the send form from an HTTP slash command', () => {
    const interaction = {
      type: InteractionType.ApplicationCommand,
      guild_id: 'guild-1',
      data: { name: 'send-message', type: 1, options: [] },
      member: {
        user: { id: 'user-1' },
        permissions: PermissionFlagsBits.ManageGuild.toString(),
      },
    } as unknown as APIInteraction;

    const response = tryExecuteFastHttpInteraction(interaction, {
      allowedUserIds: new Set(),
    });

    assert.equal(response?.type, InteractionResponseType.Modal);
    assert.equal(response?.data.custom_id, 'sendmsg:submit');
  });

  it('sends form submissions with the copy button and returns the original text privately', async () => {
    const { useCase, sentMessages } = createSendMessageHarness();
    const useCases = {
      sendMessage: useCase,
      accessPolicy: { allowedUserIds: new Set<string>() },
    } as unknown as AppUseCases;
    const rest = {} as REST;
    const modal = {
      type: InteractionType.ModalSubmit,
      guild_id: 'guild-1',
      member: {
        user: { id: 'user-1' },
        permissions: PermissionFlagsBits.ManageGuild.toString(),
      },
      data: {
        custom_id: 'sendmsg:submit',
        components: [
          {
            type: 18,
            label: 'Channel tujuan',
            component: {
              type: ComponentType.ChannelSelect,
              custom_id: 'channel',
              values: ['rules-channel'],
            },
          },
          {
            type: 18,
            label: 'Isi pesan',
            component: {
              type: ComponentType.TextInput,
              custom_id: 'content',
              style: 2,
              value: 'Please read the rules.',
            },
          },
        ],
      },
    } as unknown as APIInteraction;

    const submitted = await executeHttpInteraction(modal, { rest, useCases });
    assert.ok(submitted.embeds[0]?.description?.includes('<#rules-channel>'));
    assert.equal(sentMessages[0]?.button.customId, 'sendmsg:copy');

    const copyClick = {
      type: InteractionType.MessageComponent,
      guild_id: 'guild-1',
      member: { user: { id: 'user-2' } },
      channel_id: 'rules-channel',
      data: {
        component_type: ComponentType.Button,
        custom_id: 'sendmsg:copy',
      },
      message: { id: 'message-1', content: 'Please read the rules.' },
    } as unknown as APIInteraction;
    const copied = await executeHttpInteraction(copyClick, { rest, useCases });
    assert.ok(copied.embeds[0]?.description?.includes('Please read the rules.'));
    assert.equal(copied.embeds[0]?.footer?.text, 'Pilih teks pesan untuk menyalinnya.');
  });
});
