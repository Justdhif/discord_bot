import { REST, Routes } from 'discord.js';
import { editBotCommand } from './bot-profile.command.js';
import {
  createCategoryCommand,
  createChannelCommand,
} from './channel.command.js';
import type { BotCommand } from './command-types.js';
import {
  invitesCommand,
  leaderboardCommand,
  levelCommand,
  serverStatsCommand,
} from './community.command.js';
import { kickCommand } from './moderation.command.js';
import {
  createRoleCommand,
  giveRoleCommand,
  rolePanelCommand,
  takeRoleCommand,
} from './role.command.js';
import { setupCommand } from './setup.command.js';

export const BOT_COMMANDS: BotCommand[] = [
  setupCommand,
  editBotCommand,
  createCategoryCommand,
  createChannelCommand,
  createRoleCommand,
  giveRoleCommand,
  takeRoleCommand,
  rolePanelCommand,
  levelCommand,
  leaderboardCommand,
  invitesCommand,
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
