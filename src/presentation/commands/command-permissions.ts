import { PermissionFlagsBits } from 'discord.js';

export const PUBLIC_SLASH_COMMANDS = new Set([
  'server-stats',
  'kick',
  'download',
  'play',
  'tiktok',
  'instagram',
]);

export const COMMAND_REQUIRED_PERMISSIONS: Record<string, bigint> = {
  'setup-verify': PermissionFlagsBits.ManageGuild,
  'setup-stats': PermissionFlagsBits.ManageGuild,
  'update-stats': PermissionFlagsBits.ManageGuild,
  'setup-status': PermissionFlagsBits.ManageGuild,
  'setup-voice': PermissionFlagsBits.ManageChannels,
  'setup-greeting': PermissionFlagsBits.ManageGuild,
  'setup-downloader': PermissionFlagsBits.ManageChannels,
  'setup-ampremium': PermissionFlagsBits.ManageChannels,
  'setup-nickname': PermissionFlagsBits.ManageNicknames,
  'setup-banner': PermissionFlagsBits.ManageGuild,
  'server-stats': PermissionFlagsBits.ManageGuild,
  category: PermissionFlagsBits.ManageChannels,
  channel: PermissionFlagsBits.ManageChannels,
  'cleanup-server': PermissionFlagsBits.Administrator,
  notifier: PermissionFlagsBits.ManageGuild,
  'send-message': PermissionFlagsBits.ManageGuild,
  verify: PermissionFlagsBits.ManageRoles,
  Verify: PermissionFlagsBits.ManageRoles,
  role: PermissionFlagsBits.ManageRoles,
  'give-role': PermissionFlagsBits.ManageRoles,
  'take-role': PermissionFlagsBits.ManageRoles,
  'role-panel': PermissionFlagsBits.ManageRoles,
  kick: PermissionFlagsBits.KickMembers,
};
