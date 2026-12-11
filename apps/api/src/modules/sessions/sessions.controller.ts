import { Controller, Headers } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';

import { Public } from '#infra/security/auth.decorators.ts';
import { userContract } from '@moelian/contracts/user';

import { UserSessionsService } from './user-sessions.service.ts';

const BEARER_TOKEN_PATTERN = /^Bearer\s+(\S+)$/i;

const extractBearerToken = (header: string | undefined): string | undefined => {
  if (!header) return undefined;
  const match = BEARER_TOKEN_PATTERN.exec(header.trim());
  return match?.[1];
};

@Public()
@Controller()
export class SessionsController {
  constructor(private readonly userSessionsService: UserSessionsService) {}

  @Throttle({ default: { limit: 10, ttl: 10 * 60_000 } })
  @Implement(userContract.login)
  login(@Headers('authorization') authorization: string | undefined) {
    const previousToken = extractBearerToken(authorization);
    return implement(userContract.login).handler(({ input }) =>
      this.userSessionsService.login(input.body, previousToken),
    );
  }

  @Implement(userContract.me)
  me(@Headers('authorization') authorization: string | undefined) {
    const token = extractBearerToken(authorization);
    return implement(userContract.me).handler(() => this.userSessionsService.me(token));
  }

  @Implement(userContract.logout)
  logout(@Headers('authorization') authorization: string | undefined) {
    const token = extractBearerToken(authorization);
    return implement(userContract.logout).handler(() => this.userSessionsService.logout(token));
  }
}
