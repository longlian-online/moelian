export const HOUR_MS = 60 * 60 * 1000;
export const DAY_MS = 24 * HOUR_MS;

export const formatBeijingDate = (date: Date): string =>
  new Date(date.getTime() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);

export const beijingDayStart = (day: string): Date => new Date(`${day}T00:00:00+08:00`);
