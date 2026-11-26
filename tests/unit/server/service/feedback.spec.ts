import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createFeedback, listFeedback } from '#server/repository/feedback';
import { getFeedbackList, submitFeedback } from '#server/service/feedback';
import { Prisma } from '~~/generated/prisma/client';

vi.mock('#server/repository/feedback', () => ({
  createFeedback: vi.fn<typeof createFeedback>(),
  listFeedback: vi.fn<typeof listFeedback>(),
}));
const feedback = { content: '希望加入新的分类', contact: '123456' };

beforeEach(() => vi.resetAllMocks());

describe('submitFeedback', () => {
  it('保存反馈', async () => {
    await submitFeedback(feedback);
    expect(createFeedback).toHaveBeenCalledWith(feedback, undefined);
  });

  it('保存失败时只保留安全的 Prisma 错误码', async () => {
    const error = new Prisma.PrismaClientKnownRequestError(
      `${feedback.content} ${feedback.contact}`,
      {
        code: 'P2024',
        clientVersion: 'test',
      },
    );
    vi.mocked(createFeedback).mockRejectedValue(error);
    const result = submitFeedback(feedback);
    await expect(result).rejects.toHaveProperty('message', '意见反馈保存失败 (P2024)');
    await expect(result).rejects.not.toHaveProperty('cause');
  });
});

describe('getFeedbackList', () => {
  it('映射提交时间并保留未填写的联系方式', async () => {
    const createdAt = '2026-11-26T01:00:00.000Z';
    vi.mocked(listFeedback).mockResolvedValue({
      total: 4,
      list: [{ id: 3, content: feedback.content, contact: null, created_at: new Date(createdAt) }],
    });
    await expect(getFeedbackList({ page: 2, limit: 1 })).resolves.toEqual({
      total: 4,
      list: [{ id: 3, content: feedback.content, contact: null, createdAt }],
    });
  });
});
