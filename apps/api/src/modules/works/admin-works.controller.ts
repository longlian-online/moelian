import { Controller } from '@nestjs/common';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';

import { adminContract } from '@moelian/contracts/admin';

import { AppDomainError } from '../../infra/orpc/domain-error.ts';
import { CurrentUser, RequireSuperAdmin } from '../../infra/security/auth.decorators.ts';
import type { AuthUser } from '../../infra/security/auth.decorators.ts';
import { WorksService } from './works.service.ts';

@Controller()
export class AdminWorksController {
  constructor(private readonly worksService: WorksService) {}

  @Implement(adminContract.works.list)
  list() {
    return implement(adminContract.works.list).handler(({ input }) =>
      this.worksService.listAdmin(input.query),
    );
  }

  @Implement(adminContract.works.get)
  get() {
    return implement(adminContract.works.get).handler(({ input }) =>
      this.worksService.getAdminDetail(input.params.id),
    );
  }

  @Implement(adminContract.works.create)
  create(@CurrentUser() user: AuthUser | undefined) {
    return implement(adminContract.works.create).handler(({ input }) => {
      if (!user) {
        throw new AppDomainError('UNAUTHORIZED');
      }
      return this.worksService.create(input.body, user.id);
    });
  }

  @Implement(adminContract.works.update)
  update() {
    return implement(adminContract.works.update).handler(async ({ input }) => {
      await this.worksService.update(input.params.id, input.body);
    });
  }

  @Implement(adminContract.works.updateCover)
  updateCover() {
    return implement(adminContract.works.updateCover).handler(async ({ input }) => {
      await this.worksService.updateCover(input.params.id, input.body.coverId);
    });
  }

  @Implement(adminContract.works.updateStatus)
  updateStatus() {
    return implement(adminContract.works.updateStatus).handler(async ({ input }) => {
      await this.worksService.updateStatus(input.params.id, input.body.status);
    });
  }

  @RequireSuperAdmin()
  @Implement(adminContract.works.publishAll)
  publishAll() {
    return implement(adminContract.works.publishAll).handler(({ input }) =>
      this.worksService.publishAllChapters(input.params.id),
    );
  }

  @Implement(adminContract.works.updateTags)
  updateTags() {
    return implement(adminContract.works.updateTags).handler(async ({ input }) => {
      await this.worksService.updateTags(input.params.id, input.body.tagIds);
    });
  }

  @Implement(adminContract.works.delete)
  remove() {
    return implement(adminContract.works.delete).handler(async ({ input }) => {
      await this.worksService.delete(input.params.id);
    });
  }
}
