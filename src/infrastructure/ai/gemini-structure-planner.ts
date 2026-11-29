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

const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models';
const FALLBACK_MODELS = ['gemini-flash-lite-latest', 'gemini-flash-latest', 'gemini-3.8-flash'];
const AESTHETIC_STYLE_GUIDE = buildAestheticSystemPrompt(VALID_PERMISSION_FLAGS);

interface GeminiResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{
        text?: string;
      }>;
    };
  }>;
  error?: {
    message?: string;
  };
}

export class GeminiStructurePlanner implements StructurePlanner {
  constructor(
    private readonly apiKey: string | null,
    private readonly model: string = 'gemini-flash-lite-latest',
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
      throw new ValidationError('`GEMINI_API_KEY` belum dikonfigurasi di `.env`.');
    }

    const candidates = [
      this.model,
      ...FALLBACK_MODELS.filter((candidate) => candidate !== this.model),
    ];

    let lastDetail = 'Unknown Gemini error';
    for (const model of candidates) {
      const response = await this.fetchFn(
        `${GEMINI_BASE_URL}/${encodeURIComponent(model)}:generateContent`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': this.apiKey,
          },
          body: JSON.stringify({
            systemInstruction: {
              parts: [{ text: `${AESTHETIC_STYLE_GUIDE}\n\n${schemaHint}` }],
            },
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    text: JSON.stringify({
                      request: userPrompt,
                      guildContext: context,
                    }),
                  },
                ],
              },
            ],
            generationConfig: {
              temperature: 0.2,
              maxOutputTokens: 1024,
              responseMimeType: 'application/json',
              ...(model.includes('2.5') ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
            },
          }),
          signal: AbortSignal.timeout(10_000),
        },
      );

      const data = (await response.json().catch(() => null)) as GeminiResponse | null;
      if (!response.ok) {
        lastDetail = data?.error?.message ?? `HTTP ${response.status}`;
        if (response.status === 404 || response.status === 403 || response.status === 503) {
          continue;
        }
        throw new ValidationError(`Gemini AI gagal memproses deskripsi: ${lastDetail}`);
      }

      const content = data?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!content) {
        throw new ValidationError('Gemini AI mengembalikan respons kosong.');
      }

      try {
        return JSON.parse(content) as unknown;
      } catch {
        throw new ValidationError('Respons JSON dari Gemini AI tidak valid.');
      }
    }

    throw new ValidationError(`Gemini AI gagal memproses deskripsi: ${lastDetail}`);
  }
}
