import { VALID_PERMISSION_FLAGS } from '../../domain/entities/discord-permissions.js';
import { ValidationError } from '../../domain/errors/domain-error.js';
import type {
  GuildStructureContext,
  PlannedCategory,
  PlannedChannel,
  PlannedRole,
  StructurePlanner,
} from '../../domain/services/structure-planner.js';
import { buildAestheticSystemPrompt } from './aesthetic-system-prompt.js';
import {
  CATEGORY_SCHEMA_HINT,
  CHANNEL_SCHEMA_HINT,
  EMOJI_SCHEMA_HINT,
  parsePlannedCategories,
  parsePlannedChannels,
  parsePlannedRoles,
  parseSingleEmoji,
  ROLE_SCHEMA_HINT,
} from './planned-structure-parser.js';

const GROQ_CHAT_URL = 'https://api.groq.com/openai/v1/chat/completions';
const FALLBACK_MODELS = ['llama-3.3-70b-versatile', 'openai/gpt-oss-20b', 'openai/gpt-oss-120b'];
const AESTHETIC_STYLE_GUIDE = buildAestheticSystemPrompt(VALID_PERMISSION_FLAGS);

interface GroqChatResponse {
  choices?: Array<{
    message?: {
      content?: string | null;
    };
  }>;
  error?: {
    message?: string;
  };
}

export class GroqStructurePlanner implements StructurePlanner {
  constructor(
    private readonly apiKey: string | null,
    private readonly model: string = 'openai/gpt-oss-120b',
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async planRoles(prompt: string, context: GuildStructureContext): Promise<PlannedRole[]> {
    const raw = await this.completeJson(ROLE_SCHEMA_HINT, prompt, context);
    return parsePlannedRoles(raw);
  }

  async planCategories(prompt: string, context: GuildStructureContext): Promise<PlannedCategory[]> {
    const raw = await this.completeJson(CATEGORY_SCHEMA_HINT, prompt, context);
    return parsePlannedCategories(raw);
  }

  async planChannels(prompt: string, context: GuildStructureContext): Promise<PlannedChannel[]> {
    const raw = await this.completeJson(CHANNEL_SCHEMA_HINT, prompt, context);
    return parsePlannedChannels(raw);
  }

  async pickChannelEmoji(
    name: string,
    kind: 'text' | 'voice' | 'announcement' | 'forum' | 'role',
  ): Promise<string | null> {
    const target = kind === 'role' ? `Discord role named "${name}"` : `Discord ${kind} channel named "${name}"`;
    const raw = await this.completeJson(
      EMOJI_SCHEMA_HINT,
      `Pick 1 matching Unicode emoji for ${target}.`,
      { guildName: 'Discord', everyoneRoleId: '0', roles: [], categories: [] },
    );
    return parseSingleEmoji(raw);
  }

  private async completeJson(
    schemaHint: string,
    userPrompt: string,
    context: GuildStructureContext,
  ): Promise<unknown> {
    if (!this.apiKey) {
      throw new ValidationError(
        'Fitur deskripsi AI membutuhkan `GROQ_API_KEY` di `.env`, atau gunakan opsi manual (`name`).',
      );
    }

    const candidates = [
      this.model,
      ...FALLBACK_MODELS.filter((candidate) => candidate !== this.model),
    ];

    let lastDetail = 'Unknown Groq error';
    for (const model of candidates) {
      const response = await this.fetchFn(GROQ_CHAT_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          temperature: 0.2,
          max_completion_tokens: 1024,
          ...(model.startsWith('openai/gpt-oss') ? { reasoning_effort: 'low' } : {}),
          response_format: { type: 'json_object' },
          messages: [
            {
              role: 'system',
              content: `${AESTHETIC_STYLE_GUIDE}\n\n${schemaHint}`,
            },
            {
              role: 'user',
              content: JSON.stringify({
                request: userPrompt,
                guildContext: context,
              }),
            },
          ],
        }),
        signal: AbortSignal.timeout(8_000),
      });

      const data = (await response.json().catch(() => null)) as GroqChatResponse | null;
      if (!response.ok) {
        lastDetail = data?.error?.message ?? `HTTP ${response.status}`;
        if (this.isModelUnavailableError(response.status, lastDetail)) {
          continue;
        }
        throw new ValidationError(`Groq AI gagal memproses deskripsi: ${lastDetail}`);
      }

      const content = data?.choices?.[0]?.message?.content;
      if (!content) {
        throw new ValidationError('Groq AI mengembalikan respons kosong.');
      }

      try {
        return JSON.parse(content) as unknown;
      } catch {
        throw new ValidationError('Respons JSON dari Groq AI tidak valid.');
      }
    }

    throw new ValidationError(`Groq AI gagal memproses deskripsi: ${lastDetail}`);
  }

  private isModelUnavailableError(status: number, message: string): boolean {
    if (status === 403 || status === 404) return true;
    return /block|decommission|does not exist|not found|access/i.test(message);
  }
}
