import { Controller } from '@nestjs/common';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';

import { Public } from '#infra/security/auth.decorators.ts';
import { publicContract } from '@moelian/contracts/public';

import { FeaturedService } from './featured.service.ts';

@Controller()
@Public()
export class PublicFeaturedController {
  constructor(private readonly featuredService: FeaturedService) {}

  @Implement(publicContract.featured.list)
  list() {
    return implement(publicContract.featured.list).handler(() => this.featuredService.listPublic());
  }
}
