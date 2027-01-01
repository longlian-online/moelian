import { Injectable } from '@nestjs/common';

import type {
  AppConfigDetail,
  AppConfigHistoryItem,
} from '#modules/app-configs/app-configs.service.ts';
import type {
  AdminRateLimitConfigState,
  AdminRateLimitVersionItem,
} from '@moelian/contracts/admin';
import type { PublicRateLimitConfig } from '@moelian/contracts/common';

/** 访问防护限流映射器：将 AppConfig 快照转换为管理端契约 DTO。 */
@Injectable()
export class RateLimitsMapper {
  toConfigState(detail: AppConfigDetail<PublicRateLimitConfig>): AdminRateLimitConfigState {
    return {
      activeVersion: detail.version,
      config: detail.value,
      note: detail.note,
      operatorNickname: detail.operatorNickname,
      updatedAt: detail.updatedAt ? detail.updatedAt.toISOString() : null,
    };
  }

  toVersionItem(item: AppConfigHistoryItem<PublicRateLimitConfig>): AdminRateLimitVersionItem {
    return {
      version: item.version,
      isActive: item.isActive,
      config: item.value,
      note: item.note,
      operatorNickname: item.operatorNickname,
      createdAt: item.createdAt.toISOString(),
    };
  }
}
