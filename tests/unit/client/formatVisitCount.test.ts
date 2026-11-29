import { expect, test } from 'vitest';

import { formatVisitCount } from '~/utils/formatVisitCount';

test.each([
  [999, '999'],
  [1000, '1.00k'],
  [9994, '9.99k'],
  [9995, '10.0k'],
  [15651, '15.7k'],
  [99950, '100k'],
  [999500, '1.0m'],
  [999950000, '1.0b'],
])('访问次数 %i 按 Umami 的规则显示为 %s', (count, expected) => {
  expect(formatVisitCount(count)).toBe(expected);
});
