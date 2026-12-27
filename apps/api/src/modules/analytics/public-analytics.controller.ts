import { Controller } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';

import { Public } from '#infra/security/auth.decorators.ts';
import { publicContract } from '@moelian/contracts/public';

import { AnalyticsIngestService } from './analytics-ingest.service.ts';

@Controller()
@Public()
export class PublicAnalyticsController {
  constructor(private readonly ingestService: AnalyticsIngestService) {}

  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Implement(publicContract.analytics.record)
  record() {
    return implement(publicContract.analytics.record).handler(async ({ input }) => {
      await this.ingestService.recordEvent(input.body, new Date());
    });
  }

  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Implement(publicContract.analytics.recordBatch)
  recordBatch() {
    return implement(publicContract.analytics.recordBatch).handler(async ({ input }) => {
      await this.ingestService.recordEvents(input.body.events, new Date());
    });
  }
}
