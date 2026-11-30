import { Controller } from '@nestjs/common';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';

import { publicContract } from '@moelian/contracts/public';

import { Public } from '../../infra/security/auth.decorators.ts';
import { WorksService } from './works.service.ts';

@Controller()
@Public()
export class PublicWorksController {
  constructor(private readonly worksService: WorksService) {}

  @Implement(publicContract.works.list)
  list() {
    return implement(publicContract.works.list).handler(({ input }) =>
      this.worksService.listPublic(input.query),
    );
  }

  @Implement(publicContract.works.get)
  get() {
    return implement(publicContract.works.get).handler(({ input }) =>
      this.worksService.getPublicDetail(input.params.id),
    );
  }

  @Implement(publicContract.works.recommend)
  recommend() {
    return implement(publicContract.works.recommend).handler(({ input }) =>
      this.worksService.recommendPublic(input.params.id, input.query.limit),
    );
  }
}
