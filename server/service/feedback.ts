import { createFeedback, listFeedback } from '#server/repository/feedback';
import { reserveRateLimit } from '#server/repository/rate-limit';
import type { PageResponse } from '#shared/dto';
import type { FeedbackListItem, FeedbackListQuery, FeedbackSubmitReq } from '#shared/dto/feedback';

export const submitFeedback = async (
  feedback: FeedbackSubmitReq,
  rateLimit: { sourceKey: string; windowSeconds: number; maxRequests: number },
) => {
  const retryAfter = await reserveRateLimit({ scope: 'feedback', ...rateLimit });
  if (retryAfter !== null) return { retryAfter };

  try {
    await createFeedback(feedback);
  } catch {
    // 数据库错误可能包含 Prisma 的写入参数，避免记录反馈和联系方式。
    throw new Error('意见反馈保存失败');
  }
  return { retryAfter: null };
};

export const getFeedbackList = async (
  query: FeedbackListQuery,
): Promise<PageResponse<FeedbackListItem>> => {
  const { list, total } = await listFeedback(query);
  return {
    total,
    list: list.map(({ id, content, contact, created_at }) => ({
      id,
      content,
      contact,
      createdAt: created_at.toISOString(),
    })),
  };
};
