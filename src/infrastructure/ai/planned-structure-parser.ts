import { sanitizeSingleEmoji } from '../../application/validation/channel-naming.js';
import { ValidationError } from '../../domain/errors/domain-error.js';
import type {
  PlannedCategory,
  PlannedChannel,
  PlannedPermissionOverwrite,
  PlannedRole,
  PlannedTempVoiceRole,
} from '../../domain/services/structure-planner.js';

const MAX_PLANNED_ITEMS = 10;

export const ROLE_SCHEMA_HINT = `Return a JSON object with exact schema:
{
  "items": [
    {
      "name": string (plain clean lowercase role name WITHOUT emoji/brackets/symbols, e.g. "owner" or "vip member"),
      "emoji": string (1 matching Unicode emoji for this role, e.g. "👑" or "💎" or "🛡️"),
      "permissions": string[] (exact Discord permission flags; use ["Administrator"] for full unrestricted owner/co-owner/admin access),
      "colorHex": string | null (6-digit hex like "#F59E0B"),
      "hoist": boolean (true for key hierarchy roles; false for cosmetic color catalog roles),
      "mentionable": boolean,
      "positionPlacement": "top" | "bottom" | null ("top" to place above other roles e.g. color catalog, "bottom" for lowest, or null),
      "reasoning": string (1 concise Indonesian sentence explaining the role design)
    }
  ]
}`;

export const CATEGORY_SCHEMA_HINT = `Return a JSON object with exact schema:
{
  "items": [
    {
      "name": string (plain clean category title WITHOUT brackets/symbols, e.g. "Information"),
      "overwrites": Array<{ "roleId": string, "allow": string[], "deny": string[] }>,
      "channels": Array<{
        "name": string (plain clean channel name WITHOUT brackets/emoji/symbols, e.g. "welcome" or "Event Stage"),
        "emoji": string (1 matching Unicode emoji for this channel, e.g. "👋" or "📰" or "🔊"),
        "kind": "text" | "voice" | "announcement" | "forum",
        "topic": string | null,
        "tempVoiceRole": "hub" | "control" | null (optional: "hub" for Join-to-Create voice channel, "control" for Voice Control text channel, otherwise null),
        "overwrites": Array<{ "roleId": string, "allow": string[], "deny": string[] }> (leave [] to inherit & sync category overwrites unless per-channel rules differ)
      }> (ONLY populate when user explicitly asks to create channels inside the category; otherwise []),
      "reasoning": string (1 concise Indonesian sentence explaining category, channels & access rules)
    }
  ]
}`;

export const CHANNEL_SCHEMA_HINT = `Return a JSON object with exact schema:
{
  "items": [
    {
      "name": string (plain clean channel name WITHOUT brackets/emoji/symbols, e.g. "announcements" or "Event Stage"),
      "emoji": string (1 matching Unicode emoji for this channel, e.g. "📢" or "👋" or "🔊"),
      "kind": "text" | "voice" | "announcement" | "forum",
      "parentId": string | null (ONLY set to a matching id from context.categories if the user explicitly asks to place/move the channel in a category; otherwise MUST be null),
      "topic": string | null (short Indonesian channel description/topic for text/announcement, or null),
      "tempVoiceRole": "hub" | "control" | null (optional: "hub" for Join-to-Create voice trigger channel, "control" for Voice Control text channel, otherwise null),
      "syncCategory": boolean (optional, true ONLY when editing/moving a channel and permissions must match its category),
      "overwrites": Array<{ "roleId": string, "allow": string[], "deny": string[] }>,
      "reasoning": string (1 concise Indonesian sentence explaining emoji choice, channel type, category & permissions)
    }
  ]
}`;

export const EMOJI_SCHEMA_HINT = `Return a JSON object with exact schema:
{
  "emoji": string (1 standard Unicode emoji that best represents the channel name & type)
}`;

function extractObjectItems(raw: unknown): Array<Record<string, unknown>> {
  let list: unknown[] | null = null;

  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === 'object' && raw !== null) {
    const obj = raw as Record<string, unknown>;
    for (const key of ['items', 'roles', 'channels', 'categories', 'data']) {
      if (Array.isArray(obj[key])) {
        list = obj[key] as unknown[];
        break;
      }
    }
    if (!list && typeof obj.name === 'string') {
      list = [obj];
    }
  }

  const objects = (list ?? []).filter(
    (item): item is Record<string, unknown> => typeof item === 'object' && item !== null,
  );

  if (objects.length === 0) {
    throw new ValidationError('AI tidak mengembalikan struktur item yang valid. Coba ulangi deskripsi Anda.');
  }

  return objects.slice(0, MAX_PLANNED_ITEMS);
}

function normalizeTempVoiceRole(value: unknown): PlannedTempVoiceRole | null {
  return value === 'hub' || value === 'control' ? value : null;
}

function normalizeOverwrites(input: unknown): PlannedPermissionOverwrite[] {
  if (!Array.isArray(input)) return [];
  return input
    .filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null)
    .map((item) => ({
      roleId: typeof item.roleId === 'string' ? item.roleId : '',
      allow: Array.isArray(item.allow) ? item.allow.map(String) : [],
      deny: Array.isArray(item.deny) ? item.deny.map(String) : [],
    }))
    .filter((item) => item.roleId.length > 0);
}

export function parsePlannedRoles(raw: unknown): PlannedRole[] {
  return extractObjectItems(raw).map((item) => {
    const name = typeof item.name === 'string' ? item.name.trim() : '';
    if (!name) {
      throw new ValidationError('AI gagal menghasilkan nama role yang valid. Coba ulangi dengan deskripsi yang lebih jelas.');
    }
    const rawPlacement = typeof item.positionPlacement === 'string' ? item.positionPlacement.toLowerCase().trim() : null;
    const positionPlacement = rawPlacement === 'top' || rawPlacement === 'bottom' ? rawPlacement : null;
    return {
      name,
      emoji: typeof item.emoji === 'string' ? sanitizeSingleEmoji(item.emoji) : null,
      permissions: Array.isArray(item.permissions) ? item.permissions.map(String) : [],
      colorHex: typeof item.colorHex === 'string' ? item.colorHex : null,
      hoist: Boolean(item.hoist),
      mentionable: Boolean(item.mentionable),
      positionPlacement,
      reasoning:
        typeof item.reasoning === 'string' && item.reasoning.trim()
          ? item.reasoning.trim()
          : 'Role dirancang otomatis sesuai deskripsi.',
    };
  });
}

export function parsePlannedCategories(raw: unknown): PlannedCategory[] {
  return extractObjectItems(raw).map((item) => {
    const name = typeof item.name === 'string' ? item.name.trim() : '';
    if (!name) {
      throw new ValidationError('AI gagal menghasilkan nama category yang valid.');
    }

    const rawChannels = Array.isArray(item.channels) ? item.channels : [];
    const channels = rawChannels
      .filter((ch): ch is Record<string, unknown> => typeof ch === 'object' && ch !== null)
      .map((ch) => {
        const chName = typeof ch.name === 'string' ? ch.name.trim() : '';
        if (!chName) return null;
        const kind: 'text' | 'voice' | 'announcement' | 'forum' =
          ch.kind === 'voice' || ch.kind === 'announcement' || ch.kind === 'forum'
            ? ch.kind
            : 'text';
        return {
          name: chName,
          emoji: typeof ch.emoji === 'string' ? sanitizeSingleEmoji(ch.emoji) : null,
          kind,
          topic: typeof ch.topic === 'string' && ch.topic.trim() ? ch.topic.trim() : null,
          tempVoiceRole: normalizeTempVoiceRole(ch.tempVoiceRole),
          overwrites: normalizeOverwrites(ch.overwrites),
        };
      })
      .filter((ch): ch is NonNullable<typeof ch> => ch !== null)
      .slice(0, MAX_PLANNED_ITEMS);

    return {
      name,
      overwrites: normalizeOverwrites(item.overwrites),
      channels,
      reasoning:
        typeof item.reasoning === 'string' && item.reasoning.trim()
          ? item.reasoning.trim()
          : 'Category dirancang otomatis sesuai deskripsi.',
    };
  });
}

export function parsePlannedChannels(raw: unknown): PlannedChannel[] {
  return extractObjectItems(raw).map((item) => {
    const name = typeof item.name === 'string' ? item.name.trim() : '';
    if (!name) {
      throw new ValidationError('AI gagal menghasilkan nama channel yang valid.');
    }
    const kind =
      item.kind === 'voice' || item.kind === 'announcement' || item.kind === 'forum'
        ? item.kind
        : 'text';
    return {
      name,
      emoji: typeof item.emoji === 'string' ? sanitizeSingleEmoji(item.emoji) : null,
      kind,
      parentId: typeof item.parentId === 'string' && item.parentId.length > 0 ? item.parentId : null,
      topic: typeof item.topic === 'string' && item.topic.trim().length > 0 ? item.topic.trim() : null,
      tempVoiceRole: normalizeTempVoiceRole(item.tempVoiceRole),
      overwrites: normalizeOverwrites(item.overwrites),
      syncCategory: item.syncCategory === true,
      reasoning:
        typeof item.reasoning === 'string' && item.reasoning.trim()
          ? item.reasoning.trim()
          : 'Channel dirancang otomatis sesuai deskripsi.',
    };
  });
}

export function parseSingleEmoji(raw: unknown): string | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const obj = raw as Record<string, unknown>;
  return typeof obj.emoji === 'string' ? sanitizeSingleEmoji(obj.emoji) : null;
}
