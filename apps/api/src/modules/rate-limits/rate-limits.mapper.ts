import { Injectable } from '@nestjs/common';

import type {
  AppConfigDetail,
  AppConfigHistoryItem,
} from '#modules/app-configs/app-configs.service.ts';
import type {
  AdminRateLimitConfigState,
  AdminRateLimitLiveBudget,
  AdminRateLimitVersionItem,
} from '@moelian/contracts/admin';
import type { DynamicRateLimitConfig, RateLimitCatalogEntry } from '@moelian/contracts/common';

@Injectable()
export class RateLimitsMapper {
  toConfigState(
    detail: AppConfigDetail<DynamicRateLimitConfig>,
    catalog: ReadonlyArray<RateLimitCatalogEntry>,
    liveBudgets: Array<AdminRateLimitLiveBudget> = [],
  ): AdminRateLimitConfigState {
    return {
      activeVersion: detail.version,
      config: detail.value,
      catalog: [...catalog],
      liveBudgets,
      note: detail.note,
      operatorNickname: detail.operatorNickname,
      updatedAt: detail.updatedAt ? detail.updatedAt.toISOString() : null,
    };
  }

  toVersionItem(
    item: AppConfigHistoryItem<DynamicRateLimitConfig>,
    changedKeys: Array<string>,
    summary: string,
  ): AdminRateLimitVersionItem {
    return {
      version: item.version,
      isActive: item.isActive,
      config: item.value,
      changedKeys,
      summary,
      note: item.note,
      operatorNickname: item.operatorNickname,
      createdAt: item.createdAt.toISOString(),
    };
  }
}
