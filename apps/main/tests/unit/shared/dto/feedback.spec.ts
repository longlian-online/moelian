import { describe, expect, it } from 'vitest';

import { FeedbackListQuery, FeedbackSubmitReq } from '#shared/dto/feedback';

describe('FeedbackSubmitReq', () => {
  it('去除首尾空白，允许省略联系方式或填写 QQ 号', () => {
    expect(FeedbackSubmitReq.parse({ content: '  一二三四五  ', contact: ' 123456 ' })).toEqual({
      content: '一二三四五',
      contact: '123456',
    });
    expect(
      FeedbackSubmitReq.parse({ content: '一二三四五', contact: '  ' }).contact,
    ).toBeUndefined();
    expect(FeedbackSubmitReq.parse({ content: '一二三四五' }).contact).toBeUndefined();
  });

  it('按字符校验，允许最短和最长合法意见', () => {
    expect(FeedbackSubmitReq.safeParse({ content: '🐱'.repeat(5) }).success).toBe(true);
    expect(
      FeedbackSubmitReq.safeParse({ content: '猫'.repeat(1000), contact: '1'.repeat(50) }).success,
    ).toBe(true);
  });

  it.each([
    { content: '   ' },
    { content: '一二三四 ' },
    { content: '猫'.repeat(1001) },
    { content: '一二三四五', contact: '1'.repeat(51) },
    { content: '一二三四五\0' },
  ])('拒绝不合规的输入 %#', (body) => {
    expect(FeedbackSubmitReq.safeParse(body).success).toBe(false);
  });
});

describe('FeedbackListQuery', () => {
  it('接受整数分页参数并提供默认值', () => {
    expect(FeedbackListQuery.parse({ page: '2', limit: '5' })).toEqual({ page: 2, limit: 5 });
    expect(FeedbackListQuery.parse({})).toEqual({ page: 1, limit: 20 });
    expect(FeedbackListQuery.safeParse({ page: '1.5' }).success).toBe(false);
    expect(FeedbackListQuery.safeParse({ limit: '101' }).success).toBe(false);
  });
});
