import type { InviteStats } from '../../domain/entities/invite-record.js';
import type { InviteRepository } from '../../domain/repositories/invite.repository.js';

export class ManageInvitesUseCase {
  constructor(private readonly inviteRepo: InviteRepository) {}

  async getMemberStats(guildId: string, inviterId: string): Promise<InviteStats> {
    return this.inviteRepo.getInviterStats(guildId, inviterId);
  }

  async getTopInviters(guildId: string, limit: number = 10): Promise<InviteStats[]> {
    const safeLimit = Math.min(20, Math.max(1, limit));
    return this.inviteRepo.getTopInviters(guildId, safeLimit);
  }
}
