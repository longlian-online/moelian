import { Controller, Cookies, Req } from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';

import { Public } from '#infra/security/auth.decorators.ts';
import { readerContract } from '@moelian/contracts/reader';

import { ReaderHttpService } from './reader-http.service.ts';
import { ReaderSessionLookupService } from './reader-session-lookup.service.ts';
import { ReaderSessionsService } from './reader-sessions.service.ts';
import { READER_COOKIE_NAME } from './readers.constants.ts';

@Public()
@Controller()
export class ReaderSessionsController {
  constructor(
    private readonly http: ReaderHttpService,
    private readonly lookup: ReaderSessionLookupService,
    private readonly sessions: ReaderSessionsService,
  ) {}

  @Implement(readerContract.me)
  me(@Req() req: NodeRequest, @Cookies(READER_COOKIE_NAME) cookie: string | undefined) {
    this.http.prepare(req);
    return implement(readerContract.me).handler(() => this.lookup.me(cookie));
  }

  @Implement(readerContract.logout)
  logout(@Req() req: NodeRequest, @Cookies(READER_COOKIE_NAME) cookie: string | undefined) {
    this.http.prepare(req);
    return implement(readerContract.logout).handler(async () => {
      await this.sessions.logout(cookie);
      this.http.clearSession(req);
    });
  }
}
