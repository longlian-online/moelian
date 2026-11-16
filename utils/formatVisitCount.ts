export function formatVisitCount(value = 0): string {
	const count = Math.max(0, Math.floor(value));
	return count < 10000
		? String(count)
		: `${Number((count / 1000).toFixed(1))}k`;
}
