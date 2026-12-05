import {
  Client,
  GatewayIntentBits,
  Partials,
  REST,
} from 'discord.js';
import { ConfigureGuildUseCase } from './application/use-cases/configure-guild.use-case.js';
import { HandleMemberEventsUseCase } from './application/use-cases/handle-member-events.use-case.js';
import { LevelMemberUseCase } from './application/use-cases/level-member.use-case.js';
import { ManageBotProfileUseCase } from './application/use-cases/manage-bot-profile.use-case.js';
import { ManageChannelsUseCase } from './application/use-cases/manage-channels.use-case.js';
import { ManageDailyGreetingsUseCase } from './application/use-cases/manage-daily-greetings.use-case.js';
import { ManageDownloaderUseCase } from './application/use-cases/manage-downloader.use-case.js';
import { ManageAmPremiumUseCase } from './application/use-cases/manage-am-premium.use-case.js';
import { ManageRoleNicknamesUseCase } from './application/use-cases/manage-role-nicknames.use-case.js';
import { ManageSocialNotifierUseCase } from './application/use-cases/manage-social-notifier.use-case.js';
import { SendMessageUseCase } from './application/use-cases/send-message.use-case.js';
import { ManageInvitesUseCase } from './application/use-cases/manage-invites.use-case.js';
import { ManageRolesUseCase } from './application/use-cases/manage-roles.use-case.js';
import { ManageTempVoiceUseCase } from './application/use-cases/manage-temp-voice.use-case.js';
import { ModerateMemberUseCase } from './application/use-cases/moderate-member.use-case.js';
import { VerifyMemberUseCase } from './application/use-cases/verify-member.use-case.js';
import { FallbackStructurePlanner } from './infrastructure/ai/fallback-structure-planner.js';
import { GeminiStructurePlanner } from './infrastructure/ai/gemini-structure-planner.js';
import { GroqStructurePlanner } from './infrastructure/ai/groq-structure-planner.js';
import { loadEnvConfig } from './infrastructure/config/env.js';
import { DiscordGuildGateway } from './infrastructure/discord/discord-guild-gateway.js';
import { ApiDownloaderClient } from './infrastructure/downloader/api-downloader.client.js';
import { HttpAmPremiumClient } from './infrastructure/am-premium/http-am-premium.client.js';
import { InviteCache } from './infrastructure/discord/invite-cache.js';
import { CanvasBannerRenderer } from './infrastructure/media/canvas-banner-renderer.js';
import { PgBotPresenceRepository } from './infrastructure/persistence/pg-bot-presence.repository.js';
import { PgDailyGreetingRepository } from './infrastructure/persistence/pg-daily-greeting.repository.js';
import {
  createPgPool,
  ensurePgSchema,
} from './infrastructure/persistence/pg-database.js';
import { PgDownloaderRepository } from './infrastructure/persistence/pg-downloader.repository.js';
import { PgGuildConfigRepository } from './infrastructure/persistence/pg-guild-config.repository.js';
import { PgInviteRepository } from './infrastructure/persistence/pg-invite.repository.js';
import { PgLevelingRepository } from './infrastructure/persistence/pg-leveling.repository.js';
import { PgSelfRoleRepository } from './infrastructure/persistence/pg-self-role.repository.js';
import { PgRoleNicknameRepository } from './infrastructure/persistence/pg-role-nickname.repository.js';
import { PgSocialNotifierRepository } from './infrastructure/persistence/pg-social-notifier.repository.js';
import { PgTempVoiceRepository } from './infrastructure/persistence/pg-temp-voice.repository.js';
import { registerSlashCommands } from './presentation/commands/command-registry.js';
import type { AppUseCases } from './presentation/commands/command-types.js';
import { registerEvents } from './presentation/events/register-events.js';
import { dispatchDueDailyGreetings } from './presentation/helpers/daily-greeting-dispatcher.js';

async function bootstrap(): Promise<void> {
  const env = loadEnvConfig();
  const pool = createPgPool(env.databaseUrl);
  await ensurePgSchema(pool);

  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMembers,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.GuildMessageReactions,
      GatewayIntentBits.GuildInvites,
      GatewayIntentBits.GuildVoiceStates,
    ],
    partials: [Partials.Channel, Partials.Message, Partials.Reaction, Partials.User],
  });

  const configRepo = new PgGuildConfigRepository(pool);
  const levelingRepo = new PgLevelingRepository(pool);
  const inviteRepo = new PgInviteRepository(pool);
  const selfRoleRepo = new PgSelfRoleRepository(pool);
  const botPresenceRepo = new PgBotPresenceRepository(pool);
  const tempVoiceRepo = new PgTempVoiceRepository(pool);
  const dailyGreetingRepo = new PgDailyGreetingRepository(pool);
  const downloaderRepo = new PgDownloaderRepository(pool);
  const roleNicknameRepo = new PgRoleNicknameRepository(pool);
  const socialNotifierRepo = new PgSocialNotifierRepository(pool);

  const gateway = new DiscordGuildGateway(client);
  const downloaderClient = new ApiDownloaderClient({
    baseUrl: env.downloaderApiUrl,
    apiKey: env.downloaderApiKey,
  });
  const inviteCache = new InviteCache();
  const structurePlanner = new FallbackStructurePlanner([
    new GroqStructurePlanner(env.groqApiKey, env.groqModel),
    new GeminiStructurePlanner(env.geminiApiKey, env.geminiModel),
  ]);
  const bannerRenderer = new CanvasBannerRenderer();

  const useCases: AppUseCases = {
    configureGuild: new ConfigureGuildUseCase(configRepo, gateway),
    handleMemberEvents: new HandleMemberEventsUseCase(
      configRepo,
      inviteRepo,
      gateway,
      bannerRenderer,
    ),
    levelMember: new LevelMemberUseCase(levelingRepo, configRepo),
    manageInvites: new ManageInvitesUseCase(inviteRepo),
    verifyMember: new VerifyMemberUseCase(configRepo, gateway),
    manageRoles: new ManageRolesUseCase(gateway, selfRoleRepo, structurePlanner),
    manageChannels: new ManageChannelsUseCase(gateway, structurePlanner),
    moderateMember: new ModerateMemberUseCase(gateway),
    manageBotProfile: new ManageBotProfileUseCase(gateway, botPresenceRepo),
    manageTempVoice: new ManageTempVoiceUseCase(tempVoiceRepo, gateway),
    manageDailyGreetings: new ManageDailyGreetingsUseCase(dailyGreetingRepo),
    manageDownloader: new ManageDownloaderUseCase(downloaderRepo, gateway, downloaderClient),
    manageAmPremium: new ManageAmPremiumUseCase(gateway, new HttpAmPremiumClient()),
    manageRoleNicknames: new ManageRoleNicknamesUseCase(roleNicknameRepo, gateway),
    manageSocialNotifier: new ManageSocialNotifierUseCase(socialNotifierRepo, gateway),
    sendMessage: new SendMessageUseCase(gateway),
    accessPolicy: { allowedUserIds: new Set(env.allowedUserIds) },
  };

  registerEvents(client, useCases, inviteCache);
  await registerSlashCommands(env.discordToken, env.discordClientId, env.discordGuildId);
  await client.login(env.discordToken);

  const greetingRest = new REST().setToken(env.discordToken);
  const runGreetingTick = () =>
    dispatchDueDailyGreetings({
      rest: greetingRest,
      manageDailyGreetings: useCases.manageDailyGreetings,
      resolveGuildName: (guildId) => client.guilds.cache.get(guildId)?.name ?? 'Server',
      windowMinutes: 15,
    }).catch((error) => {
      console.error('Greeting scheduler error:', error);
    });

  void runGreetingTick();
  const greetingTimer = setInterval(() => {
    void runGreetingTick();
  }, 60_000);

  const shutdown = async () => {
    clearInterval(greetingTimer);
    client.destroy();
    await pool.end();
    process.exit(0);
  };

  process.once('SIGINT', () => void shutdown());
  process.once('SIGTERM', () => void shutdown());
}

bootstrap().catch((error) => {
  console.error('Fatal startup error:', error);
  process.exit(1);
});
