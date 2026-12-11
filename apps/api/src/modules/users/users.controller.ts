import { Controller, Headers } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';

import { Public } from '#infra/security/auth.decorators.ts';
import { userContract } from '@moelian/contracts/user';

import { UsersService } from './users.service.ts';

const BEARER_TOKEN_PATTERN = /^Bearer\s+(\S+)$/i;

const extractBearerToken = (header: string | undefined): string | undefined => {
  if (!header) return undefined;
  const match = BEARER_TOKEN_PATTERN.exec(header.trim());
  return match?.[1];
};

@Public()
@Controller()
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Implement(userContract.checkRegistration)
  checkRegistration() {
    return implement(userContract.checkRegistration).handler(({ input }) =>
      this.usersService.checkRegistration(input.body),
    );
  }

  @Throttle({ default: { limit: 5, ttl: 10 * 60_000 } })
  @Implement(userContract.sendCode)
  sendCode() {
    return implement(userContract.sendCode).handler(({ input }) =>
      this.usersService.sendCode(input.body.email),
    );
  }

  @Throttle({ default: { limit: 10, ttl: 10 * 60_000 } })
  @Implement(userContract.register)
  register(@Headers('authorization') authorization: string | undefined) {
    const previousToken = extractBearerToken(authorization);
    return implement(userContract.register).handler(({ input }) =>
      this.usersService.register(input.body, previousToken),
    );
  }

  @Throttle({ default: { limit: 10, ttl: 10 * 60_000 } })
  @Implement(userContract.login)
  login(@Headers('authorization') authorization: string | undefined) {
    const previousToken = extractBearerToken(authorization);
    return implement(userContract.login).handler(({ input }) =>
      this.usersService.login(input.body, previousToken),
    );
  }

  @Implement(userContract.me)
  me(@Headers('authorization') authorization: string | undefined) {
    const token = extractBearerToken(authorization);
    return implement(userContract.me).handler(() => this.usersService.me(token));
  }

  @Implement(userContract.logout)
  logout(@Headers('authorization') authorization: string | undefined) {
    const token = extractBearerToken(authorization);
    return implement(userContract.logout).handler(() => this.usersService.logout(token));
  }
}
