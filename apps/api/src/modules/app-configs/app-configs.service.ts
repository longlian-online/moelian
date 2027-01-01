import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import type { z } from 'zod';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { AppError } from '#infra/errors/app-error.ts';
import { AppLoggerService } from '#infra/observability/logger.service.ts';
import { REDIS_CLIENT } from '#infra/redis/redis.tokens.ts';
import { isUniqueConstraintError, Prisma } from '@moelian/db';
import type { DbClient } from '@moelian/db';

const APP_CONFIG_REDIS_TTL_SEC = 24 * 60 * 60;
const MAX_VERSION_CONFLICT_RETRIES = 3;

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

  /** 按 Cache-Aside 读取生效配置：先查 Redis，未命中回源 PG 并回填缓存；空库回落默认值。 */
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

  /** 直查 PG 返回当前生效配置的完整元信息（版本号、备注、操作人与更新时间），供后台详情页展示。 */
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

  /** 校验并追加写入新版本配置快照（version + 1），事务提交后主动删除 Redis 缓存防并发乱序覆写。 */
  async set<T>(
    key: string,
    value: T,
    options: {
      schema: z.ZodType<T>;
      note?: string;
      operatorId?: number;
      expectedVersion?: number | null;
    },
  ): Promise<AppConfigDetail<T>> {
    const validated = options.schema.parse(value);
    const note = options.note ?? '';
    const operatorId = options.operatorId ?? null;

    let created: Prisma.AppConfigGetPayload<{
      include: typeof CONFIG_WITH_OPERATOR_INCLUDE;
    }> | null = null;

    for (let attempt = 0; attempt < MAX_VERSION_CONFLICT_RETRIES; attempt += 1) {
      try {
        // oxlint-disable-next-line eslint/no-await-in-loop -- 唯一键并发冲突有界乐观重试
        created = await this.db.$transaction(async (tx) => {
          await tx.$executeRaw(
            Prisma.sql`SELECT pg_advisory_xact_lock(hashtext('app_config'), hashtext(${key}))`,
          );
          const latest = await tx.appConfig.findFirst({
            where: { key },
            select: { version: true },
            orderBy: { version: 'desc' },
          });
          const currentVersion = latest?.version ?? null;
          if (options.expectedVersion !== undefined && options.expectedVersion !== currentVersion) {
            throw new AppError('CONFIG_VERSION_CONFLICT');
          }
          const nextVersion = (currentVersion ?? 0) + 1;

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
        break;
      } catch (error: unknown) {
        if (isUniqueConstraintError(error) && attempt < MAX_VERSION_CONFLICT_RETRIES - 1) {
          continue;
        }
        if (isUniqueConstraintError(error)) {
          throw new AppError('CONFIG_VERSION_CONFLICT');
        }
        throw error;
      }
    }

    if (!created) {
      throw new AppError('CONFIG_VERSION_CONFLICT');
    }

    await this.deleteRedisCache(key);

    return {
      version: created.version,
      value: validated,
      note: created.note,
      operatorNickname: created.operator?.nickname ?? null,
      updatedAt: created.created_at,
    };
  }

  /** 按版本号倒序分页查询指定配置键的历史快照，并标记最新版本为当前生效态。 */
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

  /** 读取目标历史版本并追加发布为最新版本号，保留完整不可变审计链。 */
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
