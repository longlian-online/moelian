import { Module } from '@nestjs/common';

import { ResourcesModule } from '#modules/resources/resources.module.ts';

import { AdminAnalyticsController } from './admin-analytics.controller.ts';
import { AnalyticsIngestService } from './analytics-ingest.service.ts';
import { AnalyticsQueryService } from './analytics-query.service.ts';
import { AnalyticsMapper } from './analytics.mapper.ts';
import { AnalyticsRepository } from './analytics.repository.ts';
import { PublicAnalyticsController } from './public-analytics.controller.ts';

@Module({
  imports: [ResourcesModule],
  controllers: [PublicAnalyticsController, AdminAnalyticsController],
  providers: [AnalyticsRepository, AnalyticsMapper, AnalyticsIngestService, AnalyticsQueryService],
  exports: [AnalyticsQueryService],
})
export class AnalyticsModule {}
