import { loadEnvConfig } from '../../infrastructure/config/env.js';
import { registerSlashCommands } from './command-registry.js';

async function main(): Promise<void> {
  const env = loadEnvConfig();
  await registerSlashCommands(env.discordToken, env.discordClientId, env.discordGuildId);
}

main().catch((error) => {
  console.error('Slash command sync failed:', error);
  process.exit(1);
});
