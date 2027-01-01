import { Injectable } from '@nestjs/common';

import { AppError } from '#infra/errors/app-error.ts';
import { AppConfigsService } from '#modules/app-configs/app-configs.service.ts';
import { collectRateLimitCatalog, contract } from '@moelian/contracts';
import type {
  AdminRateLimitConfigState,
  AdminRateLimitConfigUpdateBody,
  AdminRateLimitVersionsOutput,
  AdminRateLimitVersionsQuery,
} from '@moelian/contracts/admin';
import {
  areRateLimitRulesEqual,
  DEFAULT_DYNAMIC_RATE_LIMIT_CONFIG,
  DEFAULT_GLOBAL_RATE_LIMIT_RULE,
  DynamicRateLimitConfigSchema,
  GLOBAL_DEFAULT_RULE_KEY,
} from '@moelian/contracts/common';
import type {
  DynamicRateLimitConfig,
  RateLimitCatalogEntry,
  RateLimitRule,
} from '@moelian/contracts/common';

import {
  computeChangedRuleKeys,
  formatDynamicRateLimitSummary,
} from './rate-limit-bucket.helper.ts';
import { RATE_LIMIT_CONFIG_KEY, RATE_LIMIT_LOCAL_CACHE_TTL_MS } from './rate-limits.constants.ts';
import { RateLimitsMapper } from './rate-limits.mapper.ts';

interface CachedRateLimitConfig {
  version: number | null;
  config: DynamicRateLimitConfig;
}

@Injectable()
export class RateLimitConfigService {
  readonly catalog: ReadonlyArray<RateLimitCatalogEntry>;
  readonly catalogByKey: ReadonlyMap<string, RateLimitCatalogEntry>;

  private localCache: CachedRateLimitConfig | null = null;
  private localCachedAtMs: number | null = null;

  constructor(
    private readonly appConfigs: AppConfigsService,
    private readonly mapper: RateLimitsMapper,
  ) {
    this.catalog = collectRateLimitCatalog(contract);
    this.catalogByKey = new Map(this.catalog.map((entry) => [entry.ruleKey, entry]));
  }

  getCatalogEntryOrThrow(ruleKey: string): RateLimitCatalogEntry {
    const entry = this.catalogByKey.get(ruleKey);
    if (!entry) {
      throw new AppError('BAD_REQUEST', `未知的限流策略键: ${ruleKey}`);
    }
    return entry;
  }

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
      DynamicRateLimitConfigSchema,
      DEFAULT_DYNAMIC_RATE_LIMIT_CONFIG,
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
      DynamicRateLimitConfigSchema,
      DEFAULT_DYNAMIC_RATE_LIMIT_CONFIG,
    );
    return this.mapper.toConfigState(detail, this.catalog);
  }

  async updateConfig(
    body: AdminRateLimitConfigUpdateBody,
    operatorId: number,
  ): Promise<AdminRateLimitConfigState> {
    const normalizedConfig = this.normalizeAndValidateConfig(body.config);
    const detail = await this.appConfigs.set(RATE_LIMIT_CONFIG_KEY, normalizedConfig, {
      schema: DynamicRateLimitConfigSchema,
      note: body.note,
      operatorId,
      expectedVersion: body.expectedVersion,
    });
    this.localCache = {
      version: detail.version,
      config: detail.value,
    };
    this.localCachedAtMs = performance.now();
    return this.mapper.toConfigState(detail, this.catalog);
  }

  async listVersions(query: AdminRateLimitVersionsQuery): Promise<AdminRateLimitVersionsOutput> {
    const { items, total } = await this.appConfigs.listHistory(
      RATE_LIMIT_CONFIG_KEY,
      DynamicRateLimitConfigSchema,
      DEFAULT_DYNAMIC_RATE_LIMIT_CONFIG,
      { page: query.page, limit: query.limit },
    );
    return {
      items: items.map((item, index) => {
        const previous = items[index + 1]?.value ?? DEFAULT_DYNAMIC_RATE_LIMIT_CONFIG;
        const changedKeys = computeChangedRuleKeys(previous, item.value);
        const summary = formatDynamicRateLimitSummary(item.value, this.catalogByKey, changedKeys);
        return this.mapper.toVersionItem(item, changedKeys, summary);
      }),
      total,
    };
  }

  async rollbackToVersion(
    targetVersion: number,
    operatorId: number,
  ): Promise<AdminRateLimitConfigState> {
    const detail = await this.appConfigs.rollback(RATE_LIMIT_CONFIG_KEY, targetVersion, {
      schema: DynamicRateLimitConfigSchema,
      defaultValue: DEFAULT_DYNAMIC_RATE_LIMIT_CONFIG,
      operatorId,
    });
    this.localCache = {
      version: detail.version,
      config: detail.value,
    };
    this.localCachedAtMs = performance.now();
    return this.mapper.toConfigState(detail, this.catalog);
  }

  private normalizeAndValidateConfig(input: DynamicRateLimitConfig): DynamicRateLimitConfig {
    const cleanedOverrides: Record<string, RateLimitRule> = {};
    for (const [ruleKey, rule] of Object.entries(input.overrides)) {
      const entry = this.getCatalogEntryOrThrow(ruleKey);
      if (
        ruleKey === GLOBAL_DEFAULT_RULE_KEY &&
        areRateLimitRulesEqual(rule, DEFAULT_GLOBAL_RATE_LIMIT_RULE)
      ) {
        continue;
      }
      if (entry.hasExplicitDefault && areRateLimitRulesEqual(rule, entry.defaultRule)) {
        continue;
      }
      cleanedOverrides[ruleKey] = rule;
    }

    return {
      schemaVersion: 1,
      overrides: cleanedOverrides,
    };
  }
}
