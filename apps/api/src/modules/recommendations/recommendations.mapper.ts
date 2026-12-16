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

/** 推荐数据映射器：将内部配置快照、混排槽位与作品摘要转换为管理端/公开端契约 DTO。 */
@Injectable()
export class RecommendationsMapper {
  /** 组装管理端配置详情状态与最近一次热度榜计算元信息。 */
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

  /** 将单条配置历史记录映射为管理端版本列表项。 */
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

  /** 提取推荐流与热度榜预览所需的轻量作品展示字段。 */
  toPreviewWork(work: PublicWorkSummary): AdminRecommendationPreviewWork {
    return {
      id: work.id,
      title: work.title,
      author: work.author,
      coverUrl: work.coverUrl,
      contentType: work.contentType,
    };
  }

  /** 组装沙盒预览单侧结果：剔除已下架作品后重排连续 position，并汇总各通道占比与兜底数。 */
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
