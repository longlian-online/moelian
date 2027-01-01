import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import type { AdminFeedbackListOutput, AdminFeedbackListQuery } from '@moelian/contracts/admin';
import type { PublicFeedbackSubmitBody } from '@moelian/contracts/public';
import type { DbClient } from '@moelian/db';
import { countRows, getDbErrorCode, or, toContainsIlikePattern } from '@moelian/db';

import { FEEDBACK_LIST_FIELDS, FeedbacksMapper } from './feedbacks.mapper.ts';

const SAFE_DB_ERROR_CODE_PATTERN = /^(?:[0-9A-Z]{5}|[A-Z]+\.[A-Z0-9_]+)$/;

@Injectable()
export class FeedbacksService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    private readonly mapper: FeedbacksMapper,
  ) {}

  async submit(input: PublicFeedbackSubmitBody): Promise<void> {
    try {
      await this.db.orm.public.Feedback.select('id').create({
        content: input.content,
        contact: input.contact ?? null,
      });
    } catch (error: unknown) {
      const code = getDbErrorCode(error);
      const detail = code && SAFE_DB_ERROR_CODE_PATTERN.test(code) ? ` (${code})` : '';
      // oxlint-disable-next-line eslint/preserve-caught-error -- 故意丢弃原始数据库 cause，防止反馈正文与联系方式泄漏进服务端日志
      throw new Error(`意见反馈保存失败${detail}`);
    }
  }

  async list(query: AdminFeedbackListQuery): Promise<AdminFeedbackListOutput> {
    const keywordPattern =
      query.q !== undefined && query.q.length > 0 ? toContainsIlikePattern(query.q) : undefined;
    const skip = (query.page - 1) * query.limit;

    const [total, items] = await this.db.transaction(async (tx) => {
      const filtered = tx.orm.public.Feedback.with((q) =>
        keywordPattern !== undefined
          ? q.where((f) => or(f.content.ilike(keywordPattern), f.contact.ilike(keywordPattern)))
          : undefined,
      ).with((q) => {
        if (query.hasContact === true) {
          return q.where((f) => f.contact.isNotNull());
        }
        if (query.hasContact === false) {
          return q.where((f) => f.contact.isNull());
        }
        return undefined;
      });

      const count = await countRows(filtered);
      const rows = await filtered
        .select(...FEEDBACK_LIST_FIELDS)
        .orderBy([(f) => f.created_at.desc(), (f) => f.id.desc()])
        .offset(skip)
        .limit(query.limit)
        .all();
      return [count, rows] as const;
    });
    return this.mapper.toAdminListOutput(items, total);
  }
}
