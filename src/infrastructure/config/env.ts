import { parseAllowedUserIds } from '../../application/validation/command-access.js';
import { validateOptionalBannerUrl } from '../../application/validation/input-guards.js';

export interface EnvConfig {
  discordToken: string;
  discordClientId: string;
  discordPublicKey: string | null;
  discordGuildId: string | null;
  allowedUserIds: string[];
  embedGifUrl: string | null;
  databaseUrl: string;
  groqApiKey: string | null;
  groqModel: string;
  geminiApiKey: string | null;
  geminiModel: string;
  downloaderApiUrl: string;
  downloaderApiKey: string | null;
}

const DEFAULT_REPO_EMBED_GIF_URL =
  'https://raw.githubusercontent.com/Justdhif/discord_bot/main/public/banners/embed-banner.gif';

function resolveDefaultEmbedGifUrl(env: NodeJS.ProcessEnv): string | null {
  const configured = env.BOT_EMBED_GIF_URL?.trim();
  if (configured && /^(off|none|false)$/i.test(configured)) {
    return null;
  }
  const siteUrl = env.URL?.trim();
  if (siteUrl && /^https:\/\//i.test(siteUrl)) {
    return `${siteUrl.replace(/\/$/, '')}/banners/embed-banner.gif`;
  }
  return validateOptionalBannerUrl(DEFAULT_REPO_EMBED_GIF_URL, 'GIF embed');
}

export function loadEnvConfig(env: NodeJS.ProcessEnv = process.env): EnvConfig {
  const discordToken = env.DISCORD_TOKEN?.trim() ?? '';
  const discordClientId = env.DISCORD_CLIENT_ID?.trim() ?? '';
  const discordPublicKey = env.DISCORD_PUBLIC_KEY?.trim() || null;
  const discordGuildId = env.DISCORD_GUILD_ID?.trim() || null;
  const allowedUserIds = parseAllowedUserIds(env.BOT_ALLOWED_USER_IDS);
  const embedGifUrl = resolveDefaultEmbedGifUrl(env);
  const databaseUrl = env.DATABASE_URL?.trim() ?? '';
  const groqApiKey = env.GROQ_API_KEY?.trim() || null;
  const groqModel = env.GROQ_MODEL?.trim() || 'openai/gpt-oss-120b';
  const geminiApiKey = env.GEMINI_API_KEY?.trim() || null;
  const geminiModel = env.GEMINI_MODEL?.trim() || 'gemini-flash-lite-latest';
  const downloaderApiUrl =
    validateOptionalBannerUrl(env.DOWNLOADER_API_URL, 'Downloader API') ??
    validateOptionalBannerUrl(env.URL, 'Site URL') ??
    'https://api-downloader.netlify.app';
  const downloaderApiKey = env.DOWNLOADER_API_KEY?.trim() || null;

  if (!discordToken) {
    throw new Error('Missing required environment variable: DISCORD_TOKEN');
  }
  if (!discordClientId) {
    throw new Error('Missing required environment variable: DISCORD_CLIENT_ID');
  }
  if (!databaseUrl) {
    throw new Error('Missing required environment variable: DATABASE_URL');
  }

  return {
    discordToken,
    discordClientId,
    discordPublicKey,
    discordGuildId,
    allowedUserIds,
    embedGifUrl,
    databaseUrl,
    groqApiKey,
    groqModel,
    geminiApiKey,
    geminiModel,
    downloaderApiUrl,
    downloaderApiKey,
  };
}
