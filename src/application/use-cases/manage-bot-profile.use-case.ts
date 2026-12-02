import type {
  BotActivityKind,
  BotPresenceConfig,
  BotPresenceUpdateResult,
  BotPresenceStatus,
} from '../../domain/entities/bot-profile.js';
import { ValidationError } from '../../domain/errors/domain-error.js';
import type { BotPresenceRepository } from '../../domain/repositories/bot-presence.repository.js';
import type { DiscordGateway } from '../../domain/services/discord-gateway.js';
import {
  MAX_BANNER_BYTES,
  requireNonEmptyText,
} from '../validation/input-guards.js';

const VALID_STATUSES = new Set<BotPresenceStatus>(['online', 'idle', 'dnd', 'invisible']);
const VALID_ACTIVITIES = new Set<BotActivityKind>([
  'playing',
  'listening',
  'watching',
  'competing',
  'custom',
]);

export interface UpdateBotNameInput {
  guildId: string;
  scope: 'global' | 'nickname';
  name: string | null;
  reset: boolean;
}

export interface UpdateBotNameResult {
  scope: 'global' | 'nickname';
  name: string | null;
}

export interface UpdateBotImageInput {
  imageData: Uint8Array | null;
  reset: boolean;
}

export interface UpdateBotPresenceInput {
  status: BotPresenceStatus | null;
  activityType: BotActivityKind | null;
  activityText: string | null;
  clearActivity: boolean;
}

export class ManageBotProfileUseCase {
  private appliedPresence: BotPresenceConfig | null = null;

  constructor(
    private readonly gateway: DiscordGateway,
    private readonly presenceRepo: BotPresenceRepository,
  ) {}

  async updateName(input: UpdateBotNameInput): Promise<UpdateBotNameResult> {
    if (input.scope === 'nickname') {
      if (input.reset) {
        const result = await this.gateway.updateBotNickname(input.guildId, null);
        return { scope: 'nickname', name: result.nickname };
      }

      const cleanNickname = requireNonEmptyText(input.name ?? '', 'Nickname bot', 32);
      const result = await this.gateway.updateBotNickname(input.guildId, cleanNickname);
      return { scope: 'nickname', name: result.nickname };
    }

    if (input.reset) {
      throw new ValidationError(
        'Username global bot tidak bisa dikosongkan; pilih `scope: Server Nickname` untuk mereset nickname.',
      );
    }

    const cleanUsername = requireNonEmptyText(input.name ?? '', 'Nama bot', 32);
    if (cleanUsername.length < 2) {
      throw new ValidationError('Nama bot minimal 2 karakter.');
    }

    const result = await this.gateway.updateBotUsername(cleanUsername);
    return { scope: 'global', name: result.username };
  }

  async updateAvatar(input: UpdateBotImageInput): Promise<{ avatarUrl: string; reset: boolean }> {
    if (input.reset) {
      const result = await this.gateway.updateBotAvatar(null);
      return { avatarUrl: result.avatarUrl, reset: true };
    }

    if (!input.imageData || input.imageData.byteLength === 0) {
      throw new ValidationError(
        'Upload gambar atau isi opsi `url` (`https://...`), atau aktifkan `reset: True`.',
      );
    }
    if (input.imageData.byteLength > MAX_BANNER_BYTES) {
      throw new ValidationError('Ukuran file avatar maksimal 4 MB.');
    }

    const result = await this.gateway.updateBotAvatar(input.imageData);
    return { avatarUrl: result.avatarUrl, reset: false };
  }

  async updateBanner(
    input: UpdateBotImageInput,
  ): Promise<{ bannerUrl: string | null; reset: boolean }> {
    if (input.reset) {
      const result = await this.gateway.updateBotBanner(null);
      return { bannerUrl: result.bannerUrl, reset: true };
    }

    if (!input.imageData || input.imageData.byteLength === 0) {
      throw new ValidationError(
        'Upload gambar banner atau isi opsi `url` (`https://...`), atau aktifkan `reset: True`.',
      );
    }
    if (input.imageData.byteLength > MAX_BANNER_BYTES) {
      throw new ValidationError('Ukuran file banner maksimal 4 MB.');
    }

    const result = await this.gateway.updateBotBanner(input.imageData);
    return { bannerUrl: result.bannerUrl, reset: false };
  }

  async updatePresence(input: UpdateBotPresenceInput): Promise<BotPresenceUpdateResult> {
    if (!input.status && !input.activityType && !input.activityText && !input.clearActivity) {
      throw new ValidationError(
        'Isi minimal satu perubahan: `status`, `activity_type`/`activity_text`, atau `clear_activity`.',
      );
    }

    if (input.status && !VALID_STATUSES.has(input.status)) {
      throw new ValidationError('Status bot tidak valid.');
    }
    if (input.activityType && !VALID_ACTIVITIES.has(input.activityType)) {
      throw new ValidationError('Tipe aktivitas bot tidak valid.');
    }

    const current = await this.presenceRepo.findPresence();
    const status: BotPresenceStatus = input.status ?? current?.status ?? 'online';

    let activityType: BotActivityKind | null = current?.activityType ?? null;
    let activityText: string | null = current?.activityText ?? null;

    if (input.clearActivity) {
      activityType = null;
      activityText = null;
    } else if (input.activityText !== null) {
      activityText = requireNonEmptyText(input.activityText, 'Teks aktivitas', 128);
      activityType = input.activityType ?? current?.activityType ?? 'playing';
    } else if (input.activityType !== null) {
      if (!current?.activityText) {
        throw new ValidationError('Masukkan `activity_text` bersamaan dengan `activity_type`.');
      }
      activityType = input.activityType;
    }

    const nextConfig: BotPresenceConfig = {
      status,
      activityType,
      activityText,
    };

    const result = await this.gateway.updateBotPresence(nextConfig);
    const saved = await this.presenceRepo.savePresence(result.config);
    if (result.applied) this.appliedPresence = result.config;
    return { config: saved, applied: result.applied };
  }

  async restorePresence(): Promise<BotPresenceConfig | null> {
    const saved = await this.presenceRepo.findPresence();
    if (!saved) return null;
    if (
      this.appliedPresence?.status === saved.status &&
      this.appliedPresence.activityType === saved.activityType &&
      this.appliedPresence.activityText === saved.activityText
    ) {
      return saved;
    }

    const result = await this.gateway.updateBotPresence(saved);
    if (result.applied) this.appliedPresence = result.config;
    return result.config;
  }
}
