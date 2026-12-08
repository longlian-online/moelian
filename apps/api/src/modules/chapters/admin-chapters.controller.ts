import { Controller } from '@nestjs/common';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';

import { adminContract } from '@moelian/contracts/admin';

import { ChaptersService } from './chapters.service.ts';

@Controller()
export class AdminChaptersController {
  constructor(private readonly chaptersService: ChaptersService) {}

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
}
