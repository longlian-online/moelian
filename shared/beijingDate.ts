export const DAY_MS = 24 * 60 * 60 * 1000;

export function formatBeijingDate(date: Date): string {
	return new Date(date.getTime() + 8 * 60 * 60 * 1000)
		.toISOString()
		.slice(0, 10);
}

export function beijingDayStart(day: string): Date {
	return new Date(`${day}T00:00:00+08:00`);
}
