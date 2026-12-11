import { Controller, Cookies, Req } from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { Throttle } from '@nestjs/throttler';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';

import { Public } from '#infra/security/auth.decorators.ts';
import { readerContract } from '@moelian/contracts/reader';

import { ReaderCodeSendingService } from './reader-code-sending.service.ts';
import { ReaderHttpService } from './reader-http.service.ts';
import { ReaderLoginService } from './reader-login.service.ts';
import { READER_COOKIE_NAME } from './readers.constants.ts';

@Public()
@Controller()
export class PublicReadersController {
  constructor(
    private readonly http: ReaderHttpService,
    private readonly codes: ReaderCodeSendingService,
    private readonly authentication: ReaderLoginService,
  ) {}

  @Throttle({ default: { limit: 5, ttl: 10 * 60_000 } })
  @Implement(readerContract.sendCode)
  sendCode(@Req() req: NodeRequest) {
    this.http.prepare(req);
    const procedure = implement(readerContract.sendCode);
    return procedure.handler(({ input }) => this.codes.send(input.body.email));
  }

  @Throttle({ default: { limit: 10, ttl: 10 * 60_000 } })
  @Implement(readerContract.login)
  login(@Req() req: NodeRequest, @Cookies(READER_COOKIE_NAME) cookie: string | undefined) {
    this.http.prepare(req);
    return implement(readerContract.login).handler(async ({ input }) =>
      this.http.setSession(req, await this.authentication.login(input.body, cookie)),
    );
  }
}
