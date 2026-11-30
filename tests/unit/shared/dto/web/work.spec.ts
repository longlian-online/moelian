import { describe, expect, test } from 'vitest';
import { ZodError } from 'zod';

import { PopularWorksReq, WorkListReq } from '#shared/dto/web/work';

const base = {
  page: 1,
  type: 'Manga',
};

describe('WorkListReq 标签匹配与跨类型搜索参数', () => {
  test('不传 type 时可以正常解析以支持漫画与小说混合搜索', () => {
    const result = WorkListReq.parse({ page: 1, key: ' 汉化组 ' });

    expect(result.type).toBeUndefined();
    expect(result.key).toBe('汉化组');
  });

  test('不传 tagMatchMode 时可以正常解析，并保持 undefined', () => {
    const result = WorkListReq.parse(base);

    expect(result.tagMatchMode).toBeUndefined();
  });

  test('传入 ANY 时可以正常解析', () => {
    const result = WorkListReq.parse({
      ...base,
      tagMatchMode: 'ANY',
    });

    expect(result.tagMatchMode).toBe('ANY');
  });

  test('传入非法匹配模式时解析失败', () => {
    expect(() =>
      WorkListReq.parse({
        ...base,
        tagMatchMode: 'UNKNOWN',
      }),
    ).toThrow(ZodError);
  });
});

describe('PopularWorksReq 热门榜单参数', () => {
  test('默认 limit 为 4，type 和 excludeId 可省略', () => {
    expect(PopularWorksReq.parse({})).toEqual({
      limit: 4,
      type: undefined,
      excludeId: undefined,
    });
  });

  test('支持指定内容类型、排除作品 ID 和条数上限', () => {
    expect(PopularWorksReq.parse({ type: 'Novel', excludeId: '12', limit: '8' })).toEqual({
      type: 'Novel',
      excludeId: 12,
      limit: 8,
    });
  });

  test.each([{ type: 'Audio' }, { excludeId: '0' }, { limit: '0' }, { limit: '21' }])(
    '拒绝非法参数：%o',
    (input) => {
      expect(() => PopularWorksReq.parse(input)).toThrow(ZodError);
    },
  );
});
