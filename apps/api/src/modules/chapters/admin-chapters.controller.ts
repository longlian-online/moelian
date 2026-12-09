import { Controller } from '@nestjs/common';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';

import { RequiredCurrentAdmin } from '#infra/security/auth.decorators.ts';
import type { AuthAdmin } from '#infra/security/auth.decorators.ts';
import { adminContract } from '@moelian/contracts/admin';

import { ChapterUploadService } from './chapter-upload.service.ts';
import { ChaptersService } from './chapters.service.ts';

@Controller()
export class AdminChaptersController {
  constructor(
    private readonly chaptersService: ChaptersService,
    private readonly chapterUploadService: ChapterUploadService,
  ) {}

  @Implement(adminContract.chapters.list)
  list() {
    return implement(adminContract.chapters.list).handler(({ input }) =>
      this.chaptersService.listForAdmin(input.params.workId, input.query),
    );
  }

  @Implement(adminContract.chapters.preview)
  preview() {
    return implement(adminContract.chapters.preview).handler(({ input }) =>
      this.chaptersService.preview(input.params.id),
    );
  }

  @Implement(adminContract.chapters.update)
  update() {
    return implement(adminContract.chapters.update).handler(async ({ input }) => {
      await this.chaptersService.update(input.params.id, input.body);
    });
  }

  @Implement(adminContract.chapters.reorder)
  reorder() {
    return implement(adminContract.chapters.reorder).handler(async ({ input }) => {
      await this.chaptersService.reorder(input.params.workId, input.body.chapterIds);
    });
  }

  @Implement(adminContract.chapters.batchUpdateStatus)
  batchUpdateStatus() {
    return implement(adminContract.chapters.batchUpdateStatus).handler(({ input }) =>
      this.chaptersService.batchUpdateStatus(input.params.workId, input.body),
    );
  }

  @Implement(adminContract.chapters.publishAll)
  publishAll() {
    return implement(adminContract.chapters.publishAll).handler(({ input }) =>
      this.chaptersService.publishAll(input.params.workId, input.body),
    );
  }

  @Implement(adminContract.chapters.batchDelete)
  batchDelete() {
    return implement(adminContract.chapters.batchDelete).handler(({ input }) =>
      this.chaptersService.batchDelete(input.params.workId, input.body),
    );
  }

  @Implement(adminContract.chapters.updateNovelIndex)
  updateNovelIndex() {
    return implement(adminContract.chapters.updateNovelIndex).handler(({ input }) =>
      this.chaptersService.updateNovelIndex(input.params.id, input.body),
    );
  }

  @Implement(adminContract.chapters.initMangaPagesUpload)
  initMangaPagesUpload() {
    return implement(adminContract.chapters.initMangaPagesUpload).handler(({ input }) =>
      this.chapterUploadService.initMangaPagesUpload(input.params.id, input.body),
    );
  }

  @Implement(adminContract.chapters.updateMangaPages)
  updateMangaPages(@RequiredCurrentAdmin() admin: AuthAdmin) {
    return implement(adminContract.chapters.updateMangaPages).handler(({ input }) =>
      this.chapterUploadService.updateMangaPages(input.params.id, input.body, admin.id),
    );
  }

  @Implement(adminContract.chapters.initUpload)
  initUpload() {
    return implement(adminContract.chapters.initUpload).handler(({ input }) =>
      this.chapterUploadService.initUpload(input.params.workId, input.body),
    );
  }

  @Implement(adminContract.chapters.presignUpload)
  presignUpload() {
    return implement(adminContract.chapters.presignUpload).handler(({ input }) =>
      this.chapterUploadService.presignUpload(
        input.params.workId,
        input.params.resourceId,
        input.body,
      ),
    );
  }

  @Implement(adminContract.chapters.commitUpload)
  commitUpload(@RequiredCurrentAdmin() admin: AuthAdmin) {
    return implement(adminContract.chapters.commitUpload).handler(({ input }) =>
      this.chapterUploadService.commitUpload(
        input.params.workId,
        input.params.resourceId,
        input.body,
        admin.id,
      ),
    );
  }
}
