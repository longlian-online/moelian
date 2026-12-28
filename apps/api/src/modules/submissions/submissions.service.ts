import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { ChaptersService } from '#modules/chapters/chapters.service.ts';
import { WorkSubmissionService } from '#modules/works/work-submission.service.ts';
import { WorksService } from '#modules/works/works.service.ts';
import type { SubmissionCreateBody, SubmissionEditBody } from '@moelian/contracts/user';
import { PublishStatus } from '@moelian/db';
import type { DbClient } from '@moelian/db';

import { assertSubmission, hasChanges, runReaderTransaction } from './submissions.helper.ts';

@Injectable()
export class SubmissionsService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    private readonly works: WorksService,
    private readonly chapters: ChaptersService,
    private readonly entries: WorkSubmissionService,
  ) {}

  createWork(userId: number, body: SubmissionCreateBody) {
    return runReaderTransaction(this.db, userId, (tx) =>
      this.works.createSubmittedWork(tx, body, userId),
    );
  }

  editWork(userId: number, workId: number, body: SubmissionEditBody) {
    return runReaderTransaction(this.db, userId, async (tx) => {
      const work = await this.entries.lockEditableInTx(tx, userId, workId);
      if (body.contentType !== work.content_type) {
        const chapterCount = await tx.chapter.count({
          where: { work_id: workId, deleted_at: null },
        });
        assertSubmission(chapterCount === 0, '已有章节后不能更改作品类型');
      }
      await this.entries.editInTx(tx, work, body);
      return { id: work.id };
    });
  }

  submitWork(userId: number, workId: number) {
    return runReaderTransaction(this.db, userId, async (tx) => {
      const work = await this.entries.lockEditableInTx(tx, userId, workId);
      const chapters = await tx.chapter.findMany({
        where: { work_id: workId, deleted_at: null },
        select: { product_id: true, pending_product_id: true, status: true },
      });
      const hasChapter = chapters.some(
        (chapter) => chapter.product_id !== null || chapter.pending_product_id !== null,
      );
      assertSubmission(hasChapter, '请先上传章节');
      assertSubmission(
        work.status === PublishStatus.Draft || hasChanges(work, chapters),
        '没有待审核的变更',
      );
      // 行锁内保证时间戳严格递增，即使同一毫秒撤回重投也能区分版本。
      const submittedAt = new Date(Math.max(Date.now(), (work.submitted_at?.getTime() ?? 0) + 1));
      await this.entries.submitInTx(tx, workId, submittedAt);
      return { id: workId };
    });
  }

  withdrawWork(userId: number, workId: number) {
    return runReaderTransaction(this.db, userId, async (tx) => {
      const result = await this.entries.withdrawInTx(tx, workId, userId);
      assertSubmission(result.count);
      return { id: workId };
    });
  }

  removeChapter(userId: number, chapterId: number) {
    return runReaderTransaction(this.db, userId, (tx) =>
      this.chapters.removeSubmissionChapterInTx(tx, userId, chapterId),
    );
  }
}
