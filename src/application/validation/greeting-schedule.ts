import { ValidationError } from '../../domain/errors/domain-error.js';

const TIME_PATTERN = /^([01]?\d|2[0-3]):([0-5]\d)$/;

const TIMEZONE_ALIASES: Record<string, string> = {
  WIB: 'Asia/Jakarta',
  WITA: 'Asia/Makassar',
  WIT: 'Asia/Jayapura',
  UTC: 'UTC',
  GMT: 'UTC',
};

export function normalizeTimeHHmm(raw: string, fieldLabel: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(TIME_PATTERN);
  if (!match) {
    throw new ValidationError(
      `${fieldLabel} harus memakai format jam \`HH:mm\` (00:00 – 23:59), contoh: \`06:00\` atau \`21:30\`.`,
    );
  }
  const hour = match[1]!.padStart(2, '0');
  const minute = match[2]!;
  return `${hour}:${minute}`;
}

export function normalizeTimezone(raw: string | null | undefined): string {
  const trimmed = raw?.trim();
  if (!trimmed) return 'Asia/Jakarta';
  const candidate = TIMEZONE_ALIASES[trimmed.toUpperCase()] ?? trimmed;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: candidate });
    return candidate;
  } catch {
    throw new ValidationError(
      `Timezone \`${trimmed}\` tidak dikenali. Gunakan \`WIB\`, \`WITA\`, \`WIT\`, atau nama IANA seperti \`Asia/Jakarta\`.`,
    );
  }
}

export function parseTimeToMinutes(hhmm: string): number {
  const [h = '0', m = '0'] = hhmm.split(':');
  return Number(h) * 60 + Number(m);
}

export function getZonedClockParts(
  date: Date,
  timeZone: string,
): { dateKey: string; minutesOfDay: number; hhmm: string } {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

  const parts = formatter.formatToParts(date);
  const read = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((p) => p.type === type)?.value ?? '00';

  const year = read('year');
  const month = read('month');
  const day = read('day');
  const rawHour = read('hour');
  const hour = rawHour === '24' ? '00' : rawHour;
  const minute = read('minute');

  return {
    dateKey: `${year}-${month}-${day}`,
    minutesOfDay: Number(hour) * 60 + Number(minute),
    hhmm: `${hour}:${minute}`,
  };
}

export function isGreetingSlotDue(
  nowMinutes: number,
  targetHHmm: string,
  windowMinutes = 15,
): boolean {
  const targetMinutes = parseTimeToMinutes(targetHHmm);
  const elapsed = nowMinutes - targetMinutes;
  return elapsed >= 0 && elapsed < windowMinutes;
}
