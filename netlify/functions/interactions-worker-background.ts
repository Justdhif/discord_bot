import {
  type APIInteraction,
  REST,
} from 'discord.js';
import type { Pool } from 'pg';
import { ConfigureGuildUseCase } from '../../src/application/use-cases/configure-guild.use-case.js';
import { HandleMemberEventsUseCase } from '../../src/application/use-cases/handle-member-events.use-case.js';
import { LevelMemberUseCase } from '../../src/application/use-cases/level-member.use-case.js';
import { ManageBotProfileUseCase } from '../../src/application/use-cases/manage-bot-profile.use-case.js';
import { ManageChannelsUseCase } from '../../src/application/use-cases/manage-channels.use-case.js';
import { ManageDailyGreetingsUseCase } from '../../src/application/use-cases/manage-daily-greetings.use-case.js';
import { ManageDownloaderUseCase } from '../../src/application/use-cases/manage-downloader.use-case.js';
import { ManageAmPremiumUseCase } from '../../src/application/use-cases/manage-am-premium.use-case.js';
import { ManageRoleNicknamesUseCase } from '../../src/application/use-cases/manage-role-nicknames.use-case.js';
import { ManageSocialNotifierUseCase } from '../../src/application/use-cases/manage-social-notifier.use-case.js';
import { SendMessageUseCase } from '../../src/application/use-cases/send-message.use-case.js';
import { ManageInvitesUseCase } from '../../src/application/use-cases/manage-invites.use-case.js';
import { ManageRolesUseCase } from '../../src/application/use-cases/manage-roles.use-case.js';
import { ManageTempVoiceUseCase } from '../../src/application/use-cases/manage-temp-voice.use-case.js';
import { ModerateMemberUseCase } from '../../src/application/use-cases/moderate-member.use-case.js';
import { VerifyMemberUseCase } from '../../src/application/use-cases/verify-member.use-case.js';
import type { BannerRenderer } from '../../src/domain/services/banner-renderer.js';
import { FallbackStructurePlanner } from '../../src/infrastructure/ai/fallback-structure-planner.js';
import { GeminiStructurePlanner } from '../../src/infrastructure/ai/gemini-structure-planner.js';
import { GroqStructurePlanner } from '../../src/infrastructure/ai/groq-structure-planner.js';
import { loadEnvConfig } from '../../src/infrastructure/config/env.js';
import { DiscordRestGateway } from '../../src/infrastructure/discord/discord-rest-gateway.js';
import { ApiDownloaderClient } from '../../src/infrastructure/downloader/api-downloader.client.js';
import { HttpAmPremiumClient } from '../../src/infrastructure/am-premium/http-am-premium.client.js';
import { PgBotPresenceRepository } from '../../src/infrastructure/persistence/pg-bot-presence.repository.js';
import { PgDailyGreetingRepository } from '../../src/infrastructure/persistence/pg-daily-greeting.repository.js';
import {
  createPgPool,
  ensurePgSchema,
} from '../../src/infrastructure/persistence/pg-database.js';
import { PgDownloaderRepository } from '../../src/infrastructure/persistence/pg-downloader.repository.js';
import { PgGuildConfigRepository } from '../../src/infrastructure/persistence/pg-guild-config.repository.js';
import { PgInviteRepository } from '../../src/infrastructure/persistence/pg-invite.repository.js';
import { PgLevelingRepository } from '../../src/infrastructure/persistence/pg-leveling.repository.js';
import { PgSelfRoleRepository } from '../../src/infrastructure/persistence/pg-self-role.repository.js';
import { PgRoleNicknameRepository } from '../../src/infrastructure/persistence/pg-role-nickname.repository.js';
import { PgSocialNotifierRepository } from '../../src/infrastructure/persistence/pg-social-notifier.repository.js';
import { PgTempVoiceRepository } from '../../src/infrastructure/persistence/pg-temp-voice.repository.js';
import type { AppUseCases } from '../../src/presentation/commands/command-types.js';
import { formatErrorEmbed } from '../../src/presentation/formatters/common.formatter.js';
import {
  executeHttpInteraction,
  patchInteractionOriginalMessage,
} from '../../src/presentation/http/discord-http-interactions.js';
import { verifyInternalPayload } from '../../src/presentation/http/discord-signature.js';

let cachedPool: Pool | null = null;
let cachedSchemaPromise: Promise<void> | null = null;
const syncedBotRoleGuilds = new Set<string>();

// Serverless HTTP mode does not listen to Gateway join/leave events, so omit native canvas dependency from bundle.
const unusedBannerRenderer: BannerRenderer = {
  async renderMemberBanner() {
    throw new Error('Banner rendering is only available in Gateway worker runtime.');
  },
};

function getWarmPool(databaseUrl: string): Promise<Pool> {
  if (!cachedPool) {
    cachedPool = createPgPool(databaseUrl, 3);
  }
  if (!cachedSchemaPromise) {
    cachedSchemaPromise = ensurePgSchema(cachedPool).catch((error) => {
      cachedSchemaPromise = null;
      throw error;
    });
  }
  return cachedSchemaPromise.then(() => cachedPool as Pool);
}

function createLazyPool(databaseUrl: string): Pool {
  // Defer Neon connection and DDL setup until a handler actually runs a database query.
  return {
    query: (...args: unknown[]) =>
      getWarmPool(databaseUrl).then((pool) =>
        (pool.query as (...qArgs: unknown[]) => Promise<unknown>)(...args),
      ),
  } as unknown as Pool;
}

export default async function handler(req: Request): Promise<Response> {
  if (req.method !== 'POST') {
    return Response.json({ error: 'Method Not Allowed' }, { status: 405 });
  }

  const env = loadEnvConfig();
  const rawBody = await req.text();
  const internalTimestamp = req.headers.get('x-internal-timestamp');
  const internalSignature = req.headers.get('x-internal-signature');

  if (!verifyInternalPayload(internalTimestamp, internalSignature, rawBody, env.discordToken)) {
    return Response.json({ error: 'Unauthorized worker trigger' }, { status: 401 });
  }

  const interaction = JSON.parse(rawBody) as APIInteraction;
  const pool = createLazyPool(env.databaseUrl);
  const rest = new REST({ version: '10' }).setToken(env.discordToken);
  const gateway = new DiscordRestGateway(rest, env.discordClientId);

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
  const downloaderClient = new ApiDownloaderClient({
    baseUrl: env.downloaderApiUrl,
    apiKey: env.downloaderApiKey,
  });

  const structurePlanner = new FallbackStructurePlanner([
    new GroqStructurePlanner(env.groqApiKey, env.groqModel),
    new GeminiStructurePlanner(env.geminiApiKey, env.geminiModel),
  ]);

  const useCases: AppUseCases = {
    configureGuild: new ConfigureGuildUseCase(configRepo, gateway),
    handleMemberEvents: new HandleMemberEventsUseCase(
      configRepo,
      inviteRepo,
      gateway,
      unusedBannerRenderer,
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

  try {
    const payload = await executeHttpInteraction(interaction, { rest, useCases });
    const guildId = interaction.guild_id;
    const ensureRoleTask =
      guildId && !syncedBotRoleGuilds.has(guildId)
        ? useCases.manageRoles
            .ensureBotControlRole(guildId)
            .then(() => {
              syncedBotRoleGuilds.add(guildId);
            })
            .catch(() => undefined)
        : Promise.resolve();

    await Promise.all([
      patchInteractionOriginalMessage(
        rest,
        interaction.application_id,
        interaction.token,
        payload,
      ),
      ensureRoleTask,
    ]);
  } catch (error) {
    console.error('Background worker unhandled failure:', error);
    await patchInteractionOriginalMessage(rest, interaction.application_id, interaction.token, {
      embeds: [
        formatErrorEmbed(
          'Terjadi kendala saat memproses permintaan atau mengunduh media. Silakan coba lagi sebentar.',
        ).toJSON(),
      ],
    }).catch(() => undefined);
  }

  return Response.json({ ok: true });
}
