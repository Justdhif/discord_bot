import type {
  SocialNotifierProfile,
  SocialPlatform,
} from '../../domain/entities/social-notifier.js';
import { isSocialPlatform } from '../../domain/entities/social-notifier.js';
import { ValidationError } from '../../domain/errors/domain-error.js';
import type { SocialNotifierRepository } from '../../domain/repositories/social-notifier.repository.js';
import type { DiscordGateway } from '../../domain/services/discord-gateway.js';
import { formatFixedChannelName } from '../validation/channel-naming.js';

export class ManageSocialNotifierUseCase {
  constructor(
    private readonly repo: SocialNotifierRepository,
    private readonly gateway: Pick<
      DiscordGateway,
      'createChannel' | 'getChannelSummary' | 'sendEveryoneNotification'
    >,
  ) {}

  async open(
    guildId: string,
    selectedChannelId: string | null,
  ): Promise<{ channelId: string; profiles: SocialNotifierProfile[] }> {
    let channelId = selectedChannelId ?? (await this.repo.getChannelId(guildId));

    if (channelId) {
      const channel = await this.gateway.getChannelSummary(guildId, channelId);
      if (channel.kind !== 'text' && channel.kind !== 'announcement') {
        throw new ValidationError('Channel notifikasi harus berupa text atau announcement.');
      }
    } else {
      const channel = await this.gateway.createChannel({
        guildId,
        name: formatFixedChannelName('social-notifier', null, 'text'),
        kind: 'text',
        parentId: null,
        topic: null,
        overwrites: [],
      });
      channelId = channel.channelId;
    }

    await this.repo.setChannelId(guildId, channelId);
    return { channelId, profiles: await this.repo.listProfiles(guildId) };
  }

  async listProfiles(guildId: string): Promise<SocialNotifierProfile[]> {
    return this.repo.listProfiles(guildId);
  }

  async addProfile(input: {
    guildId: string;
    platform: string;
    profileUrl: string;
  }): Promise<SocialNotifierProfile> {
    const profile = this.validateProfile(input);
    if (!(await this.repo.createProfile(profile))) {
      throw new ValidationError('Platform ini sudah terdaftar. Gunakan Edit untuk mengganti link.');
    }
    return profile;
  }

  async editProfile(input: {
    guildId: string;
    platform: string;
    profileUrl: string;
  }): Promise<SocialNotifierProfile> {
    const profile = this.validateProfile(input);
    if (!(await this.repo.updateProfile(profile))) {
      throw new ValidationError('Platform ini belum terdaftar. Gunakan Add untuk menambahkannya.');
    }
    return profile;
  }

  async deleteProfiles(guildId: string, rawPlatforms: string[]): Promise<SocialPlatform[]> {
    const rawSelected = [...new Set(rawPlatforms)];
    const selected = rawSelected.filter(isSocialPlatform);
    if (selected.length === 0 || selected.length !== rawSelected.length) {
      throw new ValidationError('Pilih minimal satu platform yang valid untuk dihapus.');
    }

    const activePlatforms = new Set((await this.repo.listProfiles(guildId)).map((item) => item.platform));
    if (selected.some((platform) => !activePlatforms.has(platform))) {
      throw new ValidationError('Sebagian platform sudah tidak terdaftar. Buka kembali `/notifier` lalu coba lagi.');
    }

    await this.repo.deleteProfiles(guildId, selected);
    return selected;
  }

  async broadcast(guildId: string, content: string): Promise<string> {
    const channelId = await this.repo.getChannelId(guildId);
    if (!channelId) {
      throw new ValidationError('Channel notifikasi belum tersedia. Jalankan `/notifier` terlebih dahulu.');
    }
    await this.gateway.sendEveryoneNotification(channelId, content);
    return channelId;
  }

  private validateProfile(input: {
    guildId: string;
    platform: string;
    profileUrl: string;
  }): SocialNotifierProfile {
    if (!isSocialPlatform(input.platform)) {
      throw new ValidationError('Platform media sosial tidak valid.');
    }

    let parsed: URL;
    try {
      parsed = new URL(input.profileUrl.trim());
    } catch {
      throw new ValidationError('Link profil tidak valid. Gunakan URL lengkap `https://...`.');
    }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
      throw new ValidationError('Link profil harus menggunakan `https://` dan tidak boleh berisi kredensial.');
    }
    if (parsed.toString().length > 1800) {
      throw new ValidationError('Link profil terlalu panjang untuk dikirim sebagai notifikasi Discord.');
    }

    return {
      guildId: input.guildId,
      platform: input.platform,
      profileUrl: parsed.toString(),
    };
  }
}
