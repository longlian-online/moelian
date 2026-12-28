import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { ChaptersService } from '#modules/chapters/chapters.service.ts';
import { UsersService } from '#modules/users/users.service.ts';
import { WorkSubmissionService } from '#modules/works/work-submission.service.ts';
import { WorksService } from '#modules/works/works.service.ts';
import type { AdminSubmissionReviewBody } from '@moelian/contracts/admin';
import type { DbClient } from '@moelian/db';

import { assertSubmission, runReaderTransaction } from './submissions.helper.ts';

@Injectable()
export class SubmissionReviewService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    private readonly works: WorksService,
    private readonly chapters: ChaptersService,
    private readonly entries: WorkSubmissionService,
    private readonly users: UsersService,
  ) {}

  takeDownOwnWork(userId: number, workId: number) {
    return runReaderTransaction(this.db, userId, async (tx) => {
      await this.entries.moderateInTx(tx, { id: workId, action: 'takeDown', userId });
    });
  }

  async grantAccess(userId: number, enabled: boolean): Promise<void> {
    await this.db.$transaction((tx) => this.users.setSubmissionAccess(tx, userId, enabled));
  }

  async takeDownWork(workId: number, reason: string): Promise<void> {
    await this.db.$transaction((tx) =>
      this.entries.moderateInTx(tx, { action: 'takeDown', id: workId, reason }),
    );
  }

  async unlockWork(workId: number): Promise<void> {
    await this.db.$transaction((tx) =>
      this.entries.moderateInTx(tx, { action: 'unlock', id: workId }),
    );
  }

  async reviewWork(
    adminId: number,
    workId: number,
    body: AdminSubmissionReviewBody,
  ): Promise<void> {
    assertSubmission(body.approve || body.reason, '请输入退回原因');
    await this.db.$transaction(async (tx) => {
      const now = new Date();
      await this.works.lockWorkInTx(workId, tx);
      const work = await tx.work.findFirst({
        where: {
          id: workId,
          deleted_at: null,
          submitter_id: { not: null },
          review_state: 'Pending',
        },
        include: {
          workTags: { select: { tag_id: true } },
        },
      });
      assertSubmission(work, '待审作品不存在');
      assertSubmission(
        work.submitted_at?.getTime() === Date.parse(body.submittedAt),
        '稿件已变更，请刷新后重新审核',
      );

      let publishedNewChapter = false;
      if (body.approve) {
        await this.works.applyPendingEntryInTx(tx, {
          ...work,
          tagIds: work.workTags.map((entry) => entry.tag_id),
        });
        publishedNewChapter = await this.chapters.publishPendingChaptersInTx(tx, workId, now);
      }
      await this.entries.recordReviewInTx(tx, work, adminId, body, now, publishedNewChapter);
    });
  }
}
