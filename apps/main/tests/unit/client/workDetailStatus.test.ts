import { ORPCError } from '@orpc/client';
import { describe, expect, it } from 'vitest';

import { PublicTagIdParamsSchema, PublicWorkIdParamsSchema } from '@moelian/contracts/public';
import { getWorkDetailStatus } from '~/utils/workDetailStatus';

describe('作品详情参数与错误分类', () => {
  it.each(['abc', '0', '-1', '1.5', '1e2', '2147483648', '9007199254740992'])(
    '拒绝无效 ID %s',
    (id) => {
      expect(PublicWorkIdParamsSchema.safeParse({ id }).success).toBe(false);
      expect(PublicTagIdParamsSchema.safeParse({ tagId: id }).success).toBe(false);
    },
  );
  it('把合法路由参数转换为整数', () => {
    expect(PublicWorkIdParamsSchema.parse({ id: '12' })).toEqual({ id: 12 });
    expect(PublicTagIdParamsSchema.parse({ tagId: '24' })).toEqual({ tagId: 24 });
  });
  it('数据不存在映射为 404，其余错误（含 409/500/断网）映射为 503', () => {
    expect(getWorkDetailStatus(false, new ORPCError('NOT_FOUND'), false)).toBe(404);
    expect(getWorkDetailStatus(false, new ORPCError('RESOURCE_NOT_READY'), false)).toBe(503);
    expect(getWorkDetailStatus(false, new ORPCError('INTERNAL_SERVER_ERROR'), false)).toBe(503);
    expect(getWorkDetailStatus(false, { statusCode: 404 }, false)).toBe(404);
    expect(getWorkDetailStatus(false, new Error('offline'), false)).toBe(503);
  });
  it('加载中和成功响应不进入错误页，缺失数据仍可重试', () => {
    expect(getWorkDetailStatus(false, null, true)).toBe(200);
    expect(getWorkDetailStatus(true, null, false)).toBe(200);
    expect(getWorkDetailStatus(false, null, false)).toBe(503);
  });
});
