import { NotFoundError } from '../../domain/errors/domain-error.js';
import type { GuildConfigRepository } from '../../domain/repositories/guild-config.repository.js';
import type { DiscordGateway } from '../../domain/services/discord-gateway.js';

export interface VerifyMemberResult {
  status: 'verified' | 'already_verified';
  roleId: string;
}

export class VerifyMemberUseCase {
  constructor(
    private readonly configRepo: GuildConfigRepository,
    private readonly gateway: DiscordGateway,
  ) {}

  async verify(guildId: string, userId: string): Promise<VerifyMemberResult> {
    const config = await this.configRepo.getByGuildId(guildId);
    if (!config.verifyRoleId) {
      throw new NotFoundError('Sistem verifikasi belum dikonfigurasi di server ini. Jalankan `/setup verify` terlebih dahulu.');
    }

    const added = await this.gateway.assignRole(
      guildId,
      userId,
      config.verifyRoleId,
      'Member verification',
    );

    return {
      status: added ? 'verified' : 'already_verified',
      roleId: config.verifyRoleId,
    };
  }
}
