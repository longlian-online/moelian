import { createFeedback, listFeedback } from '#server/repository/feedback';
import { reserveRateLimit } from '#server/repository/rate-limit';
import type { PageResponse } from '#shared/dto';
import type { FeedbackListItem, FeedbackListQuery, FeedbackSubmitReq } from '#shared/dto/feedback';
import { Prisma } from '~~/generated/prisma/client';

const PRISMA_ERROR_CODE = /^P\d{4}$/;

export const submitFeedback = async (
  feedback: FeedbackSubmitReq,
  rateLimit: { sourceKey: string; windowSeconds: number; maxRequests: number },
) => {
  const retryAfter = await reserveRateLimit({ scope: 'feedback', ...rateLimit });
  if (retryAfter !== null) return { retryAfter };

  try {
    await createFeedback(feedback);
  } catch (error) {
    // 原始异常可能包含写入参数，只保留 Prisma 错误码用于排查。
    const code = error instanceof Prisma.PrismaClientKnownRequestError ? error.code : undefined;
    const detail = code && PRISMA_ERROR_CODE.test(code) ? ` (${code})` : '';
    // oxlint-disable-next-line eslint/preserve-caught-error -- 原始异常可能含反馈正文和联系方式。
    throw new Error(`意见反馈保存失败${detail}`);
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
