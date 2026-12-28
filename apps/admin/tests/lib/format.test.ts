import { describe, expect, it } from 'vitest';

import { formatByteSize, formatChartAxisCount } from '@/lib/format';

describe('formatChartAxisCount', () => {
  it('处理非有限值、负数与 9999 / 10000 / 12345 边界值', () => {
    expect(formatChartAxisCount(Number.NaN)).toBe('0');
    expect(formatChartAxisCount(Number.POSITIVE_INFINITY)).toBe('0');
    expect(formatChartAxisCount(-42)).toBe('0');
    expect(formatChartAxisCount(0)).toBe('0');
    expect(formatChartAxisCount(999)).toBe('999');
    expect(formatChartAxisCount(3_500)).toBe('3,500');
    expect(formatChartAxisCount(9_999)).toBe('9,999');
    expect(formatChartAxisCount(10_000)).toBe('1万');
    expect(formatChartAxisCount(10_500)).toBe('1.1万');
    expect(formatChartAxisCount(12_345)).toBe('1.2万');
    expect(formatChartAxisCount(14_000)).toBe('1.4万');
    expect(formatChartAxisCount(20_000)).toBe('2万');
  });

  it('高量级按万与亿进位，避免出现 10000万 或多余 .0 尾缀', () => {
    expect(formatChartAxisCount(999_950)).toBe('100万');
    expect(formatChartAxisCount(1_000_000)).toBe('100万');
    expect(formatChartAxisCount(1_234_567)).toBe('123万');
    expect(formatChartAxisCount(99_994_999)).toBe('9999万');
    expect(formatChartAxisCount(99_995_000)).toBe('1亿');
    expect(formatChartAxisCount(100_000_000)).toBe('1亿');
    expect(formatChartAxisCount(125_000_000)).toBe('1.3亿');
    expect(formatChartAxisCount(12_300_000_000)).toBe('123亿');
  });
});

describe('formatByteSize', () => {
  it('格式化字节容量并处理零值与非法值', () => {
    expect(formatByteSize(0)).toBe('0 B');
    expect(formatByteSize(Number.NaN)).toBe('0 B');
    expect(formatByteSize(512)).toBe('512 B');
    expect(formatByteSize(1536)).toBe('1.5 KB');
    expect(formatByteSize(150 * 1024)).toBe('150 KB');
  });
});
