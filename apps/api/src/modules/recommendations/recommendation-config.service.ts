import { Injectable } from '@nestjs/common';

import { AppConfigsService } from '#modules/app-configs/app-configs.service.ts';
import type {
  AdminRecommendationConfigState,
  AdminRecommendationConfigUpdateBody,
  AdminRecommendationVersionsOutput,
  AdminRecommendationVersionsQuery,
} from '@moelian/contracts/admin';
import {
  DEFAULT_RECOMMENDATION_CONFIG,
  RecommendationConfigSchema,
} from '@moelian/contracts/common';
import type { RecommendationConfig } from '@moelian/contracts/common';

import { RecommendationStoreService } from './recommendation-store.service.ts';
import { RECOMMENDATION_CONFIG_KEY } from './recommendations.constants.ts';
import { RecommendationsMapper } from './recommendations.mapper.ts';

/** 推荐配置服务：封装推荐参数读写、版本历史查询与一键回滚，并附带热度榜元信息。 */
@Injectable()
export class RecommendationConfigService {
  constructor(
    private readonly appConfigs: AppConfigsService,
    private readonly store: RecommendationStoreService,
    private readonly mapper: RecommendationsMapper,
  ) {}

  async getActiveConfig(): Promise<{ version: number | null; config: RecommendationConfig }> {
    const resolved = await this.appConfigs.get(
      RECOMMENDATION_CONFIG_KEY,
      RecommendationConfigSchema,
      DEFAULT_RECOMMENDATION_CONFIG,
    );
    return {
      version: resolved.version,
      config: resolved.value,
    };
  }

  async getAdminConfigState(): Promise<AdminRecommendationConfigState> {
    const [detail, heatMeta] = await Promise.all([
      this.appConfigs.getDetail(
        RECOMMENDATION_CONFIG_KEY,
        RecommendationConfigSchema,
        DEFAULT_RECOMMENDATION_CONFIG,
      ),
      this.store.getHeatMeta(),
    ]);
    return this.mapper.toConfigState(detail, heatMeta);
  }

  async updateConfig(
    body: AdminRecommendationConfigUpdateBody,
    operatorId: number,
  ): Promise<AdminRecommendationConfigState> {
    const detail = await this.appConfigs.set(RECOMMENDATION_CONFIG_KEY, body.config, {
      schema: RecommendationConfigSchema,
      note: body.note,
      operatorId,
    });
    const heatMeta = await this.store.getHeatMeta();
    return this.mapper.toConfigState(detail, heatMeta);
  }

  async listVersions(
    query: AdminRecommendationVersionsQuery,
  ): Promise<AdminRecommendationVersionsOutput> {
    const { items, total } = await this.appConfigs.listHistory(
      RECOMMENDATION_CONFIG_KEY,
      RecommendationConfigSchema,
      DEFAULT_RECOMMENDATION_CONFIG,
      { page: query.page, limit: query.limit },
    );
    return {
      items: items.map((item) => this.mapper.toVersionItem(item)),
      total,
    };
  }

  async rollbackToVersion(
    targetVersion: number,
    operatorId: number,
  ): Promise<AdminRecommendationConfigState> {
    const detail = await this.appConfigs.rollback(RECOMMENDATION_CONFIG_KEY, targetVersion, {
      schema: RecommendationConfigSchema,
      defaultValue: DEFAULT_RECOMMENDATION_CONFIG,
      operatorId,
    });
    const heatMeta = await this.store.getHeatMeta();
    return this.mapper.toConfigState(detail, heatMeta);
  }
}
