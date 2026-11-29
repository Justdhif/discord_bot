import {
  createCanvas,
  type Image,
  loadImage,
  type SKRSContext2D,
} from '@napi-rs/canvas';
import type {
  BannerRenderer,
  MemberBannerInput,
} from '../../domain/services/banner-renderer.js';

const BANNER_WIDTH = 960;
const BANNER_HEIGHT = 360;
const AVATAR_RADIUS = 82;
const AVATAR_CENTER_X = 136;
const AVATAR_CENTER_Y = BANNER_HEIGHT / 2;

export class CanvasBannerRenderer implements BannerRenderer {
  async renderMemberBanner(input: MemberBannerInput): Promise<Uint8Array> {
    const canvas = createCanvas(BANNER_WIDTH, BANNER_HEIGHT);
    const ctx = canvas.getContext('2d');
    const accent = input.kind === 'welcome' ? '#38BDF8' : '#F59E0B';

    await this.drawBackground(ctx, input, accent);
    this.drawCardFrame(ctx);
    await this.drawAvatar(ctx, input.avatarUrl, input.displayName, accent);
    this.drawTypography(ctx, input, accent);

    return new Uint8Array(canvas.toBuffer('image/png'));
  }

  private async drawBackground(
    ctx: SKRSContext2D,
    input: MemberBannerInput,
    accent: string,
  ): Promise<void> {
    const customImage = await this.loadCustomBackground(
      input.customBackgroundBytes,
      input.customBackgroundUrl,
    );

    if (customImage) {
      this.drawCoverImage(ctx, customImage);
      const scrim = ctx.createLinearGradient(0, 0, BANNER_WIDTH, BANNER_HEIGHT);
      scrim.addColorStop(0, 'rgba(15, 23, 42, 0.68)');
      scrim.addColorStop(1, 'rgba(15, 23, 42, 0.48)');
      ctx.fillStyle = scrim;
      ctx.fillRect(0, 0, BANNER_WIDTH, BANNER_HEIGHT);
      return;
    }

    const bg = ctx.createLinearGradient(0, 0, BANNER_WIDTH, BANNER_HEIGHT);
    bg.addColorStop(0, '#0F172A');
    bg.addColorStop(0.55, '#1E293B');
    bg.addColorStop(1, '#18181B');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, BANNER_WIDTH, BANNER_HEIGHT);

    ctx.save();
    ctx.globalAlpha = 0.16;
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.arc(BANNER_WIDTH - 90, 60, 170, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(140, BANNER_HEIGHT + 20, 140, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private drawCardFrame(ctx: SKRSContext2D): void {
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(18, 18, BANNER_WIDTH - 36, BANNER_HEIGHT - 36, 22);
    ctx.stroke();
    ctx.restore();
  }

  private async drawAvatar(
    ctx: SKRSContext2D,
    avatarUrl: string,
    displayName: string,
    accent: string,
  ): Promise<void> {
    ctx.save();
    ctx.beginPath();
    ctx.arc(AVATAR_CENTER_X, AVATAR_CENTER_Y, AVATAR_RADIUS + 6, 0, Math.PI * 2);
    ctx.fillStyle = accent;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(AVATAR_CENTER_X, AVATAR_CENTER_Y, AVATAR_RADIUS, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();

    const avatar = await this.safeLoadRemoteImage(avatarUrl);
    if (avatar) {
      ctx.drawImage(
        avatar,
        AVATAR_CENTER_X - AVATAR_RADIUS,
        AVATAR_CENTER_Y - AVATAR_RADIUS,
        AVATAR_RADIUS * 2,
        AVATAR_RADIUS * 2,
      );
    } else {
      ctx.fillStyle = '#334155';
      ctx.fillRect(
        AVATAR_CENTER_X - AVATAR_RADIUS,
        AVATAR_CENTER_Y - AVATAR_RADIUS,
        AVATAR_RADIUS * 2,
        AVATAR_RADIUS * 2,
      );
      ctx.fillStyle = '#F8FAFC';
      ctx.font = '700 56px "Segoe UI", Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(displayName.slice(0, 1).toUpperCase() || '?', AVATAR_CENTER_X, AVATAR_CENTER_Y);
    }
    ctx.restore();
  }

  private drawTypography(
    ctx: SKRSContext2D,
    input: MemberBannerInput,
    accent: string,
  ): Promise<void> | void {
    const textX = 264;
    const maxTextWidth = BANNER_WIDTH - textX - 54;

    ctx.save();
    ctx.fillStyle = accent;
    ctx.font = '700 18px "Segoe UI", Arial, sans-serif';
    ctx.fillText(
      input.kind === 'welcome' ? '◈  W E L C O M E' : '◈  G O O D B Y E',
      textX,
      116,
    );

    ctx.fillStyle = '#F8FAFC';
    ctx.font = '700 44px "Segoe UI", Arial, sans-serif';
    const fittedName = this.fitText(ctx, input.displayName, maxTextWidth);
    ctx.fillText(fittedName, textX, 174);

    ctx.fillStyle = '#CBD5E1';
    ctx.font = '500 22px "Segoe UI", Arial, sans-serif';
    const handle = this.fitText(ctx, `@${input.username}`, maxTextWidth);
    ctx.fillText(handle, textX, 214);

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(textX, 236);
    ctx.lineTo(textX + 220, 236);
    ctx.stroke();

    ctx.fillStyle = '#94A3B8';
    ctx.font = '500 20px "Segoe UI", Arial, sans-serif';
    const subtitle =
      input.kind === 'welcome'
        ? `${input.guildName}  •  Member #${input.memberCount}`
        : `Left ${input.guildName}  •  ${input.memberCount} members remaining`;
    ctx.fillText(this.fitText(ctx, subtitle, maxTextWidth), textX, 272);
    ctx.restore();
  }

  private fitText(ctx: SKRSContext2D, text: string, maxWidth: number): string {
    if (ctx.measureText(text).width <= maxWidth) return text;
    let trimmed = text;
    while (trimmed.length > 1 && ctx.measureText(`${trimmed}…`).width > maxWidth) {
      trimmed = trimmed.slice(0, -1);
    }
    return `${trimmed}…`;
  }

  private drawCoverImage(ctx: SKRSContext2D, image: Image): void {
    const scale = Math.max(BANNER_WIDTH / image.width, BANNER_HEIGHT / image.height);
    const width = image.width * scale;
    const height = image.height * scale;
    const offsetX = (BANNER_WIDTH - width) / 2;
    const offsetY = (BANNER_HEIGHT - height) / 2;
    ctx.drawImage(image, offsetX, offsetY, width, height);
  }

  private async loadCustomBackground(
    bytes: Uint8Array | null,
    url: string | null,
  ): Promise<Image | null> {
    if (bytes && bytes.byteLength > 0) {
      try {
        return await loadImage(Buffer.from(bytes));
      } catch {
        return null;
      }
    }
    if (url) {
      return this.safeLoadRemoteImage(url);
    }
    return null;
  }

  private async safeLoadRemoteImage(url: string): Promise<Image | null> {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(8_000) });
      if (!response.ok) return null;
      const arrayBuf = await response.arrayBuffer();
      return await loadImage(Buffer.from(arrayBuf));
    } catch {
      return null;
    }
  }
}
