// 小说正文字号的可选档位。
export const NOVEL_FONT_SIZE_RANGE = { min: 16, max: 28, step: 3 } as const;

// 默认字号，与升级前的正文观感一致。
export const DEFAULT_NOVEL_FONT_SIZE = 16;

export const NOVEL_FONT_SIZE_COOKIE_KEY = 'reader-font-size';

export interface FontSizeRange {
	min: number;
	max: number;
	step: number;
}

// 由区间派生出全部合法档位。
export function buildFontSizeSteps(range: FontSizeRange = NOVEL_FONT_SIZE_RANGE): number[] {
	const { min, max, step } = range;
	if (step <= 0 || max < min) return [min];
	const steps: number[] = [];
	for (let size = min; size <= max; size += step) steps.push(size);
	return steps;
}

// 把任意来源的值归一为区间内的合法档位。
export function normalizeFontSize(
	value: unknown,
	range: FontSizeRange = NOVEL_FONT_SIZE_RANGE,
): number {
	const steps = buildFontSizeSteps(range);
	const fallback = Math.min(Math.max(DEFAULT_NOVEL_FONT_SIZE, range.min), steps.at(-1) ?? range.min);
	if (value === null || value === undefined || value === '') return fallback;

	const parsed = typeof value === 'number' ? value : Number(String(value).trim());
	if (!Number.isFinite(parsed)) return fallback;

	const clamped = Math.min(Math.max(parsed, range.min), steps.at(-1) ?? range.min);
	return steps.reduce((nearest, step) =>
		Math.abs(step - clamped) <= Math.abs(nearest - clamped) ? step : nearest,
	);
}