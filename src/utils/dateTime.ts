export const WORKSHOP_TIMEZONE = 'Africa/Cairo';

interface CairoDateParts {
  year: string;
  month: string;
  day: string;
  hour: string;
  minute: string;
  second: string;
}

const cairoPartsFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: WORKSHOP_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

export function getCairoDateParts(date: Date = new Date()): CairoDateParts {
  const parts = cairoPartsFormatter.formatToParts(date);
  const lookup: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== 'literal') {
      lookup[part.type] = part.value;
    }
  }
  return {
    year: lookup['year'] || '1970',
    month: lookup['month'] || '01',
    day: lookup['day'] || '01',
    hour: lookup['hour'] || '00',
    minute: lookup['minute'] || '00',
    second: lookup['second'] || '00',
  };
}

/** Returns YYYY-MM-DD in Africa/Cairo timezone */
export function getCairoDateString(date: Date = new Date()): string {
  const p = getCairoDateParts(date);
  return `${p.year}-${p.month}-${p.day}`;
}

/** Returns YYYY-MM in Africa/Cairo timezone */
export function getCairoMonthKey(date: Date = new Date()): string {
  const p = getCairoDateParts(date);
  return `${p.year}-${p.month}`;
}

/** Returns YYYY-MM-01 in Africa/Cairo timezone */
export function getCairoMonthStartString(date: Date = new Date()): string {
  const p = getCairoDateParts(date);
  return `${p.year}-${p.month}-01`;
}

/** Returns YYYY-MM for the previous calendar month in Africa/Cairo timezone */
export function getCairoPreviousMonthKey(date: Date = new Date()): string {
  const p = getCairoDateParts(date);
  const prev = new Date(Date.UTC(Number(p.year), Number(p.month) - 2, 1));
  return prev.toISOString().substring(0, 7);
}

/** Offsets a Cairo calendar date by daysDelta and returns YYYY-MM-DD */
export function getCairoDateOffsetString(daysDelta: number, baseDate: Date = new Date()): string {
  const p = getCairoDateParts(baseDate);
  const shifted = new Date(Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day) + daysDelta));
  return shifted.toISOString().substring(0, 10);
}

/** Returns YYYY-MM-DD HH:mm in Africa/Cairo timezone (matches activityLogs.timestamp) */
export function getCairoTimestampString(date: Date = new Date()): string {
  const p = getCairoDateParts(date);
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

/** Returns YYYY-MM-DD_HH-mm-ss in Africa/Cairo timezone for filenames */
export function getCairoFilenameTimestamp(date: Date = new Date()): string {
  const p = getCairoDateParts(date);
  return `${p.year}-${p.month}-${p.day}_${p.hour}-${p.minute}-${p.second}`;
}

/** Formats human-readable Cairo timestamp for Slack / security notifications */
export function getCairoReadableTimestamp(date: Date = new Date()): string {
  const p = getCairoDateParts(date);
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second} (${WORKSHOP_TIMEZONE})`;
}

export function formatCairoArabicDate(date: Date = new Date()): string {
  return new Intl.DateTimeFormat('ar-EG', {
    timeZone: WORKSHOP_TIMEZONE,
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(date);
}
