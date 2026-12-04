import { Controller } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';

import { publicReaderClassificationsContract } from '@moelian/contracts/public';

import { Public } from '../../infra/security/auth.decorators.ts';
import { ReaderClassificationsService } from './reader-classifications.service.ts';

@Controller()
export class PublicReaderClassificationsController {
  constructor(private readonly readerClassificationsService: ReaderClassificationsService) {}

  @Public()
  @Throttle({ default: { limit: 5, ttl: 10 * 60 * 1000 } })
  @Implement(publicReaderClassificationsContract.submit)
  submit() {
    return implement(publicReaderClassificationsContract.submit).handler(async ({ input }) =>
      this.readerClassificationsService.submit(input.body),
    );
  }
}
