import { Controller } from '@nestjs/common';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';

import { RequiredCurrentUser, UserAuth } from '#infra/security/auth.decorators.ts';
import type { AuthUser } from '#infra/security/user-session-verifier.ts';
import { userContract } from '@moelian/contracts/user';

import { SubmissionQueryService } from './submission-query.service.ts';
import { SubmissionReviewService } from './submission-review.service.ts';
import { SubmissionUploadService } from './submission-upload.service.ts';
import { SubmissionsService } from './submissions.service.ts';

@UserAuth()
@Controller()
export class UserSubmissionsController {
  constructor(
    private readonly query: SubmissionQueryService,
    private readonly reviews: SubmissionReviewService,
    private readonly service: SubmissionsService,
    private readonly uploads: SubmissionUploadService,
  ) {}

  @Implement(userContract.submissions.list)
  list(@RequiredCurrentUser() actor: AuthUser) {
    return implement(userContract.submissions.list).handler(({ input }) =>
      this.query.listForReader(actor.id, input.query),
    );
  }

  @Implement(userContract.submissions.create)
  create(@RequiredCurrentUser() actor: AuthUser) {
    return implement(userContract.submissions.create).handler(({ input }) =>
      this.service.createWork(actor.id, input.body),
    );
  }

  @Implement(userContract.submissions.edit)
  edit(@RequiredCurrentUser() actor: AuthUser) {
    return implement(userContract.submissions.edit).handler(({ input }) =>
      this.service.editWork(actor.id, input.params.id, input.body),
    );
  }

  @Implement(userContract.submissions.takeDownWork)
  takeDownWork(@RequiredCurrentUser() actor: AuthUser) {
    return implement(userContract.submissions.takeDownWork).handler(({ input }) =>
      this.reviews.takeDownOwnWork(actor.id, input.params.id),
    );
  }

  @Implement(userContract.submissions.submit)
  submit(@RequiredCurrentUser() actor: AuthUser) {
    return implement(userContract.submissions.submit).handler(({ input }) =>
      this.service.submitWork(actor.id, input.params.id),
    );
  }

  @Implement(userContract.submissions.withdraw)
  withdraw(@RequiredCurrentUser() actor: AuthUser) {
    return implement(userContract.submissions.withdraw).handler(({ input }) =>
      this.service.withdrawWork(actor.id, input.params.id),
    );
  }

  @Implement(userContract.submissions.removeChapter)
  removeChapter(@RequiredCurrentUser() actor: AuthUser) {
    return implement(userContract.submissions.removeChapter).handler(({ input }) =>
      this.service.removeChapter(actor.id, input.params.id),
    );
  }

  @Implement(userContract.submissions.createCoverUpload)
  createCoverUpload(@RequiredCurrentUser() actor: AuthUser) {
    return implement(userContract.submissions.createCoverUpload).handler(({ input }) =>
      this.uploads.createCoverUpload(actor.id, input.params.id, input.body),
    );
  }

  @Implement(userContract.submissions.bindCover)
  bindCover(@RequiredCurrentUser() actor: AuthUser) {
    return implement(userContract.submissions.bindCover).handler(({ input }) =>
      this.uploads.bindCover(actor.id, input.params.id, input.body.resourceId),
    );
  }

  @Implement(userContract.submissions.initUpload)
  initUpload(@RequiredCurrentUser() actor: AuthUser) {
    return implement(userContract.submissions.initUpload).handler(({ input }) =>
      this.uploads.initUpload(actor.id, input.params.workId, input.body),
    );
  }

  @Implement(userContract.submissions.presignUpload)
  presignUpload(@RequiredCurrentUser() actor: AuthUser) {
    return implement(userContract.submissions.presignUpload).handler(({ input }) =>
      this.uploads.presignUpload(
        actor.id,
        input.params.workId,
        input.params.resourceId,
        input.body,
      ),
    );
  }

  @Implement(userContract.submissions.commitUpload)
  commitUpload(@RequiredCurrentUser() actor: AuthUser) {
    return implement(userContract.submissions.commitUpload).handler(({ input }) =>
      this.uploads.commitUpload(actor.id, input.params.workId, input.params.resourceId, input.body),
    );
  }

  @Implement(userContract.submissions.preview)
  preview(@RequiredCurrentUser() actor: AuthUser) {
    return implement(userContract.submissions.preview).handler(({ input }) =>
      this.query.preview(input.body, actor.id),
    );
  }
}
