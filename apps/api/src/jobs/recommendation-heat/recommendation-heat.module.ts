import { Module } from '@nestjs/common';

import { RecommendationsModule } from '#modules/recommendations/recommendations.module.ts';

import { RecommendationHeatScheduler } from './recommendation-heat.scheduler.ts';

@Module({
  imports: [RecommendationsModule],
  providers: [RecommendationHeatScheduler],
})
export class RecommendationHeatModule {}
