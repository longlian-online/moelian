import { Controller } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';

import { publicReaderClassificationsContract } from '@moelian/contracts/public';

import { Public } from '../../infra/security/auth.decorators.ts';
import { ReaderClassificationService } from './reader-classification.service.ts';

@Controller()
export class PublicReaderClassificationController {
  constructor(private readonly readerClassificationService: ReaderClassificationService) {}

  @Public()
  @Throttle({ default: { limit: 5, ttl: 10 * 60 * 1000 } })
  @Implement(publicReaderClassificationsContract.submit)
  submit() {
    return implement(publicReaderClassificationsContract.submit).handler(async ({ input }) =>
      this.readerClassificationService.submit(input.body),
    );
  }
}
