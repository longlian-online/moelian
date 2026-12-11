import { Controller, Res } from '@nestjs/common';
import type { NodeResponse } from '@nestjs/platform-node';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';

import { adminReaderClassificationsContract } from '@moelian/contracts/admin';

import { ReaderClassificationsService } from './reader-classifications.service.ts';

@Controller()
export class AdminReaderClassificationsController {
  constructor(private readonly readerClassificationsService: ReaderClassificationsService) {}

  @Implement(adminReaderClassificationsContract.summary)
  summary(@Res({ passthrough: true }) res: NodeResponse) {
    return implement(adminReaderClassificationsContract.summary).handler(async ({ input }) => {
      res.setHeader('Cache-Control', 'private, no-store');
      return this.readerClassificationsService.getWorkSummary(input.params.id);
    });
  }
}
