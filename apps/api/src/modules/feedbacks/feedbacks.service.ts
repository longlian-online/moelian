import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import type { AdminFeedbackListOutput, AdminFeedbackListQuery } from '@moelian/contracts/admin';
import type { PublicFeedbackSubmitBody } from '@moelian/contracts/public';
import type { DbClient, Prisma } from '@moelian/db';
import { containsFilter, isPrismaKnownRequestError } from '@moelian/db';

import { FEEDBACK_LIST_SELECT, FeedbacksMapper } from './feedbacks.mapper.ts';

const PRISMA_ERROR_CODE_PATTERN = /^P\d{4}$/;

@Injectable()
export class FeedbacksService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    private readonly mapper: FeedbacksMapper,
  ) {}

  async submit(input: PublicFeedbackSubmitBody): Promise<void> {
    try {
      await this.db.feedback.create({
        data: {
          content: input.content,
          contact: input.contact,
        },
        select: { id: true },
      });
    } catch (error: unknown) {
      const code = isPrismaKnownRequestError(error) ? error.code : undefined;
      const detail = code && PRISMA_ERROR_CODE_PATTERN.test(code) ? ` (${code})` : '';
      // oxlint-disable-next-line eslint/preserve-caught-error -- 故意丢弃原始 Prisma cause，防止反馈正文与联系方式泄漏进服务端日志
      throw new Error(`意见反馈保存失败${detail}`);
    }
  }

  async list(query: AdminFeedbackListQuery): Promise<AdminFeedbackListOutput> {
    const where: Prisma.FeedbackWhereInput = {};
    const qFilter = containsFilter(query.q, 'insensitive');
    if (qFilter) {
      where.OR = [{ content: qFilter }, { contact: qFilter }];
    }
    if (query.hasContact === true) {
      where.contact = { not: null };
    } else if (query.hasContact === false) {
      where.contact = null;
    }

    const skip = (query.page - 1) * query.limit;
    const [total, items] = await this.db.$transaction([
      this.db.feedback.count({ where }),
      this.db.feedback.findMany({
        where,
        skip,
        take: query.limit,
        orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
        select: FEEDBACK_LIST_SELECT,
      }),
    ]);
    return this.mapper.toAdminListOutput(items, total);
  }
}
