import {
	NOVEL_FONT_SIZE_COOKIE_KEY,
	DEFAULT_NOVEL_FONT_SIZE,
	buildFontSizeSteps,
	normalizeFontSize,
} from '~/utils/readerFontSize';

// 小说正文字号设置，用 cookie 持久化。
export function useReaderFontSize() {
	const fontSize = useCookie<number>(NOVEL_FONT_SIZE_COOKIE_KEY, {
		maxAge: 60 * 60 * 24 * 365,
		default: () => DEFAULT_NOVEL_FONT_SIZE,
	});

	const steps = buildFontSizeSteps();
	const min = steps[0] ?? DEFAULT_NOVEL_FONT_SIZE;
	const max = steps.at(-1) ?? DEFAULT_NOVEL_FONT_SIZE;
	const stepSize = steps.length > 1 ? (steps[1] ?? min) - min : 1;

	const current = computed(() => normalizeFontSize(fontSize.value));
	const canIncrease = computed(() => current.value < max);
	const canDecrease = computed(() => current.value > min);

	const setFontSize = (value: unknown) => {
		fontSize.value = normalizeFontSize(value);
	};

	const stepBy = (direction: 1 | -1) => {
		const index = steps.indexOf(current.value);
		const next = steps[index + direction];
		if (next !== undefined) setFontSize(next);
	};

	return {
		current,
		steps,
		min,
		max,
		stepSize,
		canIncrease,
		canDecrease,
		setFontSize,
		increase: () => stepBy(1),
		decrease: () => stepBy(-1),
	};
}