import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export type AudioCompressor = (params: {
  input: Buffer;
  maxBytes: number;
  durationSec?: number | null;
}) => Promise<{ data: Buffer; bitrate: '256k' | '192k' } | null>;

function pickTargetBitrate(
  inputBytes: number,
  maxBytes: number,
  durationSec?: number | null,
): '256k' | '192k' {
  if (typeof durationSec === 'number' && durationSec > 0) {
    const est256 = durationSec * 32_000 + 256_000;
    return est256 <= maxBytes ? '256k' : '192k';
  }
  const est256 = Math.ceil(inputBytes * (256 / 320)) + 128_000;
  return est256 <= maxBytes ? '256k' : '192k';
}

async function resolveFfmpegPath(): Promise<string | null> {
  try {
    const mod = (await import('ffmpeg-static')) as unknown as {
      default?: string | { default?: string | null } | null;
    };
    const candidate =
      typeof mod.default === 'string'
        ? mod.default
        : mod.default && typeof mod.default === 'object'
          ? mod.default.default
          : null;
    return typeof candidate === 'string' && candidate.length > 0 ? candidate : null;
  } catch {
    return null;
  }
}

async function transcodeMp3(
  ffmpegPath: string,
  inputPath: string,
  outputPath: string,
  bitrate: '256k' | '192k',
): Promise<Buffer | null> {
  await execFileAsync(
    ffmpegPath,
    ['-y', '-i', inputPath, '-vn', '-codec:a', 'libmp3lame', '-b:a', bitrate, outputPath],
    { timeout: 25_000 },
  );
  const out = await fs.readFile(outputPath);
  return out.byteLength > 0 ? out : null;
}

export const compressMp3WithFfmpeg: AudioCompressor = async ({
  input,
  maxBytes,
  durationSec,
}) => {
  if (input.byteLength <= maxBytes) {
    return { data: input, bitrate: '256k' };
  }

  const ffmpegPath = await resolveFfmpegPath();
  if (!ffmpegPath) return null;

  const jobId = randomUUID();
  const inputPath = path.join(os.tmpdir(), `dcbot-in-${jobId}.mp3`);
  const outputPath = path.join(os.tmpdir(), `dcbot-out-${jobId}.mp3`);

  try {
    await fs.writeFile(inputPath, input);
    const firstBitrate = pickTargetBitrate(input.byteLength, maxBytes, durationSec);
    const firstOut = await transcodeMp3(ffmpegPath, inputPath, outputPath, firstBitrate);
    if (firstOut && firstOut.byteLength <= maxBytes) {
      return { data: firstOut, bitrate: firstBitrate };
    }

    if (firstBitrate === '256k') {
      const secondOut = await transcodeMp3(ffmpegPath, inputPath, outputPath, '192k');
      if (secondOut && secondOut.byteLength <= maxBytes) {
        return { data: secondOut, bitrate: '192k' };
      }
    }

    return null;
  } catch {
    return null;
  } finally {
    await Promise.all([
      fs.unlink(inputPath).catch(() => undefined),
      fs.unlink(outputPath).catch(() => undefined),
    ]);
  }
};
