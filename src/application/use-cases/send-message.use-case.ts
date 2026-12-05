import { ValidationError } from '../../domain/errors/domain-error.js';
import type { DiscordGateway, SendCopyableMessageInput } from '../../domain/services/discord-gateway.js';

export class SendMessageUseCase {
  constructor(
    private readonly gateway: Pick<
      DiscordGateway,
      'getChannelSummary' | 'sendCopyableMessage'
    >,
  ) {}

  async send(input: SendCopyableMessageInput): Promise<{ messageId: string }> {
    if (!input.content.trim()) {
      throw new ValidationError('Pesan tidak boleh kosong.');
    }
    if (input.content.length > 2000) {
      throw new ValidationError('Pesan maksimal 2.000 karakter.');
    }

    const channel = await this.gateway.getChannelSummary(input.guildId, input.channelId);
    if (channel.kind !== 'text' && channel.kind !== 'announcement') {
      throw new ValidationError('Pilih channel text atau announcement untuk mengirim pesan.');
    }

    return this.gateway.sendCopyableMessage(input);
  }
}
