import { Controller } from '@nestjs/common';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';

import { adminUploadBatchesContract } from '@moelian/contracts/admin';

import { RequiredCurrentUser, RequireSuperAdmin } from '../../infra/security/auth.decorators.ts';
import type { AuthUser } from '../../infra/security/auth.decorators.ts';
import { UploadsService } from './uploads.service.ts';

@Controller()
@RequireSuperAdmin()
export class AdminUploadsController {
  constructor(private readonly uploadsService: UploadsService) {}

  @Implement(adminUploadBatchesContract.create)
  create(@RequiredCurrentUser() user: AuthUser) {
    return implement(adminUploadBatchesContract.create).handler(async ({ input }) =>
      this.uploadsService.createUploadBatch(input.body, user.id),
    );
  }

  @Implement(adminUploadBatchesContract.get)
  get(@RequiredCurrentUser() user: AuthUser) {
    return implement(adminUploadBatchesContract.get).handler(async ({ input }) =>
      this.uploadsService.getUploadBatch(input.params.id, user.id, input.query.chapter),
    );
  }

  @Implement(adminUploadBatchesContract.completeChapter)
  completeChapter(@RequiredCurrentUser() user: AuthUser) {
    return implement(adminUploadBatchesContract.completeChapter).handler(async ({ input }) =>
      this.uploadsService.completeUploadChapter(input.params.id, input.params.clientId, user.id),
    );
  }

  @Implement(adminUploadBatchesContract.cancel)
  cancel(@RequiredCurrentUser() user: AuthUser) {
    return implement(adminUploadBatchesContract.cancel).handler(async ({ input }) =>
      this.uploadsService.cancelUploadBatch(input.body.workId, input.body.requestId, user.id),
    );
  }
}
