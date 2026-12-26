import { Injectable } from '@nestjs/common';

import { RecommendationStoreService } from '#modules/recommendations/recommendation-store.service.ts';
import { RECOMMENDATION_LIMITS } from '#modules/recommendations/recommendations.constants.ts';
import type {
  RecallCandidate,
  RecallChannel,
  RecallChannelResult,
  RecallContext,
} from '#modules/recommendations/recommendations.constants.ts';

/** 热度路召回通道：从 Redis 分区热榜拉取候选并在内存中过滤长期排除与短期已推作品。 */
@Injectable()
export class HotRecallService implements RecallChannel {
  readonly source = 'hot' as const;
  readonly isFallback = false;
  readonly usesShortTermDedup = true;

  constructor(private readonly store: RecommendationStoreService) {}

  /** 按放大倍数从分区热榜拉取候选，并在内存中过滤长期排除集与短期已推集。 */
  async recall(ctx: RecallContext, targetCount: number): Promise<RecallChannelResult> {
    if (targetCount <= 0) {
      return { source: this.source, candidates: [] };
    }

    const fetchCount = Math.min(
      RECOMMENDATION_LIMITS.maxHotPoolFetch,
      Math.max(targetCount * ctx.config.recall.candidateMultiplier, targetCount),
    );
    const entries = await this.store.getHotLeaderboard(ctx.scope, fetchCount);
    const candidates: Array<RecallCandidate> = [];

    for (const entry of entries) {
      if (ctx.exclusions.has(entry.workId) || ctx.shortTermDedup.has(entry.workId)) {
        continue;
      }
      candidates.push({
        workId: entry.workId,
        source: this.source,
        score: entry.score,
      });
    }

    return { source: this.source, candidates };
  }
}
