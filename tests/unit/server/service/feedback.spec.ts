import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createFeedback, listFeedback } from '#server/repository/feedback';
import { reserveRateLimit } from '#server/repository/rate-limit';
import { getFeedbackList, submitFeedback } from '#server/service/feedback';
import { Prisma } from '~~/generated/prisma/client';

vi.mock('#server/repository/feedback', () => ({
  createFeedback: vi.fn<typeof createFeedback>(),
  listFeedback: vi.fn<typeof listFeedback>(),
}));
vi.mock('#server/repository/rate-limit', () => ({
  reserveRateLimit: vi.fn<typeof reserveRateLimit>(),
}));

const feedback = { content: '希望加入新的分类', contact: '123456' };
const limit = { sourceKey: '192.0.2.1', windowSeconds: 600, maxRequests: 3 };

beforeEach(() => vi.resetAllMocks());

describe('submitFeedback', () => {
  it('保存通过限流的反馈', async () => {
    vi.mocked(reserveRateLimit).mockResolvedValue(null);
    await expect(submitFeedback(feedback, limit)).resolves.toEqual({ retryAfter: null });
    expect(reserveRateLimit).toHaveBeenCalledWith({ scope: 'feedback', ...limit });
    expect(createFeedback).toHaveBeenCalledWith(feedback);
  });

  it('拒绝超限请求且不保存', async () => {
    vi.mocked(reserveRateLimit).mockResolvedValue(57);
    await expect(submitFeedback(feedback, limit)).resolves.toEqual({ retryAfter: 57 });
    expect(createFeedback).not.toHaveBeenCalled();
  });

  it('保存失败时仍消耗本次额度，并只保留安全的 Prisma 错误码', async () => {
    vi.mocked(reserveRateLimit).mockResolvedValue(null);
    const error = new Prisma.PrismaClientKnownRequestError(
      `${feedback.content} ${feedback.contact}`,
      {
        code: 'P2024',
        clientVersion: 'test',
      },
    );
    vi.mocked(createFeedback).mockRejectedValue(error);
    const result = submitFeedback(feedback, limit);
    await expect(result).rejects.toHaveProperty('message', '意见反馈保存失败 (P2024)');
    await expect(result).rejects.not.toHaveProperty('cause');
    expect(reserveRateLimit).toHaveBeenCalledTimes(1);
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
