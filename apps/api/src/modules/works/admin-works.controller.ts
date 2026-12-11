import { Controller } from '@nestjs/common';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';

import { RequiredCurrentAdmin } from '#infra/security/auth.decorators.ts';
import type { AuthAdmin } from '#infra/security/auth.decorators.ts';
import { adminContract } from '@moelian/contracts/admin';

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
  create(@RequiredCurrentAdmin() admin: AuthAdmin) {
    return implement(adminContract.works.create).handler(({ input }) =>
      this.worksService.create(input.body, admin.id),
    );
  }

  @Implement(adminContract.works.update)
  update() {
    return implement(adminContract.works.update).handler(async ({ input }) => {
      await this.worksService.update(input.params.id, input.body);
    });
  }

  @Implement(adminContract.works.updateStatus)
  updateStatus() {
    return implement(adminContract.works.updateStatus).handler(async ({ input }) => {
      await this.worksService.updateStatus(input.params.id, input.body.status);
    });
  }

  @Implement(adminContract.works.applyTag)
  applyTag() {
    return implement(adminContract.works.applyTag).handler(({ input }) =>
      this.worksService.applyTag(input.params.id, input.body),
    );
  }

  @Implement(adminContract.works.delete)
  remove() {
    return implement(adminContract.works.delete).handler(async ({ input }) => {
      await this.worksService.delete(input.params.id);
    });
  }
}
