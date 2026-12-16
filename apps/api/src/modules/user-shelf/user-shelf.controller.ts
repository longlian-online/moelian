import { Controller } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';

import { RequiredCurrentUser, UserAuth } from '#infra/security/auth.decorators.ts';
import type { AuthUser } from '#infra/security/user-session-verifier.ts';
import { userContract } from '@moelian/contracts/user';

import { UserHistoryService } from './user-history.service.ts';
import { UserShelfService } from './user-shelf.service.ts';

@UserAuth()
@Controller()
export class UserShelfController {
  constructor(
    private readonly userShelfService: UserShelfService,
    private readonly userHistoryService: UserHistoryService,
  ) {}

  @Implement(userContract.shelf.list)
  listShelf(@RequiredCurrentUser() user: AuthUser) {
    return implement(userContract.shelf.list).handler(({ input }) =>
      this.userShelfService.list(user.id, input.query),
    );
  }

  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Implement(userContract.shelf.add)
  addToShelf(@RequiredCurrentUser() user: AuthUser) {
    return implement(userContract.shelf.add).handler(({ input }) =>
      this.userShelfService.add(user.id, input.params.workId),
    );
  }

  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Implement(userContract.shelf.remove)
  removeFromShelf(@RequiredCurrentUser() user: AuthUser) {
    return implement(userContract.shelf.remove).handler(({ input }) =>
      this.userShelfService.remove(user.id, input.params.workId),
    );
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Implement(userContract.shelf.batchRemove)
  batchRemoveShelf(@RequiredCurrentUser() user: AuthUser) {
    return implement(userContract.shelf.batchRemove).handler(({ input }) =>
      this.userShelfService.batchRemove(user.id, input.body.workIds),
    );
  }

  @Implement(userContract.shelf.getWorkState)
  getWorkState(@RequiredCurrentUser() user: AuthUser) {
    return implement(userContract.shelf.getWorkState).handler(({ input }) =>
      this.userShelfService.getWorkState(user.id, input.params.workId),
    );
  }

  @Throttle({ default: { limit: 10, ttl: 10 * 60_000 } })
  @Implement(userContract.shelf.mergeLocal)
  mergeLocal(@RequiredCurrentUser() user: AuthUser) {
    return implement(userContract.shelf.mergeLocal).handler(({ input }) =>
      this.userShelfService.mergeLocal(user.id, input.body),
    );
  }

  @Implement(userContract.history.list)
  listHistory(@RequiredCurrentUser() user: AuthUser) {
    return implement(userContract.history.list).handler(({ input }) =>
      this.userHistoryService.list(user.id, input.query),
    );
  }

  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Implement(userContract.history.upsert)
  upsertHistory(@RequiredCurrentUser() user: AuthUser) {
    return implement(userContract.history.upsert).handler(({ input }) =>
      this.userHistoryService.upsert(user.id, input.params.workId, input.body),
    );
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Implement(userContract.history.batchRemove)
  batchRemoveHistory(@RequiredCurrentUser() user: AuthUser) {
    return implement(userContract.history.batchRemove).handler(({ input }) =>
      this.userHistoryService.batchRemove(user.id, input.body.workIds),
    );
  }

  @Throttle({ default: { limit: 10, ttl: 10 * 60_000 } })
  @Implement(userContract.history.clear)
  clearHistory(@RequiredCurrentUser() user: AuthUser) {
    return implement(userContract.history.clear).handler(() =>
      this.userHistoryService.clear(user.id),
    );
  }
}
