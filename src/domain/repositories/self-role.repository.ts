import type { SelfRolePanel } from '../entities/self-role-panel.js';

export interface SelfRoleRepository {
  savePanel(panel: SelfRolePanel): Promise<void>;
  getPanelByMessageId(messageId: string): Promise<SelfRolePanel | null>;
}
