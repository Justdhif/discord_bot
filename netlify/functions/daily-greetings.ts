import { REST } from 'discord.js';
import type { Pool } from 'pg';
import { ManageDailyGreetingsUseCase } from '../../src/application/use-cases/manage-daily-greetings.use-case.js';
import { PgDailyGreetingRepository } from '../../src/infrastructure/persistence/pg-daily-greeting.repository.js';
import {
  createPgPool,
  ensurePgSchema,
} from '../../src/infrastructure/persistence/pg-database.js';
import { dispatchDueDailyGreetings } from '../../src/presentation/helpers/daily-greeting-dispatcher.js';

let cachedPool: Pool | null = null;
let schemaReady = false;

async function getPool(): Promise<Pool> {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    throw new Error('DATABASE_URL is required for scheduled greetings.');
  }
  if (!cachedPool) {
    cachedPool = createPgPool(databaseUrl, 2);
  }
  if (!schemaReady) {
    await ensurePgSchema(cachedPool);
    schemaReady = true;
  }
  return cachedPool;
}

export default async function handler(): Promise<Response> {
  const discordToken = process.env.DISCORD_TOKEN?.trim();
  if (!discordToken) {
    return Response.json({ error: 'Missing DISCORD_TOKEN' }, { status: 500 });
  }

  const pool = await getPool();
  const repo = new PgDailyGreetingRepository(pool);
  const manageDailyGreetings = new ManageDailyGreetingsUseCase(repo);
  const rest = new REST().setToken(discordToken);

  const sentCount = await dispatchDueDailyGreetings({
    rest,
    manageDailyGreetings,
    windowMinutes: 15,
  });

  return Response.json({ ok: true, sentCount });
}
