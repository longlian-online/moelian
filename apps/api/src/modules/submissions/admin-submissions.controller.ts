import { Controller } from '@nestjs/common';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';

import { RequiredCurrentAdmin } from '#infra/security/auth.decorators.ts';
import type { AuthAdmin } from '#infra/security/auth.decorators.ts';
import { adminContract } from '@moelian/contracts/admin';

import { SubmissionQueryService } from './submission-query.service.ts';
import { SubmissionReviewService } from './submission-review.service.ts';

@Controller()
export class AdminSubmissionsController {
  constructor(
    private readonly query: SubmissionQueryService,
    private readonly reviews: SubmissionReviewService,
  ) {}

  @Implement(adminContract.submissions.list)
  list() {
    return implement(adminContract.submissions.list).handler(({ input }) =>
      this.query.listForAdmin(input.query),
    );
  }

  @Implement(adminContract.submissions.lookupUser)
  lookupUser() {
    return implement(adminContract.submissions.lookupUser).handler(({ input }) =>
      this.query.lookupUser(input.query.search),
    );
  }

  @Implement(adminContract.submissions.grantAccess)
  grantAccess() {
    return implement(adminContract.submissions.grantAccess).handler(({ input }) =>
      this.reviews.grantAccess(input.params.id, input.body.enabled),
    );
  }

  @Implement(adminContract.submissions.review)
  review(@RequiredCurrentAdmin() actor: AuthAdmin) {
    return implement(adminContract.submissions.review).handler(({ input }) =>
      this.reviews.reviewWork(actor.id, input.params.id, input.body),
    );
  }

  @Implement(adminContract.submissions.takeDownWork)
  takeDownWork() {
    return implement(adminContract.submissions.takeDownWork).handler(({ input }) =>
      this.reviews.takeDownWork(input.params.id, input.body.reason),
    );
  }

  @Implement(adminContract.submissions.unlockWork)
  unlockWork() {
    return implement(adminContract.submissions.unlockWork).handler(({ input }) =>
      this.reviews.unlockWork(input.params.id),
    );
  }

  @Implement(adminContract.submissions.preview)
  preview() {
    return implement(adminContract.submissions.preview).handler(({ input }) =>
      this.query.preview(input.body, 'admin'),
    );
  }
}
