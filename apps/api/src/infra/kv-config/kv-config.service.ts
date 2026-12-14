import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import type { z } from 'zod';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { AppError } from '#infra/errors/app-error.ts';
import { AppLoggerService } from '#infra/observability/logger.service.ts';
import { REDIS_CLIENT } from '#infra/redis/redis.tokens.ts';
import type { DbClient, Prisma } from '@moelian/db';

const KV_REDIS_TTL_SEC = 300;
const KV_LOCAL_TTL_MS = 10_000;

const CONFIG_WITH_OPERATOR_INCLUDE = {
  operator: {
    select: { nickname: true },
  },
} satisfies Prisma.AppConfigInclude;

export interface KvConfigValue<T> {
  version: number | null;
  value: T;
}

export interface KvConfigDetail<T> {
  version: number | null;
  value: T;
  note: string;
  operatorNickname: string | null;
  updatedAt: Date | null;
}

export interface KvConfigHistoryItem<T> {
  version: number;
  isActive: boolean;
  value: T;
  note: string;
  operatorNickname: string | null;
  createdAt: Date;
}

interface LocalCacheEntry {
  version: number | null;
  rawValue: unknown;
  expiresAtMs: number;
}

/** 通用动态 KV 配置底座：单表 append-only 快照（AppConfig）+ Redis/进程内双层读缓存与降级。 */
@Injectable()
export class KvConfigService {
  private readonly localCache = new Map<string, LocalCacheEntry>();

  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    @Inject(REDIS_CLIENT) private readonly redis: Redis | null,
    private readonly appConfig: AppConfigService,
    private readonly logger: AppLoggerService,
  ) {}

  private buildRedisKey(key: string): string {
    return `${this.appConfig.redis.keyPrefix}:kv-config:${key}`;
  }

  private parseOrDefault<T>(raw: unknown, schema: z.ZodType<T>, defaultValue: T): T {
    const parsed = schema.safeParse(raw);
    return parsed.success ? parsed.data : defaultValue;
  }

  private warnRedis(op: string, key: string, error: unknown): void {
    this.logger.warn('通用 KV 配置 Redis 读写降级', {
      event: 'kv_config.redis_degraded',
      op,
      key,
      error,
    });
  }

  async get<T>(key: string, schema: z.ZodType<T>, defaultValue: T): Promise<KvConfigValue<T>> {
    const now = Date.now();
    const redisHit = await this.readRedisCache(key);
    if (redisHit) {
      this.localCache.set(key, {
        version: redisHit.version,
        rawValue: redisHit.rawValue,
        expiresAtMs: now + KV_LOCAL_TTL_MS,
      });
      return {
        version: redisHit.version,
        value: this.parseOrDefault(redisHit.rawValue, schema, defaultValue),
      };
    }

    const localHit = this.localCache.get(key);
    if (localHit && localHit.expiresAtMs > now) {
      return {
        version: localHit.version,
        value: this.parseOrDefault(localHit.rawValue, schema, defaultValue),
      };
    }

    const row = await this.db.appConfig.findFirst({
      where: { key },
      orderBy: { version: 'desc' },
    });
    const resolved = row
      ? { version: row.version, rawValue: row.value }
      : { version: null, rawValue: defaultValue };

    this.localCache.set(key, {
      ...resolved,
      expiresAtMs: now + KV_LOCAL_TTL_MS,
    });
    await this.writeRedisCache(key, resolved);

    return {
      version: resolved.version,
      value: this.parseOrDefault(resolved.rawValue, schema, defaultValue),
    };
  }

  async getDetail<T>(
    key: string,
    schema: z.ZodType<T>,
    defaultValue: T,
  ): Promise<KvConfigDetail<T>> {
    const row = await this.db.appConfig.findFirst({
      where: { key },
      include: CONFIG_WITH_OPERATOR_INCLUDE,
      orderBy: { version: 'desc' },
    });
    if (!row) {
      return {
        version: null,
        value: defaultValue,
        note: '',
        operatorNickname: null,
        updatedAt: null,
      };
    }

    return {
      version: row.version,
      value: this.parseOrDefault(row.value, schema, defaultValue),
      note: row.note,
      operatorNickname: row.operator?.nickname ?? null,
      updatedAt: row.created_at,
    };
  }

  async set<T>(
    key: string,
    value: T,
    options: {
      schema: z.ZodType<T>;
      note?: string;
      operatorId?: number;
    },
  ): Promise<KvConfigDetail<T>> {
    const validated = options.schema.parse(value);
    const note = options.note ?? '';
    const operatorId = options.operatorId ?? null;

    const created = await this.db.$transaction(async (tx) => {
      const latest = await tx.appConfig.findFirst({
        where: { key },
        select: { version: true },
        orderBy: { version: 'desc' },
      });
      const nextVersion = (latest?.version ?? 0) + 1;

      return tx.appConfig.create({
        data: {
          key,
          version: nextVersion,
          value: validated as Prisma.InputJsonValue,
          note,
          operator_id: operatorId,
        },
        include: CONFIG_WITH_OPERATOR_INCLUDE,
      });
    });

    const cachePayload = { version: created.version, rawValue: validated };
    this.localCache.set(key, {
      ...cachePayload,
      expiresAtMs: Date.now() + KV_LOCAL_TTL_MS,
    });
    await this.writeRedisCache(key, cachePayload);

    return {
      version: created.version,
      value: validated,
      note: created.note,
      operatorNickname: created.operator?.nickname ?? null,
      updatedAt: created.created_at,
    };
  }

  async listHistory<T>(
    key: string,
    schema: z.ZodType<T>,
    defaultValue: T,
    pagination: { page: number; limit: number },
  ): Promise<{ items: Array<KvConfigHistoryItem<T>>; total: number }> {
    const skip = (pagination.page - 1) * pagination.limit;
    const [latest, rows, total] = await Promise.all([
      this.db.appConfig.findFirst({
        where: { key },
        select: { version: true },
        orderBy: { version: 'desc' },
      }),
      this.db.appConfig.findMany({
        where: { key },
        include: CONFIG_WITH_OPERATOR_INCLUDE,
        orderBy: { version: 'desc' },
        skip,
        take: pagination.limit,
      }),
      this.db.appConfig.count({ where: { key } }),
    ]);

    const activeVersion = latest?.version ?? null;
    return {
      items: rows.map((row) => ({
        version: row.version,
        isActive: activeVersion === row.version,
        value: this.parseOrDefault(row.value, schema, defaultValue),
        note: row.note,
        operatorNickname: row.operator?.nickname ?? null,
        createdAt: row.created_at,
      })),
      total,
    };
  }

  async rollback<T>(
    key: string,
    targetVersion: number,
    options: {
      schema: z.ZodType<T>;
      defaultValue: T;
      operatorId?: number;
    },
  ): Promise<KvConfigDetail<T>> {
    const target = await this.db.appConfig.findUnique({
      where: {
        key_version: {
          key,
          version: targetVersion,
        },
      },
    });
    if (!target) {
      throw new AppError('NOT_FOUND', `配置版本 v${targetVersion} 不存在`);
    }

    const parsedValue = this.parseOrDefault(target.value, options.schema, options.defaultValue);
    return this.set(key, parsedValue, {
      schema: options.schema,
      note: `回滚至 v${targetVersion}`,
      operatorId: options.operatorId,
    });
  }

  private async readRedisCache(
    key: string,
  ): Promise<{ version: number | null; rawValue: unknown } | null> {
    if (!this.redis) return null;
    try {
      const raw = await this.redis.get(this.buildRedisKey(key));
      if (!raw) return null;
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed !== 'object' || parsed === null || !('rawValue' in parsed)) return null;
      const version =
        'version' in parsed && typeof parsed.version === 'number' ? parsed.version : null;
      return { version, rawValue: parsed.rawValue };
    } catch (error: unknown) {
      this.warnRedis('get', key, error);
      return null;
    }
  }

  private async writeRedisCache(
    key: string,
    payload: { version: number | null; rawValue: unknown },
  ): Promise<void> {
    if (!this.redis) return;
    try {
      await this.redis.set(
        this.buildRedisKey(key),
        JSON.stringify(payload),
        'EX',
        KV_REDIS_TTL_SEC,
      );
    } catch (error: unknown) {
      this.warnRedis('set', key, error);
    }
  }
}
