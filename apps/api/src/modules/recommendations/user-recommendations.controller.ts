import { Controller } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';

import { RequiredCurrentUser, UserAuth } from '#infra/security/auth.decorators.ts';
import type { AuthUser } from '#infra/security/user-session-verifier.ts';
import { userContract } from '@moelian/contracts/user';

import { RecommendationsService } from './recommendations.service.ts';

/** 读者登录态推荐控制器：绑定 `Path=/user` 会话 Cookie，按 `u:<userId>` 主体隔离并跨设备同步推荐状态。 */
@UserAuth()
@Controller()
export class UserRecommendationsController {
  constructor(private readonly recommendationsService: RecommendationsService) {}

  @Implement(userContract.recommendations.feed)
  feed(@RequiredCurrentUser() user: AuthUser) {
    return implement(userContract.recommendations.feed).handler(({ input }) =>
      this.recommendationsService.getUserFeed(user.id, input.query),
    );
  }

  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Implement(userContract.recommendations.dismiss)
  dismiss(@RequiredCurrentUser() user: AuthUser) {
    return implement(userContract.recommendations.dismiss).handler(({ input }) =>
      this.recommendationsService.dismissUserWork(user.id, input.body),
    );
  }
}
