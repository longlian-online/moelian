import { Injectable } from '@nestjs/common';

import { AppConfigsService } from '#modules/app-configs/app-configs.service.ts';
import type {
  AdminRateLimitConfigState,
  AdminRateLimitConfigUpdateBody,
  AdminRateLimitVersionsOutput,
  AdminRateLimitVersionsQuery,
} from '@moelian/contracts/admin';
import {
  DEFAULT_PUBLIC_RATE_LIMIT_CONFIG,
  PublicRateLimitConfigSchema,
} from '@moelian/contracts/common';
import type { PublicRateLimitConfig } from '@moelian/contracts/common';

import { RATE_LIMIT_CONFIG_KEY, RATE_LIMIT_LOCAL_CACHE_TTL_MS } from './rate-limits.constants.ts';
import { RateLimitsMapper } from './rate-limits.mapper.ts';

interface CachedRateLimitConfig {
  version: number | null;
  config: PublicRateLimitConfig;
}

/** 访问防护限流配置服务：封装动态参数读写、5 秒本地短缓存、版本历史与一键回滚。 */
@Injectable()
export class RateLimitConfigService {
  private localCache: CachedRateLimitConfig | null = null;
  private localCachedAtMs: number | null = null;

  constructor(
    private readonly appConfigs: AppConfigsService,
    private readonly mapper: RateLimitsMapper,
  ) {}

  async getActiveConfig(): Promise<CachedRateLimitConfig> {
    const nowMono = performance.now();
    if (
      this.localCache !== null &&
      this.localCachedAtMs !== null &&
      nowMono - this.localCachedAtMs < RATE_LIMIT_LOCAL_CACHE_TTL_MS
    ) {
      return this.localCache;
    }

    const resolved = await this.appConfigs.get(
      RATE_LIMIT_CONFIG_KEY,
      PublicRateLimitConfigSchema,
      DEFAULT_PUBLIC_RATE_LIMIT_CONFIG,
    );
    const snapshot: CachedRateLimitConfig = {
      version: resolved.version,
      config: resolved.value,
    };
    this.localCache = snapshot;
    this.localCachedAtMs = performance.now();
    return snapshot;
  }

  async getAdminConfigState(): Promise<AdminRateLimitConfigState> {
    const detail = await this.appConfigs.getDetail(
      RATE_LIMIT_CONFIG_KEY,
      PublicRateLimitConfigSchema,
      DEFAULT_PUBLIC_RATE_LIMIT_CONFIG,
    );
    return this.mapper.toConfigState(detail);
  }

  async updateConfig(
    body: AdminRateLimitConfigUpdateBody,
    operatorId: number,
  ): Promise<AdminRateLimitConfigState> {
    const detail = await this.appConfigs.set(RATE_LIMIT_CONFIG_KEY, body.config, {
      schema: PublicRateLimitConfigSchema,
      note: body.note,
      operatorId,
    });
    this.localCache = {
      version: detail.version,
      config: detail.value,
    };
    this.localCachedAtMs = performance.now();
    return this.mapper.toConfigState(detail);
  }

  async listVersions(query: AdminRateLimitVersionsQuery): Promise<AdminRateLimitVersionsOutput> {
    const { items, total } = await this.appConfigs.listHistory(
      RATE_LIMIT_CONFIG_KEY,
      PublicRateLimitConfigSchema,
      DEFAULT_PUBLIC_RATE_LIMIT_CONFIG,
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
  ): Promise<AdminRateLimitConfigState> {
    const detail = await this.appConfigs.rollback(RATE_LIMIT_CONFIG_KEY, targetVersion, {
      schema: PublicRateLimitConfigSchema,
      defaultValue: DEFAULT_PUBLIC_RATE_LIMIT_CONFIG,
      operatorId,
    });
    this.localCache = {
      version: detail.version,
      config: detail.value,
    };
    this.localCachedAtMs = performance.now();
    return this.mapper.toConfigState(detail);
  }
}
