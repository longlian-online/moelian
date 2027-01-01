import { Controller } from '@nestjs/common';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';

import type { AuthAdmin } from '#infra/security/auth.decorators.ts';
import { RequiredCurrentAdmin } from '#infra/security/auth.decorators.ts';
import { adminContract } from '@moelian/contracts/admin';

import { FeaturedService } from './featured.service.ts';

@Controller()
export class AdminFeaturedController {
  constructor(private readonly featuredService: FeaturedService) {}

  @Implement(adminContract.featured.get)
  get() {
    return implement(adminContract.featured.get).handler(() =>
      this.featuredService.getAdminState(),
    );
  }

  @Implement(adminContract.featured.update)
  update(@RequiredCurrentAdmin() admin: AuthAdmin) {
    return implement(adminContract.featured.update).handler(({ input }) =>
      this.featuredService.updateAdminState(input.body, admin.id),
    );
  }
}
