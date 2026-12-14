import { Injectable } from '@nestjs/common';

import { RecommendationStoreService } from './recommendation-store.service.ts';
import { RECOMMENDATION_LIMITS } from './recommendations.constants.ts';
import type {
  MixSlotResult,
  RecallCandidate,
  RecallChannel,
  RecallChannelResult,
  RecallContext,
} from './recommendations.constants.ts';

@Injectable()
export class HotRecallService implements RecallChannel {
  readonly source = 'hot' as const;
  readonly isFallback = false;
  readonly usesShortTermDedup = true;

  constructor(private readonly store: RecommendationStoreService) {}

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

  async commitState(ctx: RecallContext, consumedItems: Array<MixSlotResult>): Promise<void> {
    if (ctx.dryRun || !ctx.subject) return;

    const pushedHotIds = consumedItems
      .filter((item) => item.recallSource === this.source)
      .map((item) => item.workId);

    if (pushedHotIds.length === 0) return;

    await this.store.addShortTermDedup(
      ctx.subject.key,
      ctx.scope,
      pushedHotIds,
      ctx.config.recall.shortTermDedupTtlSec,
    );
  }
}
