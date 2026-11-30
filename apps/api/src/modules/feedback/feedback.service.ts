import { Injectable } from '@nestjs/common';

import type { AdminFeedbackListOutput, AdminFeedbackListQuery } from '@moelian/contracts/admin';
import type { PublicFeedbackSubmitBody } from '@moelian/contracts/public';
import { Prisma as PrismaNamespace } from '@moelian/db';

import { AppDomainError } from '../../infra/orpc/domain-error.ts';
import { FeedbackMapper } from './feedback.mapper.ts';
import { FeedbackRepository } from './feedback.repository.ts';

const PRISMA_ERROR_CODE_PATTERN = /^P\d{4}$/;

@Injectable()
export class FeedbackService {
  constructor(
    private readonly repository: FeedbackRepository,
    private readonly mapper: FeedbackMapper,
  ) {}

  async submit(input: PublicFeedbackSubmitBody): Promise<void> {
    try {
      await this.repository.create(input);
    } catch (error: unknown) {
      // 原始异常可能包含写入参数（反馈正文与联系方式），仅保留 Prisma 安全错误码用于排查。
      const code =
        error instanceof PrismaNamespace.PrismaClientKnownRequestError ? error.code : undefined;
      const detail = code && PRISMA_ERROR_CODE_PATTERN.test(code) ? ` (${code})` : '';
      throw new AppDomainError('INTERNAL_SERVER_ERROR', `意见反馈保存失败${detail}`);
    }
  }

  async list(query: AdminFeedbackListQuery): Promise<AdminFeedbackListOutput> {
    const { items, total } = await this.repository.list(query.page, query.limit);
    return this.mapper.toAdminListOutput(items, total);
  }
}
