import { Pool } from 'pg';

export function createPgPool(databaseUrl: string, maxConnections = 10): Pool {
  return new Pool({
    connectionString: databaseUrl,
    max: maxConnections,
  });
}

export async function ensurePgSchema(pool: Pool): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS guild_configs (
      guild_id TEXT PRIMARY KEY,
      welcome_channel_id TEXT,
      welcome_banner_url TEXT,
      welcome_banner_data BYTEA,
      left_channel_id TEXT,
      left_banner_url TEXT,
      left_banner_data BYTEA,
      verify_channel_id TEXT,
      verify_role_id TEXT,
      level_up_channel_id TEXT,
      stats_category_id TEXT,
      stats_total_channel_id TEXT,
      stats_humans_channel_id TEXT,
      stats_bots_channel_id TEXT
    );

    CREATE TABLE IF NOT EXISTS member_levels (
      guild_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      xp INTEGER NOT NULL DEFAULT 0,
      level INTEGER NOT NULL DEFAULT 0,
      last_message_at BIGINT NOT NULL DEFAULT 0,
      PRIMARY KEY (guild_id, user_id)
    );

    CREATE INDEX IF NOT EXISTS idx_member_levels_rank
      ON member_levels (guild_id, xp DESC, user_id ASC);

    CREATE TABLE IF NOT EXISTS inviter_stats (
      guild_id TEXT NOT NULL,
      inviter_id TEXT NOT NULL,
      regular INTEGER NOT NULL DEFAULT 0,
      left_count INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (guild_id, inviter_id)
    );

    CREATE TABLE IF NOT EXISTS member_invites (
      guild_id TEXT NOT NULL,
      member_id TEXT NOT NULL,
      inviter_id TEXT NOT NULL,
      invite_code TEXT,
      joined_at BIGINT NOT NULL,
      PRIMARY KEY (guild_id, member_id)
    );

    CREATE TABLE IF NOT EXISTS self_role_panels (
      message_id TEXT PRIMARY KEY,
      guild_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT,
      mode TEXT NOT NULL,
      roles_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS bot_settings (
      id TEXT PRIMARY KEY,
      presence_status TEXT NOT NULL DEFAULT 'online',
      activity_type TEXT,
      activity_text TEXT
    );

    CREATE TABLE IF NOT EXISTS temp_voice_configs (
      guild_id TEXT PRIMARY KEY,
      hub_channel_id TEXT NOT NULL,
      category_id TEXT,
      interface_channel_id TEXT NOT NULL,
      interface_message_id TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS temp_voice_rooms (
      channel_id TEXT PRIMARY KEY,
      guild_id TEXT NOT NULL,
      owner_id TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS daily_greeting_configs (
      guild_id TEXT PRIMARY KEY,
      enabled BOOLEAN NOT NULL DEFAULT true,
      channel_id TEXT,
      morning_time TEXT NOT NULL DEFAULT '06:00',
      night_time TEXT NOT NULL DEFAULT '21:00',
      timezone TEXT NOT NULL DEFAULT 'Asia/Jakarta',
      last_morning_date TEXT,
      last_night_date TEXT
    );

    CREATE TABLE IF NOT EXISTS downloader_configs (
      guild_id TEXT PRIMARY KEY,
      category_id TEXT,
      channel_id TEXT NOT NULL,
      panel_message_id TEXT NOT NULL,
      spotify_channel_id TEXT,
      tiktok_channel_id TEXT,
      instagram_channel_id TEXT
    );

    CREATE TABLE IF NOT EXISTS downloader_message_snapshots (
      message_id TEXT PRIMARY KEY,
      snapshot_json JSONB NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL
    );

    ALTER TABLE downloader_configs ADD COLUMN IF NOT EXISTS spotify_channel_id TEXT;
    ALTER TABLE downloader_configs ADD COLUMN IF NOT EXISTS tiktok_channel_id TEXT;
    ALTER TABLE downloader_configs ADD COLUMN IF NOT EXISTS instagram_channel_id TEXT;
    ALTER TABLE guild_configs ADD COLUMN IF NOT EXISTS embed_banner_url TEXT;

    CREATE TABLE IF NOT EXISTS role_nickname_rules (
      guild_id TEXT NOT NULL,
      role_id TEXT NOT NULL,
      tag TEXT NOT NULL,
      position TEXT NOT NULL DEFAULT 'prefix',
      PRIMARY KEY (guild_id, role_id)
    );

    CREATE TABLE IF NOT EXISTS social_notifier_configs (
      guild_id TEXT PRIMARY KEY,
      channel_id TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS social_notifier_profiles (
      guild_id TEXT NOT NULL,
      platform TEXT NOT NULL,
      profile_url TEXT NOT NULL,
      PRIMARY KEY (guild_id, platform)
    );
  `);
}
