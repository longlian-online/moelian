import { Module } from '@nestjs/common';

import { AppConfigsModule } from '#modules/app-configs/app-configs.module.ts';
import { HotRecallService } from '#modules/recommendations/channels/hot-recall.service.ts';
import { LatestRecallService } from '#modules/recommendations/channels/latest-recall.service.ts';
import { WorksModule } from '#modules/works/works.module.ts';

import { AdminRecommendationsController } from './admin-recommendations.controller.ts';
import { PublicRecommendationsController } from './public-recommendations.controller.ts';
import { RecommendationConfigService } from './recommendation-config.service.ts';
import { RecommendationHeatService } from './recommendation-heat.service.ts';
import { RecommendationMetricsService } from './recommendation-metrics.service.ts';
import { RecommendationStoreService } from './recommendation-store.service.ts';
import { RECALL_CHANNELS_TOKEN } from './recommendations.constants.ts';
import type { RecallChannel } from './recommendations.constants.ts';
import { RecommendationsMapper } from './recommendations.mapper.ts';
import { RecommendationsRepository } from './recommendations.repository.ts';
import { RecommendationsService } from './recommendations.service.ts';
import { UserRecommendationsController } from './user-recommendations.controller.ts';

@Module({
  imports: [AppConfigsModule, WorksModule],
  controllers: [
    PublicRecommendationsController,
    UserRecommendationsController,
    AdminRecommendationsController,
  ],
  providers: [
    RecommendationsRepository,
    RecommendationsMapper,
    RecommendationStoreService,
    RecommendationConfigService,
    RecommendationHeatService,
    RecommendationMetricsService,
    LatestRecallService,
    HotRecallService,
    {
      provide: RECALL_CHANNELS_TOKEN,
      inject: [HotRecallService, LatestRecallService],
      useFactory: (
        hotRecall: HotRecallService,
        latestRecall: LatestRecallService,
      ): Array<RecallChannel> => [hotRecall, latestRecall],
    },
    RecommendationsService,
  ],
  exports: [
    RecommendationConfigService,
    RecommendationHeatService,
    RecommendationMetricsService,
    RecommendationsService,
  ],
})
export class RecommendationsModule {}
