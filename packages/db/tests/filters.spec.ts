import { describe, expect, test } from 'vitest';

import { containsFilter, notFilter } from '../src/filters.ts';

describe('Prisma 过滤辅助函数', () => {
  test('containsFilter 在 undefined 或空字符串时返回 undefined，否则包装 contains', () => {
    expect(containsFilter(undefined)).toBeUndefined();
    expect(containsFilter('')).toBeUndefined();
    expect(containsFilter(' ')).toEqual({ contains: ' ' });
    expect(containsFilter('moelian')).toEqual({ contains: 'moelian' });
    expect(containsFilter('moelian', 'insensitive')).toEqual({
      contains: 'moelian',
      mode: 'insensitive',
    });
    expect(containsFilter('', 'insensitive')).toBeUndefined();
  });

  test('notFilter 仅在 undefined 时返回 undefined，保留假值语义', () => {
    expect(notFilter(undefined)).toBeUndefined();
    expect(notFilter(0)).toEqual({ not: 0 });
    expect(notFilter('')).toEqual({ not: '' });
    expect(notFilter(null)).toEqual({ not: null });
    expect(notFilter(42)).toEqual({ not: 42 });
    expect(notFilter('session-1')).toEqual({ not: 'session-1' });
  });
});
