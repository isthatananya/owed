const IST_OFFSET_MS = 5.5 * 3600_000;
const DAY_MS = 86_400_000;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

export function istDate(epochMs: number): string {
  return new Date(epochMs + IST_OFFSET_MS).toISOString().slice(0, 10);
}

function dayNumber(date: string): number {
  const ms = Date.parse(`${date}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(ms)) throw new Error(`Bad date: ${date}`);
  return ms / DAY_MS;
}

export function addDays(date: string, days: number): string {
  return new Date((dayNumber(date) + days) * DAY_MS).toISOString().slice(0, 10);
}

/** Calendar days from a to b. Negative when b is earlier. */
export function daysBetween(a: string, b: string): number {
  return dayNumber(b) - dayNumber(a);
}

/** Today in IST. OWED_NOW overrides the clock for demos. */
export function today(env: Record<string, string | undefined> = process.env): string {
  const override = env.OWED_NOW?.trim();
  if (!override) return istDate(Date.now());
  if (/^\d{4}-\d{2}-\d{2}$/.test(override)) return addDays(override, 0);
  const ms = Date.parse(override);
  if (Number.isNaN(ms)) throw new Error(`OWED_NOW is not a date: ${override}`);
  return istDate(ms);
}

export const DATE_SOURCE = String.raw`20\d{2}-\d{2}-\d{2}(?!\d)|\d{1,2}[-/.]\d{1,2}[-/.](?:20)?\d{2}(?!\d)|\d{1,2}[- ]?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[- ,]*(?:20)?\d{2}(?!\d)`;

/** Parses the day-first dates Indian banks use. Returns null for impossible dates. */
export function parseBankDate(text: string): string | null {
  let day: number, month: number, year: number;
  const iso = /^(20\d{2})-(\d{2})-(\d{2})$/.exec(text.trim());
  const numeric = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/.exec(text.trim());
  if (iso) {
    [year, month, day] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  } else if (numeric) {
    [day, month, year] = [Number(numeric[1]), Number(numeric[2]), Number(numeric[3])];
  } else {
    const named = /^(\d{1,2})[- ]?([a-z]{3})[a-z]*[- ,]*(\d{2,4})$/i.exec(text.trim());
    if (!named) return null;
    [day, month, year] = [Number(named[1]), MONTHS.indexOf(named[2]!.toLowerCase()) + 1, Number(named[3])];
  }
  if (year < 100) year += 2000;
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  return d.toISOString().slice(0, 10);
}
