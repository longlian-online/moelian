import { Injectable } from '@nestjs/common';

import type {
  AppConfigDetail,
  AppConfigHistoryItem,
} from '#modules/app-configs/app-configs.service.ts';
import type {
  AdminRecommendationConfigState,
  AdminRecommendationFeedPreviewItem,
  AdminRecommendationFeedPreviewRun,
  AdminRecommendationHeatMeta,
  AdminRecommendationPreviewWork,
  AdminRecommendationVersionItem,
} from '@moelian/contracts/admin';
import type { RecommendationConfig } from '@moelian/contracts/common';
import type { PublicWorkSummary } from '@moelian/contracts/public';

import type { MixSlotResult } from './recommendations.constants.ts';

@Injectable()
export class RecommendationsMapper {
  toConfigState(
    detail: AppConfigDetail<RecommendationConfig>,
    heatMeta: AdminRecommendationHeatMeta | null,
  ): AdminRecommendationConfigState {
    return {
      activeVersion: detail.version,
      config: detail.value,
      note: detail.note,
      operatorNickname: detail.operatorNickname,
      updatedAt: detail.updatedAt ? detail.updatedAt.toISOString() : null,
      heatMeta,
    };
  }

  toVersionItem(item: AppConfigHistoryItem<RecommendationConfig>): AdminRecommendationVersionItem {
    return {
      version: item.version,
      isActive: item.isActive,
      config: item.value,
      note: item.note,
      operatorNickname: item.operatorNickname,
      createdAt: item.createdAt.toISOString(),
    };
  }

  toPreviewWork(work: PublicWorkSummary): AdminRecommendationPreviewWork {
    return {
      id: work.id,
      title: work.title,
      author: work.author,
      coverUrl: work.coverUrl,
      contentType: work.contentType,
    };
  }

  toPreviewFeedRun(
    slots: Array<MixSlotResult>,
    workMap: ReadonlyMap<number, PublicWorkSummary>,
  ): AdminRecommendationFeedPreviewRun {
    const items: Array<AdminRecommendationFeedPreviewItem> = [];
    const sourceCounts = { latest: 0, hot: 0, interest: 0 };
    let fallbackCount = 0;

    for (const slot of slots) {
      const work = workMap.get(slot.workId);
      if (!work) continue;

      sourceCounts[slot.recallSource] += 1;
      if (slot.isFallback) fallbackCount += 1;

      items.push({
        position: items.length + 1,
        work: this.toPreviewWork(work),
        recallSource: slot.recallSource,
        intendedSource: slot.intendedSource,
        isFallback: slot.isFallback,
        score: slot.score,
      });
    }

    return { items, sourceCounts, fallbackCount };
  }
}
