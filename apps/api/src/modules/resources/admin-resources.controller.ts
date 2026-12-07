import { Controller } from '@nestjs/common';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';

import { adminContract } from '@moelian/contracts/admin';

import { ResourcesService } from './resources.service.ts';

@Controller()
export class AdminResourcesController {
  constructor(private readonly resourcesService: ResourcesService) {}

  @Implement(adminContract.resources.create)
  create() {
    return implement(adminContract.resources.create).handler(({ input }) =>
      this.resourcesService.create(input.body),
    );
  }

  @Implement(adminContract.resources.verify)
  verify() {
    return implement(adminContract.resources.verify).handler(({ input }) =>
      this.resourcesService.verify(input.params.id),
    );
  }
}
