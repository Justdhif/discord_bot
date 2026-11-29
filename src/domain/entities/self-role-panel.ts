export type SelfRolePanelMode = 'button' | 'select';

export interface SelfRoleItem {
  roleId: string;
  label: string;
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
