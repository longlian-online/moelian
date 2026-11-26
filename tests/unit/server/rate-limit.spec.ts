import { describe, expect, it } from 'vitest';

import { positiveRateLimitValue } from '#server/service/rate-limit';
import { rateLimitSource } from '#server/utils/rate-limit';

describe('rateLimitSource', () => {
  it('只信任配置中的代理，从右向左找到真实客户端', () => {
    expect(rateLimitSource('192.0.2.1', '192.0.2.2', '')).toBe('192.0.2.1');
    expect(
      rateLimitSource(
        '::ffff:192.0.2.10',
        '192.0.2.2, 192.0.2.1, 192.0.2.11',
        '192.0.2.10, 192.0.2.11',
      ),
    ).toBe('192.0.2.1');
  });

  it('规范化相同 IP 的不同写法', () => {
    expect(rateLimitSource('0:0:0:0:0:ffff:c000:0201', undefined, '')).toBe('192.0.2.1');
    expect(rateLimitSource('2001:0DB8:0:0:0:0:0:1', undefined, '')).toBe('2001:db8::1');
  });

  it('无法确认客户端时共用一份额度', () => {
    expect(rateLimitSource(undefined, '192.0.2.1', '192.0.2.10')).toBe('unknown');
    expect(rateLimitSource('192.0.2.10', '192.0.2.1, invalid', '192.0.2.10')).toBe('unknown');
    expect(rateLimitSource('192.0.2.10', '192.0.2.10', '192.0.2.10')).toBe('unknown');
  });
});

it('使用正整数配置，其他值回退到默认值', () => {
  expect(positiveRateLimitValue('12', 3)).toBe(12);
  expect(positiveRateLimitValue(10, 3)).toBe(10);
  for (const value of [undefined, null, '', '2.1', 'oops', '0', '-5', true, '2147483648']) {
    expect(positiveRateLimitValue(value, 3)).toBe(3);
  }
});
