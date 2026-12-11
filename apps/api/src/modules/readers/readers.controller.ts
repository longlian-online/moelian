import { Controller, Cookies, Req } from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { Throttle } from '@nestjs/throttler';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';

import { Public } from '#infra/security/auth.decorators.ts';
import { readerContract } from '@moelian/contracts/reader';

import { ReaderHttpService } from './reader-http.service.ts';
import { ReaderRegistrationService } from './reader-registration.service.ts';
import { READER_COOKIE_NAME } from './readers.constants.ts';

@Public()
@Controller()
export class ReadersController {
  constructor(
    private readonly http: ReaderHttpService,
    private readonly registration: ReaderRegistrationService,
  ) {}

  @Throttle({ default: { limit: 10, ttl: 10 * 60_000 } })
  @Implement(readerContract.register)
  register(@Req() req: NodeRequest, @Cookies(READER_COOKIE_NAME) cookie: string | undefined) {
    this.http.prepare(req);
    return implement(readerContract.register).handler(async ({ input }) => {
      const issued = await this.registration.register(input.body, cookie);
      return this.http.setSession(req, issued);
    });
  }
}
