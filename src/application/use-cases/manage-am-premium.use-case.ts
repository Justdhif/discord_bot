import { ValidationError } from '../../domain/errors/domain-error.js';
import type {
  AmPremiumClient,
  AmPremiumSendLinkResult,
  AmPremiumVerifyResult,
} from '../../domain/services/am-premium-client.js';
import type { DiscordGateway } from '../../domain/services/discord-gateway.js';
import { requireNonEmptyText } from '../validation/input-guards.js';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface SetupAmPremiumInput {
  guildId: string;
  channelId?: string | null;
  categoryId?: string | null;
}

export interface SetupAmPremiumResult {
  channelId: string;
  created: boolean;
}

export class ManageAmPremiumUseCase {
  constructor(
    private readonly gateway: DiscordGateway,
    private readonly client: AmPremiumClient,
  ) {}

  async setupPanelChannel(input: SetupAmPremiumInput): Promise<SetupAmPremiumResult> {
    if (input.channelId) {
      return { channelId: input.channelId, created: false };
    }

    const created = await this.gateway.createChannel({
      guildId: input.guildId,
      name: '✨│am·premium',
      kind: 'text',
      parentId: input.categoryId ?? null,
      topic: 'Alight Motion Premium Generator — Kirim & verifikasi link aktivasi',
      overwrites: [],
    });
    return { channelId: created.channelId, created: true };
  }

  async sendLink(rawEmail: string): Promise<AmPremiumSendLinkResult> {
    const email = requireNonEmptyText(rawEmail, 'Email', 254);
    if (!EMAIL_PATTERN.test(email)) {
      throw new ValidationError('Format email tidak valid. Pastikan penulisan email sudah benar.');
    }
    return this.client.sendLink(email);
  }

  async verifyLink(rawLink: string, rawEmail?: string | null): Promise<AmPremiumVerifyResult> {
    const link = requireNonEmptyText(rawLink, 'Link / oobCode', 1000);
    const trimmedEmail = rawEmail?.trim() || null;
    if (trimmedEmail && !EMAIL_PATTERN.test(trimmedEmail)) {
      throw new ValidationError('Format email tidak valid. Pastikan penulisan email sudah benar.');
    }
    return this.client.verifyLink({ link, email: trimmedEmail });
  }
}
