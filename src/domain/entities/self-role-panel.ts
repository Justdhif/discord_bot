export type SelfRolePanelMode = 'button' | 'select' | 'single' | 'multiple';

export interface SelfRoleItem {
  roleId: string;
  label: string;
  emoji?: string;
}

export interface SelfRolePanel {
  guildId: string;
  channelId: string;
  messageId: string;
  title: string;
  description: string | null;
  mode: SelfRolePanelMode;
  roles: SelfRoleItem[];
}
