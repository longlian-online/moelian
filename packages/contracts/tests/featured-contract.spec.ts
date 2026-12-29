import { describe, expect, it } from 'vitest';

import { AdminFeaturedUpdateBodySchema } from '../src/admin/index.ts';
import { FEATURED_MAX_ITEMS } from '../src/common/index.ts';

describe('featured contracts', () => {
  it('重复作品校验错误路径为 ["items"] 而非嵌套 ["items", "items"]', () => {
    const result = AdminFeaturedUpdateBodySchema.safeParse({
      items: [
        { workId: 101, headline: '第一条', curatorAdminId: null },
        { workId: 101, headline: '重复作品', curatorAdminId: null },
      ],
      note: '测试重复',
    });

    expect(result.success).toBe(false);
    if (result.success) {
      throw new Error('预期重复作品校验失败');
    }
    expect(result.error.issues[0]?.path).toEqual(['items']);
    expect(result.error.issues[0]?.message).toBe('精选列表中不能包含重复作品');
  });

  it('限制最多配置 FEATURED_MAX_ITEMS 部作品并默认裁剪 note', () => {
    const valid = AdminFeaturedUpdateBodySchema.parse({
      items: [{ workId: 1, headline: '  推荐语  ', curatorAdminId: null }],
      note: '  首页更新  ',
    });
    expect(valid.items[0]?.headline).toBe('推荐语');
    expect(valid.note).toBe('首页更新');

    const overflow = AdminFeaturedUpdateBodySchema.safeParse({
      items: Array.from({ length: FEATURED_MAX_ITEMS + 1 }, (_, index) => ({
        workId: index + 1,
        headline: '',
        curatorAdminId: null,
      })),
    });
    expect(overflow.success).toBe(false);
  });
});
