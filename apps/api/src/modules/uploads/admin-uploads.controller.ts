import { Controller } from '@nestjs/common';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';

import { RequiredCurrentAdmin } from '#infra/security/auth.decorators.ts';
import type { AuthAdmin } from '#infra/security/auth.decorators.ts';
import { adminUploadBatchesContract } from '@moelian/contracts/admin';

import { UploadsService } from './uploads.service.ts';

@Controller()
export class AdminUploadsController {
  constructor(private readonly uploadsService: UploadsService) {}

  @Implement(adminUploadBatchesContract.create)
  create(@RequiredCurrentAdmin() admin: AuthAdmin) {
    return implement(adminUploadBatchesContract.create).handler(async ({ input }) =>
      this.uploadsService.createUploadBatch(input.body, admin.id),
    );
  }

  @Implement(adminUploadBatchesContract.get)
  get(@RequiredCurrentAdmin() admin: AuthAdmin) {
    return implement(adminUploadBatchesContract.get).handler(async ({ input }) =>
      this.uploadsService.getUploadBatch(input.params.id, admin.id, input.query.chapter),
    );
  }

  @Implement(adminUploadBatchesContract.completeChapter)
  completeChapter(@RequiredCurrentAdmin() admin: AuthAdmin) {
    return implement(adminUploadBatchesContract.completeChapter).handler(async ({ input }) =>
      this.uploadsService.completeUploadChapter(input.params.id, input.params.clientId, admin.id),
    );
  }

  @Implement(adminUploadBatchesContract.cancel)
  cancel(@RequiredCurrentAdmin() admin: AuthAdmin) {
    return implement(adminUploadBatchesContract.cancel).handler(async ({ input }) =>
      this.uploadsService.cancelUploadBatch(input.body.workId, input.body.requestId, admin.id),
    );
  }
}
