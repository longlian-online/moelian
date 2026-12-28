import { Injectable } from '@nestjs/common';

import { AppError } from '#infra/errors/app-error.ts';
import type { AdminSubmissionReviewBody } from '@moelian/contracts/admin';
import { WorkEntrySchema } from '@moelian/contracts/common';
import type { SubmissionEditBody } from '@moelian/contracts/user';
import { isUniqueConstraintError, Prisma, PublishStatus } from '@moelian/db';
import type { DbTransactionClient, Work } from '@moelian/db';

import { WORK_INCLUDE } from './works.repository.ts';
import type { WorkWithCoverAndTags } from './works.repository.ts';
import { WorksService } from './works.service.ts';

type SubmissionModeration =
  | { action: 'takeDown'; id: number; reason: string }
  | { action: 'unlock'; id: number }
  | { action: 'takeDown'; id: number; userId: number };

@Injectable()
export class WorkSubmissionService {
  constructor(private readonly works: WorksService) {}

  async lockEditableInTx(tx: DbTransactionClient, userId: number, workId: number) {
    await this.works.lockWorkInTx(workId, tx);
    const work = await tx.work.findFirst({
      where: { id: workId, submitter_id: userId, blocked: false, deleted_at: null },
      include: WORK_INCLUDE,
    });
    if (!work) throw new AppError('BAD_REQUEST', '作品已被限制或不存在');
    if (work.review_state !== 'Editing') throw new AppError('BAD_REQUEST', '作品已送审');
    return work;
  }

  async editInTx(tx: DbTransactionClient, work: WorkWithCoverAndTags, body: SubmissionEditBody) {
    await this.works.assertWorkTitleAvailableInTx(tx, body.title, work.id);
    await this.works.assertValidWorkTagsInTx(tx, body.tagIds);
    const entry = WorkEntrySchema.parse(body);
    try {
      if (work.published_at !== null) {
        const sameEntry =
          entry.title === work.title &&
          entry.author === work.author &&
          entry.description === work.description &&
          entry.group === work.group &&
          entry.lengthType === work.length_type &&
          entry.contentType === work.content_type &&
          entry.serialStatus === work.serial_status &&
          entry.tagIds.length === work.workTags.length &&
          work.workTags.every(({ tag }) => entry.tagIds.includes(tag.id));
        await tx.work.update({
          where: { id: work.id },
          data: { pending_entry: sameEntry ? Prisma.DbNull : entry, review_reason: null },
        });
      } else {
        await this.works.updateDetailsInTx(tx, work, { ...entry, coverId: work.cover_id });
        if (work.review_reason !== null)
          await tx.work.update({ where: { id: work.id }, data: { review_reason: null } });
      }
    } catch (error: unknown) {
      if (isUniqueConstraintError(error)) {
        throw new AppError('WORK_TITLE_CONFLICT', undefined, { cause: error });
      }
      throw error;
    }
  }

  bindCoverInTx(tx: DbTransactionClient, work: Pick<Work, 'id' | 'published_at'>, coverId: number) {
    return tx.work.update({
      where: { id: work.id },
      data: work.published_at ? { pending_cover_id: coverId } : { cover_id: coverId },
    });
  }

  submitInTx(tx: DbTransactionClient, workId: number, submittedAt: Date) {
    return tx.work.update({
      where: { id: workId },
      data: { review_state: 'Pending', submitted_at: submittedAt, review_reason: null },
    });
  }

  withdrawInTx(tx: DbTransactionClient, workId: number, userId: number) {
    return tx.work.updateMany({
      where: { id: workId, submitter_id: userId, review_state: 'Pending', deleted_at: null },
      data: { review_state: 'Editing' },
    });
  }

  recordReviewInTx(
    tx: DbTransactionClient,
    work: Pick<Work, 'id' | 'published_at'>,
    adminId: number,
    body: AdminSubmissionReviewBody,
    now: Date,
    publishedNewChapter: boolean,
  ) {
    const data: Prisma.WorkUncheckedUpdateInput = {
      review_state: 'Editing',
      review_reason: body.approve ? null : body.reason,
      reviewed_at: now,
      reviewer_id: adminId,
    };
    if (body.approve) {
      data.status = PublishStatus.Published;
      data.published_at = work.published_at ?? now;
      data.last_chapter_published_at = publishedNewChapter ? now : undefined;
      data.taken_down_at = null;
      data.takedown_reason = null;
    }
    return tx.work.update({
      where: { id: work.id },
      data,
    });
  }

  async moderateInTx(tx: DbTransactionClient, command: SubmissionModeration) {
    const byAuthor = 'userId' in command;
    const where: Prisma.WorkWhereInput = {
      id: command.id,
      deleted_at: null,
      submitter_id: byAuthor ? command.userId : { not: null },
    };
    if (byAuthor) where.status = 'Published';
    else if (command.action === 'unlock') where.blocked = true;
    else where.OR = [{ status: 'Published' }, { blocked: false }];
    const result = await tx.work.updateMany({
      where,
      data:
        command.action === 'unlock'
          ? { blocked: false }
          : {
              status: 'Draft',
              taken_down_at: new Date(),
              blocked: !byAuthor,
              takedown_reason: byAuthor ? '作者主动下架' : command.reason,
            },
    });
    if (!result.count) throw new AppError('BAD_REQUEST', '状态已变更，请刷新后重试');
    if (command.action === 'takeDown')
      await tx.work.updateMany({
        where: { id: command.id, review_state: 'Pending' },
        data: { review_state: 'Editing', review_reason: '作品已下架' },
      });
  }
}
