import { REST, Routes } from 'discord.js';
import {
  cleanupServerCommand,
  createCategoryCommand,
  createChannelCommand,
  deleteCategoryCommand,
  deleteChannelCommand,
  editCategoryCommand,
  editChannelCommand,
} from './channel.command.js';
import type { BotCommand } from './command-types.js';
import { serverStatsCommand } from './community.command.js';
import { kickCommand } from './moderation.command.js';
import {
  createRoleCommand,
  deleteRoleCommand,
  editRoleCommand,
  giveRoleCommand,
  rolePanelCommand,
  takeRoleCommand,
} from './role.command.js';
import {
  setupStatsCommand,
  setupStatusCommand,
  setupVerifyCommand,
} from './setup.command.js';

export const BOT_COMMANDS: BotCommand[] = [
  setupVerifyCommand,
  setupStatsCommand,
  setupStatusCommand,
  createCategoryCommand,
  createChannelCommand,
  editCategoryCommand,
  editChannelCommand,
  deleteCategoryCommand,
  deleteChannelCommand,
  cleanupServerCommand,
  createRoleCommand,
  editRoleCommand,
  deleteRoleCommand,
  giveRoleCommand,
  takeRoleCommand,
  rolePanelCommand,
  serverStatsCommand,
  kickCommand,
];

export const COMMAND_MAP = new Map<string, BotCommand>(
  BOT_COMMANDS.map((cmd) => [cmd.name, cmd]),
);

export async function registerSlashCommands(
  token: string,
  clientId: string,
  guildId: string | null,
): Promise<void> {
  const rest = new REST().setToken(token);
  const body = BOT_COMMANDS.map((cmd) => cmd.toJSON());

  if (guildId) {
    await rest.put(Routes.applicationGuildCommands(clientId, guildId), { body });
    // Clear global commands when scoped to a guild to prevent duplicate entries in Discord.
    await rest.put(Routes.applicationCommands(clientId), { body: [] });
    console.log(`Synced ${body.length} guild slash command(s) to ${guildId} (global cleared).`);
    return;
  }

  await rest.put(Routes.applicationCommands(clientId), { body });
  console.log(`Synced ${body.length} global slash command(s).`);
}
