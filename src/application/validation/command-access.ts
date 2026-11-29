import { PermissionError } from '../../domain/errors/domain-error.js';

export interface CommandAccessPolicy {
  allowedUserIds: ReadonlySet<string>;
}

export function parseAllowedUserIds(raw: string | undefined): string[] {
  if (!raw) return [];
  const matches = raw.match(/\d{17,21}/g) ?? [];
  return [...new Set(matches)];
}

const ADMIN_BIT = 1n << 3n;

export function assertCommandAllowed(params: {
  userId: string;
  memberPermissionBits: bigint | null;
  requiredPermissionBit: bigint | null;
  policy: CommandAccessPolicy;
}): void {
  if (params.policy.allowedUserIds.size > 0 && !params.policy.allowedUserIds.has(params.userId)) {
    throw new PermissionError(
      'Akses ditolak: akun Discord Anda tidak berada dalam daftar pengguna yang diizinkan.',
    );
  }

  if (params.requiredPermissionBit === null) return;

  if (params.memberPermissionBits === null) {
    throw new PermissionError('Command ini hanya dapat digunakan di dalam server.');
  }

  const isAdmin = (params.memberPermissionBits & ADMIN_BIT) !== 0n;
  if (!isAdmin && (params.memberPermissionBits & params.requiredPermissionBit) !== params.requiredPermissionBit) {
    throw new PermissionError(
      'Anda tidak memiliki izin yang dibutuhkan untuk menjalankan command ini.',
    );
  }
}
