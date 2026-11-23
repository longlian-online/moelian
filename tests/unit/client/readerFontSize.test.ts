import { describe, expect, it } from 'vitest';
import {
	DEFAULT_NOVEL_FONT_SIZE,
	NOVEL_FONT_SIZE_RANGE,
	buildFontSizeSteps,
	normalizeFontSize,
} from '~/utils/readerFontSize';

describe('字号档位', () => {
	it('默认区间派生五档 16/19/22/25/28', () => {
		expect(buildFontSizeSteps()).toEqual([16, 19, 22, 25, 28]);
		expect(NOVEL_FONT_SIZE_RANGE).toEqual({ min: 16, max: 28, step: 3 });
	});

	it('区间不能整除时也不越过上界', () => {
		expect(buildFontSizeSteps({ min: 16, max: 27, step: 3 })).toEqual([16, 19, 22, 25]);
		expect(buildFontSizeSteps({ min: 16, max: 28, step: 4 })).toEqual([16, 20, 24, 28]);
	});

	it('非法区间退化为单档而不是崩溃', () => {
		expect(buildFontSizeSteps({ min: 20, max: 10, step: 3 })).toEqual([20]);
		expect(buildFontSizeSteps({ min: 20, max: 30, step: 0 })).toEqual([20]);
	});
});

describe('字号归一化', () => {
	it('合法档位原样返回', () => {
		expect(normalizeFontSize(16)).toBe(16);
		expect(normalizeFontSize(25)).toBe(25);
		expect(normalizeFontSize(28)).toBe(28);
	});

	it('cookie 解码出的字符串数字可以识别', () => {
		expect(normalizeFontSize('19')).toBe(19);
		expect(normalizeFontSize(' 22 ')).toBe(22);
	});

	it('非档位值吸附到最近档位', () => {
		expect(normalizeFontSize(18)).toBe(19);
		expect(normalizeFontSize(17)).toBe(16);
		expect(normalizeFontSize(19.4)).toBe(19);
		expect(normalizeFontSize(26.5)).toBe(28);
	});

	it('越界值收敛到区间两端', () => {
		expect(normalizeFontSize(99)).toBe(28);
		expect(normalizeFontSize(0)).toBe(16);
		expect(normalizeFontSize(-5)).toBe(16);
	});

	it('无法解析的值回退默认字号', () => {
		expect(normalizeFontSize('abc')).toBe(DEFAULT_NOVEL_FONT_SIZE);
		expect(normalizeFontSize('')).toBe(DEFAULT_NOVEL_FONT_SIZE);
		expect(normalizeFontSize(null)).toBe(DEFAULT_NOVEL_FONT_SIZE);
		expect(normalizeFontSize(undefined)).toBe(DEFAULT_NOVEL_FONT_SIZE);
		expect(normalizeFontSize(Number.NaN)).toBe(DEFAULT_NOVEL_FONT_SIZE);
	});

	it('调整区间后存量值仍落在新档位上', () => {
		const next = { min: 18, max: 32, step: 4 };
		expect(normalizeFontSize(25, next)).toBe(26);
		expect(normalizeFontSize(10, next)).toBe(18);
		expect(normalizeFontSize(100, next)).toBe(30);
	});

	it('默认字号在默认区间内且有对应档位', () => {
		expect(buildFontSizeSteps()).toContain(DEFAULT_NOVEL_FONT_SIZE);
	});
});