import { ValidationError } from '../../domain/errors/domain-error.js';
import type { DiscordGateway } from '../../domain/services/discord-gateway.js';

export interface KickMemberInput {
  guildId: string;
  actorId: string;
  targetId: string;
  reason: string | null;
}

export class ModerateMemberUseCase {
  constructor(private readonly gateway: DiscordGateway) {}

  async kick(input: KickMemberInput): Promise<{ reason: string }> {
    if (input.actorId === input.targetId) {
      throw new ValidationError('Anda tidak dapat meng-kick diri sendiri.');
    }

    const reason = input.reason?.trim()
      ? input.reason.trim().slice(0, 512)
      : 'Tidak ada alasan yang diberikan.';

    await this.gateway.kickMember(
      input.guildId,
      input.actorId,
      input.targetId,
      reason,
    );

    return { reason };
  }
}
