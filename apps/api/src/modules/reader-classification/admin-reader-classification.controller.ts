import { Controller, Res } from '@nestjs/common';
import type { NodeResponse } from '@nestjs/platform-node';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';

import { adminReaderClassificationsContract } from '@moelian/contracts/admin';

import { ReaderClassificationService } from './reader-classification.service.ts';

@Controller()
export class AdminReaderClassificationController {
  constructor(private readonly readerClassificationService: ReaderClassificationService) {}

  @Implement(adminReaderClassificationsContract.summary)
  summary(@Res({ passthrough: true }) res: NodeResponse) {
    return implement(adminReaderClassificationsContract.summary).handler(async ({ input }) => {
      res.setHeader('Cache-Control', 'private, no-store');
      return this.readerClassificationService.getWorkSummary(input.params.id);
    });
  }
}
