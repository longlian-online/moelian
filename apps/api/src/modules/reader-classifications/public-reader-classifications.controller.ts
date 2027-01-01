import { Controller } from '@nestjs/common';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';

import { Public } from '#infra/security/auth.decorators.ts';
import { publicReaderClassificationsContract } from '@moelian/contracts/public';

import { ReaderClassificationsService } from './reader-classifications.service.ts';

@Controller()
export class PublicReaderClassificationsController {
  constructor(private readonly readerClassificationsService: ReaderClassificationsService) {}

  @Public()
  @Implement(publicReaderClassificationsContract.submit)
  submit() {
    return implement(publicReaderClassificationsContract.submit).handler(async ({ input }) =>
      this.readerClassificationsService.submit(input.body),
    );
  }
}
