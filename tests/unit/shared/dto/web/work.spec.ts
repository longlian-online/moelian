import { describe, expect, test } from 'vitest';
import { ZodError } from 'zod';

import { WorkListReq } from '~/shared/dto/web/work';

const base = {
  page: 1,
  type: 'Manga',
};

describe('WorkListReq 标签匹配参数', () => {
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
