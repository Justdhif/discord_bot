import { createHmac, createPublicKey, timingSafeEqual, verify } from 'node:crypto';

const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
const MAX_INTERNAL_SKEW_SEC = 60;

export function verifyDiscordSignature(
  rawBody: string,
  signatureHex: string | null,
  timestamp: string | null,
  publicKeyHex: string,
): boolean {
  if (!signatureHex || !timestamp || !publicKeyHex) return false;
  if (!/^[0-9a-fA-F]{128}$/.test(signatureHex)) return false;
  if (!/^[0-9a-fA-F]{64}$/.test(publicKeyHex)) return false;

  try {
    const publicKey = createPublicKey({
      key: Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(publicKeyHex, 'hex')]),
      format: 'der',
      type: 'spki',
    });

    return verify(
      null,
      Buffer.from(timestamp + rawBody, 'utf8'),
      publicKey,
      Buffer.from(signatureHex, 'hex'),
    );
  } catch {
    return false;
  }
}

export function signInternalPayload(
  timestampSec: string,
  rawBody: string,
  secret: string,
): string {
  return createHmac('sha256', secret)
    .update(`${timestampSec}.${rawBody}`)
    .digest('hex');
}

export function verifyInternalPayload(
  timestampSec: string | null,
  signatureHex: string | null,
  rawBody: string,
  secret: string,
  nowMs: number = Date.now(),
): boolean {
  if (!timestampSec || !signatureHex || !secret) return false;
  if (!/^[0-9a-fA-F]{64}$/.test(signatureHex)) return false;

  const parsedSec = Number(timestampSec);
  if (!Number.isFinite(parsedSec)) return false;

  const ageSec = Math.abs(Math.floor(nowMs / 1000) - parsedSec);
  if (ageSec > MAX_INTERNAL_SKEW_SEC) return false;

  const expected = signInternalPayload(timestampSec, rawBody, secret);
  return timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(signatureHex, 'hex'));
}
