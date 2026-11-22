import { describe, expect, it } from 'vitest';

import { TagSyncWorksReq } from '~/shared/dto/admin/tag';

describe('同步标签关联的入参校验', () => {
  it('接受字符串形式的作品 ID 和布尔绑定状态', () => {
    expect(
      TagSyncWorksReq.parse({
        bindings: [
          { workId: '12', bound: true },
          { workId: 8, bound: false },
        ],
      }),
    ).toEqual({
      bindings: [
        { workId: 12, bound: true },
        { workId: 8, bound: false },
      ],
    });
  });

  it('拒绝空列表', () => {
    expect(TagSyncWorksReq.safeParse({ bindings: [] }).success).toBe(false);
  });

  it.each([[0], [-1], [1.5], ['abc']])('拒绝无效作品 ID %j', (workId) => {
    expect(TagSyncWorksReq.safeParse({ bindings: [{ workId, bound: true }] }).success).toBe(false);
  });

  it('拒绝缺少绑定状态的条目', () => {
    expect(TagSyncWorksReq.safeParse({ bindings: [{ workId: 1 }] }).success).toBe(false);
  });

  it('拒绝超过上限的条目数量', () => {
    const bindings = Array.from({ length: 501 }, (_, index) => ({
      workId: index + 1,
      bound: true,
    }));
    expect(TagSyncWorksReq.safeParse({ bindings }).success).toBe(false);
  });
});
