import { Controller } from '@nestjs/common';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';

import { Public } from '#infra/security/auth.decorators.ts';
import { publicContract } from '@moelian/contracts/public';

import { AnalyticsIngestService } from './analytics-ingest.service.ts';

@Controller()
@Public()
export class PublicAnalyticsController {
  constructor(private readonly ingestService: AnalyticsIngestService) {}

  @Implement(publicContract.analytics.record)
  record() {
    return implement(publicContract.analytics.record).handler(async ({ input }) => {
      await this.ingestService.recordEvent(input.body, new Date());
    });
  }

  @Implement(publicContract.analytics.recordBatch)
  recordBatch() {
    return implement(publicContract.analytics.recordBatch).handler(async ({ input }) => {
      await this.ingestService.recordEvents(input.body.events, new Date());
    });
  }
}
