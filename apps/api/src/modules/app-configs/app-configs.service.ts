import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import type { z } from 'zod';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { AppError } from '#infra/errors/app-error.ts';
import { AppLoggerService } from '#infra/observability/logger.service.ts';
import { REDIS_CLIENT } from '#infra/redis/redis.tokens.ts';
import type { DbClient, Prisma } from '@moelian/db';

const APP_CONFIG_REDIS_TTL_SEC = 24 * 60 * 60;

const CONFIG_WITH_OPERATOR_INCLUDE = {
  operator: {
    select: { nickname: true },
  },
} satisfies Prisma.AppConfigInclude;

export interface AppConfigValue<T> {
  version: number | null;
  value: T;
}

export interface AppConfigDetail<T> {
  version: number | null;
  value: T;
  note: string;
  operatorNickname: string | null;
  updatedAt: Date | null;
}

export interface AppConfigHistoryItem<T> {
  version: number;
  isActive: boolean;
  value: T;
  note: string;
  operatorNickname: string | null;
  createdAt: Date;
}

/** 通用动态 KV 配置服务：单表 append-only 快照（AppConfig）+ Redis Cache-Aside 读缓存。 */
@Injectable()
export class AppConfigsService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    @Inject(REDIS_CLIENT) private readonly redis: Redis | null,
    private readonly envConfig: AppConfigService,
    private readonly logger: AppLoggerService,
  ) {}

  private buildRedisKey(key: string): string {
    return `${this.envConfig.redis.keyPrefix}:app-config:${key}`;
  }

  private parseOrDefault<T>(raw: unknown, schema: z.ZodType<T>, defaultValue: T): T {
    const parsed = schema.safeParse(raw);
    return parsed.success ? parsed.data : defaultValue;
  }

  private warnRedis(op: string, key: string, error: unknown): void {
    this.logger.warn('动态配置 Redis 读写降级', {
      event: 'app_config.redis_degraded',
      op,
      key,
      error,
    });
  }

  async get<T>(key: string, schema: z.ZodType<T>, defaultValue: T): Promise<AppConfigValue<T>> {
    const redisHit = await this.readRedisCache(key);
    if (redisHit) {
      return {
        version: redisHit.version,
        value: this.parseOrDefault(redisHit.rawValue, schema, defaultValue),
      };
    }

    const row = await this.db.appConfig.findFirst({
      where: { key },
      orderBy: { version: 'desc' },
    });
    const resolved = row
      ? { version: row.version, rawValue: row.value }
      : { version: null, rawValue: defaultValue };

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
  ): Promise<AppConfigDetail<T>> {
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
  ): Promise<AppConfigDetail<T>> {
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

    await this.deleteRedisCache(key);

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
  ): Promise<{ items: Array<AppConfigHistoryItem<T>>; total: number }> {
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
  ): Promise<AppConfigDetail<T>> {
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
        APP_CONFIG_REDIS_TTL_SEC,
      );
    } catch (error: unknown) {
      this.warnRedis('set', key, error);
    }
  }

  private async deleteRedisCache(key: string): Promise<void> {
    if (!this.redis) return;
    try {
      await this.redis.del(this.buildRedisKey(key));
    } catch (error: unknown) {
      this.warnRedis('del', key, error);
    }
  }
}
