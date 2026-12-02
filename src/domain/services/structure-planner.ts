export interface GuildContextItem {
  id: string;
  name: string;
  position?: number;
}

export interface GuildCategoryContextItem extends GuildContextItem {
  overwrites?: PlannedPermissionOverwrite[];
}

export interface GuildChannelContextItem extends GuildContextItem {
  parentId: string | null;
}

export interface GuildStructureContext {
  guildName: string;
  everyoneRoleId: string;
  roles: GuildContextItem[];
  categories: GuildCategoryContextItem[];
  channels?: GuildChannelContextItem[];
}

export interface PlannedPermissionOverwrite {
  roleId: string;
  allow: string[];
  deny: string[];
}

export type RolePositionPlacement = 'top' | 'bottom' | null;

export interface PlannedRole {
  name: string;
  emoji?: string | null;
  permissions: string[];
  colorHex: string | null;
  hoist: boolean;
  mentionable: boolean;
  positionPlacement?: RolePositionPlacement;
  reasoning: string;
}

export type PlannedTempVoiceRole = 'hub' | 'control';

export interface PlannedCategoryChildChannel {
  name: string;
  emoji?: string | null;
  kind: 'text' | 'voice' | 'announcement' | 'forum';
  topic: string | null;
  tempVoiceRole?: PlannedTempVoiceRole | null;
  overwrites: PlannedPermissionOverwrite[];
}

export interface PlannedCategory {
  name: string;
  overwrites: PlannedPermissionOverwrite[];
  channels: PlannedCategoryChildChannel[];
  reasoning: string;
}

export interface PlannedChannel {
  name: string;
  emoji?: string | null;
  kind: 'text' | 'voice' | 'announcement' | 'forum';
  parentId: string | null;
  topic: string | null;
  tempVoiceRole?: PlannedTempVoiceRole | null;
  overwrites: PlannedPermissionOverwrite[];
  syncCategory?: boolean;
  reasoning: string;
}

export interface StructurePlanner {
  planRoles(prompt: string, context: GuildStructureContext): Promise<PlannedRole[]>;
  planCategories(prompt: string, context: GuildStructureContext): Promise<PlannedCategory[]>;
  planChannels(prompt: string, context: GuildStructureContext): Promise<PlannedChannel[]>;
  pickChannelEmoji?(
    name: string,
    kind: 'text' | 'voice' | 'announcement' | 'forum' | 'role',
  ): Promise<string | null>;
}
