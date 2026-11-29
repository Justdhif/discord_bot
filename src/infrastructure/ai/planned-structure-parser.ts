import { ValidationError } from '../../domain/errors/domain-error.js';
import type {
  PlannedCategory,
  PlannedChannel,
  PlannedPermissionOverwrite,
  PlannedRole,
} from '../../domain/services/structure-planner.js';

const MAX_PLANNED_ITEMS = 10;

export const ROLE_SCHEMA_HINT = `Return a JSON object with exact schema:
{
  "items": [
    {
      "name": string (decorated role name),
      "permissions": string[] (exact Discord permission flags; use ["Administrator"] for full unrestricted owner/co-owner/admin access),
      "colorHex": string | null (6-digit hex like "#F59E0B"),
      "hoist": boolean (true for key hierarchy roles),
      "mentionable": boolean,
      "reasoning": string (1 concise Indonesian sentence explaining the role design)
    }
  ]
}`;

export const CATEGORY_SCHEMA_HINT = `Return a JSON object with exact schema:
{
  "items": [
    {
      "name": string (decorated category name),
      "overwrites": Array<{ "roleId": string, "allow": string[], "deny": string[] }>,
      "channels": Array<{
        "name": string (decorated channel name),
        "kind": "text" | "voice" | "announcement" | "forum",
        "topic": string | null,
        "overwrites": Array<{ "roleId": string, "allow": string[], "deny": string[] }>
      }> (ONLY populate when user explicitly asks to create channels inside the category; otherwise []),
      "reasoning": string (1 concise Indonesian sentence explaining category, channels & access rules)
    }
  ]
}`;

export const CHANNEL_SCHEMA_HINT = `Return a JSON object with exact schema:
{
  "items": [
    {
      "name": string (decorated channel name),
      "kind": "text" | "voice" | "announcement" | "forum",
      "parentId": string | null (ONLY set to a matching id from context.categories if the user explicitly asks to place the channel in a category using "category"/"kategori"; otherwise MUST be null),
      "topic": string | null (short channel topic for text/announcement, or null),
      "overwrites": Array<{ "roleId": string, "allow": string[], "deny": string[] }>,
      "reasoning": string (1 concise Indonesian sentence explaining channel type, category & permissions)
    }
  ]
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
    return {
      name,
      permissions: Array.isArray(item.permissions) ? item.permissions.map(String) : [],
      colorHex: typeof item.colorHex === 'string' ? item.colorHex : null,
      hoist: Boolean(item.hoist),
      mentionable: Boolean(item.mentionable),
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
          kind,
          topic: typeof ch.topic === 'string' && ch.topic.trim() ? ch.topic.trim() : null,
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
      kind,
      parentId: typeof item.parentId === 'string' && item.parentId.length > 0 ? item.parentId : null,
      topic: typeof item.topic === 'string' && item.topic.trim().length > 0 ? item.topic.trim() : null,
      overwrites: normalizeOverwrites(item.overwrites),
      reasoning:
        typeof item.reasoning === 'string' && item.reasoning.trim()
          ? item.reasoning.trim()
          : 'Channel dirancang otomatis sesuai deskripsi.',
    };
  });
}
