import { randomUUID } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { AppLoggerService } from '#infra/observability/logger.service.ts';
import { REDIS_CLIENT } from '#infra/redis/redis.tokens.ts';
import type { AdminRecommendationHeatMeta } from '@moelian/contracts/admin';
import { AdminRecommendationHeatMetaSchema } from '@moelian/contracts/admin';
import type { RecommendationScope } from '@moelian/contracts/common';
import type { DbClient } from '@moelian/db';
import { RecommendationExclusionReason } from '@moelian/db';

import {
  buildRecCursorKey,
  buildRecExclusionKey,
  buildRecHotKey,
  buildRecHotMetaKey,
  buildRecHotTmpKey,
  buildRecShortDedupKey,
  EXCLUSION_EMPTY_SENTINEL,
  RECOMMENDATION_CACHE_TTL,
} from './recommendations.constants.ts';
import type { LatestCursorState } from './recommendations.constants.ts';

export interface HotLeaderboardEntry {
  workId: number;
  score: number;
}

/** 推荐状态存储服务：封装热度榜、双指针游标、短期已推集与长期排除集的读写及 Redis 降级。 */
@Injectable()
export class RecommendationStoreService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    @Inject(REDIS_CLIENT) private readonly redis: Redis | null,
    private readonly appConfig: AppConfigService,
    private readonly logger: AppLoggerService,
  ) {}

  private get prefix(): string {
    return this.appConfig.redis.keyPrefix;
  }

  private warnRedis(op: string, error: unknown): void {
    this.logger.warn('推荐模块 Redis 读写降级', {
      event: 'recommendation.redis_degraded',
      op,
      error,
    });
  }

  /** 执行 Redis Pipeline 并显式校验子命令返回元组中的单条错误，避免部分失败被静默吞没。 */
  private async execPipeline(pipeline: ReturnType<Redis['pipeline']>, op: string): Promise<void> {
    const results = await pipeline.exec();
    if (!results) {
      throw new Error(`Redis pipeline returned null (${op})`);
    }
    for (const [err] of results) {
      if (err) {
        throw err;
      }
    }
  }

  /** 读取最近一次热度榜重算的元信息（计算时间、配置版本与各分区上榜数）。 */
  async getHeatMeta(): Promise<AdminRecommendationHeatMeta | null> {
    if (!this.redis) return null;
    try {
      const raw = await this.redis.get(buildRecHotMetaKey(this.prefix));
      if (!raw) return null;
      const parsed = AdminRecommendationHeatMetaSchema.safeParse(JSON.parse(raw));
      return parsed.success ? parsed.data : null;
    } catch (error: unknown) {
      this.warnRedis('getHeatMeta', error);
      return null;
    }
  }

  /** 通过临时 Key + RENAME 原子切换分区热榜，避免重算期间线上读到空榜。 */
  async replaceHotLeaderboard(
    scope: RecommendationScope,
    entries: Array<HotLeaderboardEntry>,
  ): Promise<void> {
    if (!this.redis) return;
    const targetKey = buildRecHotKey(this.prefix, scope);
    if (entries.length === 0) {
      try {
        await this.redis.del(targetKey);
      } catch (error: unknown) {
        this.warnRedis('clearHotLeaderboard', error);
      }
      return;
    }

    const tmpKey = buildRecHotTmpKey(this.prefix, scope, randomUUID());
    const zaddArgs: Array<string | number> = [];
    for (const entry of entries) {
      zaddArgs.push(entry.score, String(entry.workId));
    }

    try {
      const pipeline = this.redis.pipeline();
      pipeline.del(tmpKey);
      pipeline.zadd(tmpKey, ...zaddArgs);
      pipeline.expire(tmpKey, RECOMMENDATION_CACHE_TTL.hotLeaderboardSec);
      pipeline.rename(tmpKey, targetKey);
      await this.execPipeline(pipeline, 'replaceHotLeaderboard');
    } catch (error: unknown) {
      this.warnRedis('replaceHotLeaderboard', error);
    }
  }

  /** 写入最近一次热度榜重算元信息，过期时间与热榜保持一致。 */
  async setHeatMeta(meta: AdminRecommendationHeatMeta): Promise<void> {
    if (!this.redis) return;
    try {
      await this.redis.set(
        buildRecHotMetaKey(this.prefix),
        JSON.stringify(meta),
        'EX',
        RECOMMENDATION_CACHE_TTL.hotLeaderboardSec,
      );
    } catch (error: unknown) {
      this.warnRedis('setHeatMeta', error);
    }
  }

  /** 按分数倒序拉取分区热榜前 N 条作品及热度分；Redis 不可用时返回空列表触发最新路兜底。 */
  async getHotLeaderboard(
    scope: RecommendationScope,
    limit: number,
  ): Promise<Array<HotLeaderboardEntry>> {
    if (!this.redis || limit <= 0) return [];
    try {
      const raw = await this.redis.zrevrange(
        buildRecHotKey(this.prefix, scope),
        0,
        limit - 1,
        'WITHSCORES',
      );
      const entries: Array<HotLeaderboardEntry> = [];
      for (let i = 0; i + 1 < raw.length; i += 2) {
        const workId = Number(raw[i]);
        const score = Number(raw[i + 1]);
        if (Number.isInteger(workId) && workId > 0 && Number.isFinite(score)) {
          entries.push({ workId, score });
        }
      }
      return entries;
    } catch (error: unknown) {
      this.warnRedis('getHotLeaderboard', error);
      return [];
    }
  }

  /** 读取用户在指定分区下的最新路双指针（head / tail），未命中或数据损坏返回 null。 */
  async getLatestCursor(
    subjectKey: string,
    scope: RecommendationScope,
  ): Promise<LatestCursorState | null> {
    if (!this.redis) return null;
    try {
      const raw = await this.redis.hgetall(buildRecCursorKey(this.prefix, subjectKey, scope));
      if (!raw.head || !raw.tail) return null;
      const head = Number(raw.head);
      const tail = Number(raw.tail);
      if (!Number.isInteger(head) || !Number.isInteger(tail) || head <= 0 || tail <= 0) {
        return null;
      }
      return {
        head,
        tail,
        updatedAt: raw.updatedAt ?? new Date().toISOString(),
      };
    } catch (error: unknown) {
      this.warnRedis('getLatestCursor', error);
      return null;
    }
  }

  /** 写入并滑动续期最新路双指针（head / tail）。 */
  async setLatestCursor(
    subjectKey: string,
    scope: RecommendationScope,
    cursor: LatestCursorState,
  ): Promise<void> {
    if (!this.redis) return;
    const key = buildRecCursorKey(this.prefix, subjectKey, scope);
    try {
      const pipeline = this.redis.pipeline();
      pipeline.hset(key, {
        head: String(cursor.head),
        tail: String(cursor.tail),
        updatedAt: cursor.updatedAt,
      });
      pipeline.expire(key, RECOMMENDATION_CACHE_TTL.latestCursorSec);
      await this.execPipeline(pipeline, 'setLatestCursor');
    } catch (error: unknown) {
      this.warnRedis('setLatestCursor', error);
    }
  }

  /** 读取未过期的短期已推作品集合；以单条到期时间戳为 ZSET score，避免整 Key TTL 互相延长。 */
  async getShortTermDedup(
    subjectKey: string,
    scope: RecommendationScope,
    nowMs = Date.now(),
  ): Promise<Set<number>> {
    if (!this.redis) return new Set();
    const key = buildRecShortDedupKey(this.prefix, subjectKey, scope);
    try {
      const members = await this.redis.zrangebyscore(key, nowMs + 1, '+inf');
      const result = new Set<number>();
      for (const member of members) {
        const id = Number(member);
        if (Number.isInteger(id) && id > 0) {
          result.add(id);
        }
      }
      return result;
    } catch (error: unknown) {
      this.warnRedis('getShortTermDedup', error);
      return new Set();
    }
  }

  /** 写入本轮已下发作品至短期已推集，按单条到期时间戳存储并顺手清理已过期成员。 */
  async addShortTermDedup(
    subjectKey: string,
    scope: RecommendationScope,
    workIds: Array<number>,
    ttlSec: number,
    nowMs = Date.now(),
  ): Promise<void> {
    if (!this.redis || workIds.length === 0) return;
    const key = buildRecShortDedupKey(this.prefix, subjectKey, scope);
    const expireAtMs = nowMs + ttlSec * 1000;
    const args: Array<string | number> = [];
    for (const workId of workIds) {
      args.push(expireAtMs, String(workId));
    }

    try {
      const pipeline = this.redis.pipeline();
      pipeline.zremrangebyscore(key, '-inf', nowMs);
      pipeline.zadd(key, ...args);
      pipeline.expire(key, ttlSec + 60);
      await this.execPipeline(pipeline, 'addShortTermDedup');
    } catch (error: unknown) {
      this.warnRedis('addShortTermDedup', error);
    }
  }

  /** 长期排除集读穿透缓存：Redis 命中直接返回，未命中从 PG 真源重建并写入 7 天热缓存。 */
  async getLongTermExclusions(subjectKey: string): Promise<Set<number>> {
    const cacheKey = buildRecExclusionKey(this.prefix, subjectKey);
    if (this.redis) {
      try {
        const members = await this.redis.smembers(cacheKey);
        if (members.length > 0) {
          const cached = new Set<number>();
          for (const member of members) {
            // 跳过空集哨兵占位符（用于缓存「真源为空」防止每次请求穿透查 PG）。
            if (member === EXCLUSION_EMPTY_SENTINEL) continue;
            const id = Number(member);
            if (Number.isInteger(id) && id > 0) {
              cached.add(id);
            }
          }
          return cached;
        }
      } catch (error: unknown) {
        this.warnRedis('getLongTermExclusions', error);
      }
    }

    const rows = await this.db.recommendationExclusion.findMany({
      where: { subject_key: subjectKey },
      select: { work_id: true },
    });
    const exclusions = new Set(rows.map((row) => row.work_id));

    if (this.redis) {
      try {
        const cacheMembers =
          exclusions.size > 0
            ? Array.from(exclusions, (id) => String(id))
            : [EXCLUSION_EMPTY_SENTINEL];
        const pipeline = this.redis.pipeline();
        pipeline.del(cacheKey);
        pipeline.sadd(cacheKey, ...cacheMembers);
        pipeline.expire(cacheKey, RECOMMENDATION_CACHE_TTL.exclusionCacheSec);
        await this.execPipeline(pipeline, 'backfillLongTermExclusions');
      } catch (error: unknown) {
        this.warnRedis('backfillLongTermExclusions', error);
      }
    }

    return exclusions;
  }

  /** 将作品持久化写入 PG 长期排除表，并按 Cache-Aside 直接删除 Redis 热缓存以消除 EXISTS/SADD 过期竞态。 */
  async addLongTermExclusion(
    subjectKey: string,
    workId: number,
    reason: RecommendationExclusionReason = RecommendationExclusionReason.Dismissed,
  ): Promise<void> {
    await this.db.recommendationExclusion.upsert({
      where: {
        subject_key_work_id: {
          subject_key: subjectKey,
          work_id: workId,
        },
      },
      create: {
        subject_key: subjectKey,
        work_id: workId,
        reason,
      },
      update: {
        reason,
      },
    });

    if (!this.redis) return;
    try {
      await this.redis.del(buildRecExclusionKey(this.prefix, subjectKey));
    } catch (error: unknown) {
      this.warnRedis('invalidateLongTermExclusion', error);
    }
  }
}
