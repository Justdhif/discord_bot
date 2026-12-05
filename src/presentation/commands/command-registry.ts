import { REST, Routes } from 'discord.js';
import {
  categoryCommand,
  channelCommand,
  cleanupServerCommand,
} from './channel.command.js';
import type { BotCommand } from './command-types.js';
import { notifierCommand } from './notifier.command.js';
import { sendMessageCommand } from './send-message.command.js';
import {
  downloadCommand,
  instagramCommand,
  playCommand,
  serverStatsCommand,
  tiktokCommand,
} from './community.command.js';
import { kickCommand, verifyCommand, verifyMessageContextBuilder } from './moderation.command.js';
import {
  giveRoleCommand,
  roleCommand,
  rolePanelCommand,
  takeRoleCommand,
} from './role.command.js';
import {
  setupAmPremiumCommand,
  setupNicknameCommand,
  setupBannerCommand,
  setupDownloaderCommand,
  setupGreetingCommand,
  setupStatsCommand,
  setupStatusCommand,
  updateStatsCommand,
  setupVerifyCommand,
  setupVoiceCommand,
} from './setup.command.js';

export const BOT_COMMANDS: BotCommand[] = [
  setupVerifyCommand,
  setupStatsCommand,
  updateStatsCommand,
  setupStatusCommand,
  setupVoiceCommand,
  setupGreetingCommand,
  setupDownloaderCommand,
  setupAmPremiumCommand,
  setupNicknameCommand,
  setupBannerCommand,
  categoryCommand,
  channelCommand,
  cleanupServerCommand,
  notifierCommand,
  sendMessageCommand,
  roleCommand,
  giveRoleCommand,
  takeRoleCommand,
  rolePanelCommand,
  serverStatsCommand,
  downloadCommand,
  playCommand,
  tiktokCommand,
  instagramCommand,
  kickCommand,
  verifyCommand,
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
  const body = [...BOT_COMMANDS.map((cmd) => cmd.toJSON()), verifyMessageContextBuilder.toJSON()];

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
