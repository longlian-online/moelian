import { Controller } from '@nestjs/common';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';

import { Public } from '#infra/security/auth.decorators.ts';
import { PublicRateLimit } from '#infra/security/public-rate-limit.decorator.ts';
import { publicContract } from '@moelian/contracts/public';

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

  // 静态子路径须注册于 {id} 之前，避免被动态参数抢占。
  @Implement(publicContract.works.popular)
  popular() {
    return implement(publicContract.works.popular).handler(({ input }) =>
      this.worksService.listPopularPublic(input.query),
    );
  }

  @Implement(publicContract.works.suggest)
  suggest() {
    return implement(publicContract.works.suggest).handler(({ input }) =>
      this.worksService.suggestPublic(input.query.key),
    );
  }

  @Implement(publicContract.works.random)
  random() {
    return implement(publicContract.works.random).handler(({ input }) =>
      this.worksService.getRandomPublic(input.query),
    );
  }

  @Implement(publicContract.works.timeline)
  timeline() {
    return implement(publicContract.works.timeline).handler(({ input }) =>
      this.worksService.getTimelinePublic(input.query),
    );
  }

  @Implement(publicContract.works.rankings)
  rankings() {
    return implement(publicContract.works.rankings).handler(({ input }) =>
      this.worksService.getRankingsPublic(input.query),
    );
  }

  @PublicRateLimit('workDetail')
  @Implement(publicContract.works.get)
  get() {
    return implement(publicContract.works.get).handler(({ input }) =>
      this.worksService.getPublicDetail(input.params.id),
    );
  }
}
