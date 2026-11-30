import { Controller } from '@nestjs/common';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';

import { adminContract } from '@moelian/contracts/admin';

import { TagsService } from './tags.service.ts';

@Controller()
export class AdminTagsController {
  constructor(private readonly tagsService: TagsService) {}

  @Implement(adminContract.tags.list)
  list() {
    return implement(adminContract.tags.list).handler(({ input }) =>
      this.tagsService.listForAdmin(input.query),
    );
  }

  @Implement(adminContract.tags.listAll)
  listAll() {
    return implement(adminContract.tags.listAll).handler(() => this.tagsService.listAllAdmin());
  }

  @Implement(adminContract.tags.create)
  create() {
    return implement(adminContract.tags.create).handler(({ input }) =>
      this.tagsService.create(input.body),
    );
  }

  @Implement(adminContract.tags.update)
  update() {
    return implement(adminContract.tags.update).handler(async ({ input }) => {
      await this.tagsService.update(input.params.id, input.body);
    });
  }

  @Implement(adminContract.tags.syncWorks)
  syncWorks() {
    return implement(adminContract.tags.syncWorks).handler(({ input }) =>
      this.tagsService.syncWorks(input.params.id, input.body.bindings),
    );
  }

  @Implement(adminContract.tags.delete)
  remove() {
    return implement(adminContract.tags.delete).handler(async ({ input }) => {
      await this.tagsService.delete(input.params.id);
    });
  }
}
