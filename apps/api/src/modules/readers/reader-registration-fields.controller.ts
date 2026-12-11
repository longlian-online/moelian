import { Controller, Req } from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { Throttle } from '@nestjs/throttler';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';

import { Public } from '#infra/security/auth.decorators.ts';
import { readerContract } from '@moelian/contracts/reader';

import { ReaderHttpService } from './reader-http.service.ts';
import { ReaderRegistrationFieldsService } from './reader-registration-fields.service.ts';

@Public()
@Controller()
export class ReaderRegistrationFieldsController {
  constructor(
    private readonly http: ReaderHttpService,
    private readonly fields: ReaderRegistrationFieldsService,
  ) {}

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Implement(readerContract.checkRegistration)
  checkRegistration(@Req() req: NodeRequest) {
    this.http.prepare(req);
    return implement(readerContract.checkRegistration).handler(({ input }) =>
      this.fields.check(input.body),
    );
  }
}
