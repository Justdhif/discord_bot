import { ValidationError } from '../../domain/errors/domain-error.js';

export const MAX_BANNER_BYTES = 4 * 1024 * 1024;

const PRIVATE_HOST_PATTERN =
  /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|169\.254\.\d+\.\d+|0\.0\.0\.0|\[?::1\]?)$/i;

export function requireNonEmptyText(
  value: string,
  fieldName: string,
  maxLength: number,
): string {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    throw new ValidationError(`${fieldName} tidak boleh kosong.`);
  }
  if (trimmed.length > maxLength) {
    throw new ValidationError(`${fieldName} maksimal ${maxLength} karakter.`);
  }
  return trimmed;
}

export function parseOptionalHexColor(raw: string | null | undefined): number | null {
  if (!raw || raw.trim().length === 0) return null;
  const cleaned = raw.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    throw new ValidationError('Warna hex tidak valid. Gunakan format seperti `#38BDF8` atau `38BDF8`.');
  }
  return Number.parseInt(cleaned, 16);
}

export function parseRoleIdsInput(raw: string, maxItems: number): string[] {
  const matches = raw.match(/\d{17,21}/g) ?? [];
  const uniqueIds = [...new Set(matches)];

  if (uniqueIds.length === 0) {
    throw new ValidationError(
      'Masukkan minimal 1 role (contoh: `@Role1 @Role2` atau pisahkan ID role dengan koma).',
    );
  }
  if (uniqueIds.length > maxItems) {
    throw new ValidationError(`Maksimal ${maxItems} role per panel mode ini.`);
  }

  return uniqueIds;
}

export function validateOptionalBannerUrl(
  raw: string | null | undefined,
  label = 'banner',
): string | null {
  if (!raw || raw.trim().length === 0) return null;

  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    throw new ValidationError(`URL ${label} tidak valid. Gunakan URL gambar \`https://...\`.`);
  }

  if (parsed.protocol !== 'https:') {
    throw new ValidationError(`URL ${label} wajib menggunakan protokol \`https://\`.`);
  }
  if (PRIVATE_HOST_PATTERN.test(parsed.hostname)) {
    throw new ValidationError(`Host URL ${label} tidak diizinkan.`);
  }

  return parsed.toString();
}
