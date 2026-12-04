import { ValidationError } from '../../domain/errors/domain-error.js';
import type {
  AmPremiumClient,
  AmPremiumSendLinkResult,
  AmPremiumVerifyInput,
  AmPremiumVerifyResult,
} from '../../domain/services/am-premium-client.js';

const DEFAULT_AM_PREM_API_URL = 'https://amprem-api.vercel.app';

interface RawAmPremiumResponse {
  success?: boolean;
  isPremium?: boolean;
  message?: string;
  error?: string;
}

export class HttpAmPremiumClient implements AmPremiumClient {
  private readonly baseUrl: string;

  constructor(baseUrl: string = process.env.AM_PREM_API_URL ?? DEFAULT_AM_PREM_API_URL) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  async sendLink(email: string): Promise<AmPremiumSendLinkResult> {
    const data = await this.postJson('/api/am/send-link', { email });
    return {
      success: Boolean(data.success),
      message: data.message || 'Link verifikasi berhasil dikirim ke email.',
    };
  }

  async verifyLink(input: AmPremiumVerifyInput): Promise<AmPremiumVerifyResult> {
    const payload: Record<string, string> = { link: input.link };
    if (input.email) payload.email = input.email;

    const data = await this.postJson('/api/am/verify', payload);
    return {
      success: Boolean(data.success),
      isPremium: Boolean(data.isPremium),
      message: data.message || 'Verifikasi selesai.',
    };
  }

  private async postJson(
    path: string,
    body: Record<string, string>,
  ): Promise<RawAmPremiumResponse> {
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    } catch {
      throw new Error('Gagal menghubungi layanan AM Premium API.');
    }

    const parsed = (await response.json().catch(() => null)) as RawAmPremiumResponse | null;
    if (!response.ok) {
      const msg = parsed?.message || parsed?.error || `HTTP ${response.status}`;
      if (response.status >= 400 && response.status < 500) {
        throw new ValidationError(msg);
      }
      throw new Error(msg);
    }

    if (!parsed || parsed.success === false) {
      throw new ValidationError(parsed?.message || parsed?.error || 'Permintaan AM Premium gagal.');
    }
    return parsed;
  }
}
