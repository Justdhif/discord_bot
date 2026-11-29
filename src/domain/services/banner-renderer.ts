export interface MemberBannerInput {
  kind: 'welcome' | 'left';
  username: string;
  displayName: string;
  avatarUrl: string;
  guildName: string;
  memberCount: number;
  customBackgroundUrl: string | null;
  customBackgroundBytes: Uint8Array | null;
}

export interface BannerRenderer {
  renderMemberBanner(input: MemberBannerInput): Promise<Uint8Array>;
}
