import { describe, expect, it } from 'vitest';

import { friendLinks } from '~/utils/friendLinks';
import { formatCopyrightYearRange, siteMeta } from '~/utils/siteMeta';

const HTTP_URL_PATTERN = /^https?:\/\//;

describe('formatCopyrightYearRange', () => {
  it('创站当年及更早年份仅展示创站年份', () => {
    expect(siteMeta.foundedYear).toBe(2025);
    expect(formatCopyrightYearRange(2025)).toBe('2025');
    expect(formatCopyrightYearRange(2024)).toBe('2025');
  });

  it('晚于创站年份时展示起止年份区间', () => {
    expect(formatCopyrightYearRange(2026)).toBe('2025-2026');
    expect(formatCopyrightYearRange(2030, 2025)).toBe('2025-2030');
  });
});

describe('friendLinks 静态友链配置', () => {
  it('包含首批友链 YuriPond 游粼池 且配置格式合法', () => {
    expect(friendLinks.length).toBeGreaterThan(0);
    for (const item of friendLinks) {
      expect(item.id.trim().length).toBeGreaterThan(0);
      expect(item.name.trim().length).toBeGreaterThan(0);
      expect(item.url).toMatch(HTTP_URL_PATTERN);
    }

    expect(friendLinks).toContainEqual({
      id: 'yuripond',
      name: 'YuriPond 游粼池',
      url: 'https://yuripond.com/',
      description: '百合游戏信息聚合数据库',
    });
  });
});
