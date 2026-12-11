import { Controller, Headers } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';

import { Public } from '#infra/security/auth.decorators.ts';
import { readerContract } from '@moelian/contracts/reader';

import { ReadersService } from './readers.service.ts';

const BEARER_TOKEN_PATTERN = /^Bearer\s+(\S+)$/i;

const extractBearerToken = (header: string | undefined): string | undefined => {
  if (!header) return undefined;
  const match = BEARER_TOKEN_PATTERN.exec(header.trim());
  return match?.[1];
};

@Public()
@Controller()
export class ReadersController {
  constructor(private readonly readersService: ReadersService) {}

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Implement(readerContract.checkRegistration)
  checkRegistration() {
    return implement(readerContract.checkRegistration).handler(({ input }) =>
      this.readersService.checkRegistration(input.body),
    );
  }

  @Throttle({ default: { limit: 5, ttl: 10 * 60_000 } })
  @Implement(readerContract.sendCode)
  sendCode() {
    return implement(readerContract.sendCode).handler(({ input }) =>
      this.readersService.sendCode(input.body.email),
    );
  }

  @Throttle({ default: { limit: 10, ttl: 10 * 60_000 } })
  @Implement(readerContract.register)
  register(@Headers('authorization') authorization: string | undefined) {
    const previousToken = extractBearerToken(authorization);
    return implement(readerContract.register).handler(({ input }) =>
      this.readersService.register(input.body, previousToken),
    );
  }

  @Throttle({ default: { limit: 10, ttl: 10 * 60_000 } })
  @Implement(readerContract.login)
  login(@Headers('authorization') authorization: string | undefined) {
    const previousToken = extractBearerToken(authorization);
    return implement(readerContract.login).handler(({ input }) =>
      this.readersService.login(input.body, previousToken),
    );
  }

  @Implement(readerContract.me)
  me(@Headers('authorization') authorization: string | undefined) {
    const token = extractBearerToken(authorization);
    return implement(readerContract.me).handler(() => this.readersService.me(token));
  }

  @Implement(readerContract.logout)
  logout(@Headers('authorization') authorization: string | undefined) {
    const token = extractBearerToken(authorization);
    return implement(readerContract.logout).handler(() => this.readersService.logout(token));
  }
}
