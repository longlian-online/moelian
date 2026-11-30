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
      this.chaptersService.listForAdmin(input.query),
    );
  }

  @Implement(adminContract.chapters.update)
  update() {
    return implement(adminContract.chapters.update).handler(async ({ input }) => {
      await this.chaptersService.update(input.params.id, input.body);
    });
  }

  @Implement(adminContract.chapters.updateStatus)
  updateStatus() {
    return implement(adminContract.chapters.updateStatus).handler(async ({ input }) => {
      await this.chaptersService.updateStatus(input.params.id, input.body.status);
    });
  }

  @Implement(adminContract.chapters.delete)
  remove() {
    return implement(adminContract.chapters.delete).handler(async ({ input }) => {
      await this.chaptersService.delete(input.params.id);
    });
  }
}
