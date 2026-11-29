export interface InviteStats {
  guildId: string;
  inviterId: string;
  regular: number;
  left: number;
  total: number;
}

export interface MemberInviteAttribution {
  guildId: string;
  memberId: string;
  inviterId: string;
  inviteCode: string | null;
  joinedAt: number;
}

export function computeNetInvites(regular: number, left: number): number {
  return Math.max(0, regular - left);
}
