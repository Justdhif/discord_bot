import type {
  InviteStats,
  MemberInviteAttribution,
} from '../entities/invite-record.js';

export interface InviteRepository {
  recordJoin(attribution: MemberInviteAttribution): Promise<void>;
  recordLeave(guildId: string, memberId: string): Promise<MemberInviteAttribution | null>;
  getInviterStats(guildId: string, inviterId: string): Promise<InviteStats>;
  getTopInviters(guildId: string, limit: number): Promise<InviteStats[]>;
}
