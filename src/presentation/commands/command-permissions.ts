import { PermissionFlagsBits } from 'discord.js';

export const PUBLIC_SLASH_COMMANDS = new Set(['server-stats', 'kick']);

export const COMMAND_REQUIRED_PERMISSIONS: Record<string, bigint> = {
  'setup-verify': PermissionFlagsBits.ManageGuild,
  'setup-stats': PermissionFlagsBits.ManageGuild,
  'setup-status': PermissionFlagsBits.ManageGuild,
  'server-stats': PermissionFlagsBits.ManageGuild,
  'create-category': PermissionFlagsBits.ManageChannels,
  'create-channel': PermissionFlagsBits.ManageChannels,
  'edit-category': PermissionFlagsBits.ManageChannels,
  'edit-channel': PermissionFlagsBits.ManageChannels,
  'delete-category': PermissionFlagsBits.ManageChannels,
  'delete-channel': PermissionFlagsBits.ManageChannels,
  'cleanup-server': PermissionFlagsBits.Administrator,
  'create-role': PermissionFlagsBits.ManageRoles,
  'edit-role': PermissionFlagsBits.ManageRoles,
  'delete-role': PermissionFlagsBits.ManageRoles,
  'give-role': PermissionFlagsBits.ManageRoles,
  'take-role': PermissionFlagsBits.ManageRoles,
  'role-panel': PermissionFlagsBits.ManageRoles,
  kick: PermissionFlagsBits.KickMembers,
};
