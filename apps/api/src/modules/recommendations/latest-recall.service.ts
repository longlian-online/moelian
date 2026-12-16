import { Injectable } from '@nestjs/common';

import { RecommendationStoreService } from './recommendation-store.service.ts';
import { RECOMMENDATION_LIMITS } from './recommendations.constants.ts';
import type {
  LatestCursorState,
  MixSlotResult,
  RecallCandidate,
  RecallChannel,
  RecallChannelResult,
  RecallContext,
} from './recommendations.constants.ts';
import { RecommendationsRepository } from './recommendations.repository.ts';

/** 标记候选来自双指针窗口的哪一段，供 commitState 精确区分应推进 head 还是 tail。 */
type LatestSegment = 'init' | 'new' | 'old' | 'wrap';

/** 最新路单次召回的私有扫描上下文，在 recall / recallFallback / commitState 之间传递。 */
interface LatestScanMeta {
  mode: 'init' | 'window';
  previousCursor: LatestCursorState | null;
  segmentsByWorkId: Record<number, LatestSegment>;
  exhaustedNewMaxId: number | null;
  wrappedToHead: boolean;
  lastDescScannedId: number | null;
}

/** 将单次 DB 批量拉取行数限制在 [20, maxLatestBatchSize]，兼顾查询往返次数与过度扫描开销。 */
const clampBatchSize = (desired: number): number =>
  Math.min(RECOMMENDATION_LIMITS.maxLatestBatchSize, Math.max(20, desired));

/** 最新路召回通道：基于作品自增 ID 双指针直查数据库，同时承担全站兜底补齐。 */
@Injectable()
export class LatestRecallService implements RecallChannel {
  readonly source = 'latest' as const;
  readonly isFallback = true;
  readonly usesShortTermDedup = false;

  constructor(
    private readonly repository: RecommendationsRepository,
    private readonly store: RecommendationStoreService,
  ) {}

  /** 按双指针窗口召回最新路候选：新作优先左移 head，积压超阈值重置队头，不足右移 tail 并在触底时单次回卷。 */
  async recall(ctx: RecallContext, targetCount: number): Promise<RecallChannelResult> {
    const desiredCount = Math.max(1, targetCount * ctx.config.recall.candidateMultiplier);
    const cursor = ctx.subject
      ? await this.store.getLatestCursor(ctx.subject.key, ctx.scope)
      : null;

    if (!cursor) {
      return this.scanFromHead(ctx, desiredCount, null);
    }

    const resetThreshold = ctx.config.latest.backlogResetThreshold;
    const backlogCount = await this.repository.countNewPublishedWorksCapped({
      contentType: ctx.contentType,
      gtId: cursor.head,
      cap: resetThreshold + 1,
    });

    // 积压超过阈值（如长期未访问）时直接重置到队头，避免被大量旧新作卡住。
    if (backlogCount > resetThreshold) {
      return this.scanFromHead(ctx, desiredCount, cursor);
    }

    const candidates: Array<RecallCandidate> = [];
    const seenIds = new Set<number>();
    const segmentsByWorkId: Record<number, LatestSegment> = {};
    let exhaustedNewMaxId: number | null = null;
    let wrappedToHead = false;
    let lastDescScannedId: number | null = cursor.tail;

    if (backlogCount > 0) {
      const newScan = await this.scanNewWorks(ctx, cursor.head, desiredCount, seenIds);
      for (const workId of newScan.ids) {
        candidates.push({ workId, source: this.source });
        segmentsByWorkId[workId] = 'new';
      }
      if (newScan.exhausted && newScan.maxScannedId !== null) {
        exhaustedNewMaxId = newScan.maxScannedId;
      }
    }

    if (candidates.length < desiredCount) {
      const oldScan = await this.scanDescRange(
        ctx,
        { ltId: cursor.tail },
        desiredCount - candidates.length,
        seenIds,
      );
      for (const workId of oldScan.ids) {
        candidates.push({ workId, source: this.source });
        segmentsByWorkId[workId] = 'old';
      }
      lastDescScannedId = oldScan.minScannedId ?? lastDescScannedId;

      // tail 触底且候选仍不足时，单次请求最多回卷一次至 head 重新向后扫描，防止全库已排除时死循环。
      if (oldScan.exhausted && candidates.length < desiredCount) {
        wrappedToHead = true;
        const wrapHead = exhaustedNewMaxId ?? cursor.head;
        const wrapScan = await this.scanDescRange(
          ctx,
          { lteId: wrapHead },
          desiredCount - candidates.length,
          seenIds,
        );
        for (const workId of wrapScan.ids) {
          candidates.push({ workId, source: this.source });
          segmentsByWorkId[workId] = 'wrap';
        }
        lastDescScannedId = wrapScan.minScannedId ?? lastDescScannedId;
      }
    }

    const meta: LatestScanMeta = {
      mode: 'window',
      previousCursor: cursor,
      segmentsByWorkId,
      exhaustedNewMaxId,
      wrappedToHead,
      lastDescScannedId,
    };
    return {
      source: this.source,
      candidates,
      meta: { latest: meta },
    };
  }

  /** 混排阶段其他通道不足且初次预捞池耗尽时，顺着上次扫描边界继续补拉兜底候选。 */
  async recallFallback(
    ctx: RecallContext,
    neededCount: number,
    alreadySelectedIds: ReadonlySet<number>,
    previousMeta?: Record<string, unknown>,
  ): Promise<RecallChannelResult> {
    if (neededCount <= 0) {
      return { source: this.source, candidates: [], meta: previousMeta };
    }

    const existingMeta = this.extractMeta(previousMeta);
    const seenIds = new Set<number>(alreadySelectedIds);
    const segmentsByWorkId: Record<number, LatestSegment> = existingMeta
      ? { ...existingMeta.segmentsByWorkId }
      : {};

    const startLtId = existingMeta?.lastDescScannedId ?? undefined;
    const scan = await this.scanDescRange(
      ctx,
      startLtId !== undefined ? { ltId: startLtId } : {},
      neededCount,
      seenIds,
    );

    const candidates: Array<RecallCandidate> = [];
    const fallbackSegment: LatestSegment =
      existingMeta?.mode === 'window' ? (existingMeta.wrappedToHead ? 'wrap' : 'old') : 'init';

    for (const workId of scan.ids) {
      candidates.push({ workId, source: this.source });
      segmentsByWorkId[workId] = fallbackSegment;
    }

    let wrappedToHead = existingMeta?.wrappedToHead ?? false;
    let lastDescScannedId = scan.minScannedId ?? existingMeta?.lastDescScannedId ?? null;

    if (
      scan.exhausted &&
      !wrappedToHead &&
      candidates.length < neededCount &&
      existingMeta?.mode === 'window' &&
      existingMeta.previousCursor
    ) {
      wrappedToHead = true;
      const wrapHead = existingMeta.exhaustedNewMaxId ?? existingMeta.previousCursor.head;
      const wrapScan = await this.scanDescRange(
        ctx,
        { lteId: wrapHead },
        neededCount - candidates.length,
        seenIds,
      );
      for (const workId of wrapScan.ids) {
        candidates.push({ workId, source: this.source });
        segmentsByWorkId[workId] = 'wrap';
      }
      lastDescScannedId = wrapScan.minScannedId ?? lastDescScannedId;
    }

    const updatedMeta: LatestScanMeta = {
      mode: existingMeta?.mode ?? 'init',
      previousCursor: existingMeta?.previousCursor ?? null,
      segmentsByWorkId,
      exhaustedNewMaxId: existingMeta?.exhaustedNewMaxId ?? null,
      wrappedToHead,
      lastDescScannedId,
    };

    return {
      source: this.source,
      candidates,
      meta: { latest: updatedMeta },
    };
  }

  /** 仅按本轮最终下发中实际来自最新路的作品精准推进 head/tail；未下发的多余候选不消耗游标。 */
  async commitState(
    ctx: RecallContext,
    consumedItems: Array<MixSlotResult>,
    rawMeta?: Record<string, unknown>,
  ): Promise<void> {
    if (ctx.dryRun || !ctx.subject) return;

    const meta = this.extractMeta(rawMeta);
    const consumedLatestIds = consumedItems
      .filter((item) => item.recallSource === this.source)
      .map((item) => item.workId);

    if (consumedLatestIds.length === 0) {
      return;
    }

    const nowIso = new Date().toISOString();

    // 无历史游标或触发队头重置时，直接用本轮实际消费区间初始化 [tail, head]。
    if (!meta || meta.mode === 'init' || !meta.previousCursor) {
      const nextCursor: LatestCursorState = {
        head: Math.max(...consumedLatestIds),
        tail: Math.min(...consumedLatestIds),
        updatedAt: nowIso,
      };
      await this.store.setLatestCursor(ctx.subject.key, ctx.scope, nextCursor);
      return;
    }

    const prev = meta.previousCursor;
    const consumedNew: Array<number> = [];
    const consumedOld: Array<number> = [];
    const consumedWrap: Array<number> = [];

    for (const workId of consumedLatestIds) {
      const segment = meta.segmentsByWorkId[workId];
      if (segment === 'new') consumedNew.push(workId);
      else if (segment === 'wrap') consumedWrap.push(workId);
      else consumedOld.push(workId);
    }

    let nextHead = prev.head;
    if (consumedNew.length > 0) {
      nextHead = Math.max(nextHead, ...consumedNew);
    } else if (meta.exhaustedNewMaxId !== null) {
      nextHead = Math.max(nextHead, meta.exhaustedNewMaxId);
    }

    // 若已消费到回卷段，tail 重置为回卷段最小 ID；仅触底未消费回卷段则将 tail 对齐回 head。
    let nextTail = prev.tail;
    if (consumedWrap.length > 0) {
      nextTail = Math.min(...consumedWrap);
    } else if (meta.wrappedToHead) {
      nextTail = nextHead;
    } else if (consumedOld.length > 0) {
      nextTail = Math.min(nextTail, ...consumedOld);
    }

    await this.store.setLatestCursor(ctx.subject.key, ctx.scope, {
      head: nextHead,
      tail: Math.min(nextHead, nextTail),
      updatedAt: nowIso,
    });
  }

  /** 从队头按 id 倒序扫描初始化候选（用于首次访问或积压超阈值重置）。 */
  private async scanFromHead(
    ctx: RecallContext,
    desiredCount: number,
    previousCursor: LatestCursorState | null,
  ): Promise<RecallChannelResult> {
    const seenIds = new Set<number>();
    const scan = await this.scanDescRange(ctx, {}, desiredCount, seenIds);
    const segmentsByWorkId: Record<number, LatestSegment> = {};
    const candidates: Array<RecallCandidate> = [];

    for (const workId of scan.ids) {
      candidates.push({ workId, source: this.source });
      segmentsByWorkId[workId] = 'init';
    }

    const meta: LatestScanMeta = {
      mode: 'init',
      previousCursor,
      segmentsByWorkId,
      exhaustedNewMaxId: null,
      wrappedToHead: false,
      lastDescScannedId: scan.minScannedId,
    };
    return {
      source: this.source,
      candidates,
      meta: { latest: meta },
    };
  }

  /** 紧贴 head 向左按 id 升序有界翻页扫描新增作品，在内存中剔除排除集（避免长 SQL NOT IN）。 */
  private async scanNewWorks(
    ctx: RecallContext,
    headId: number,
    desiredCount: number,
    seenIds: Set<number>,
  ): Promise<{ ids: Array<number>; exhausted: boolean; maxScannedId: number | null }> {
    const collected: Array<number> = [];
    let cursorGtId = headId;
    let exhausted = false;
    let maxScannedId: number | null = null;

    for (let round = 0; round < RECOMMENDATION_LIMITS.maxLatestScanRounds; round += 1) {
      const remaining = desiredCount - collected.length;
      if (remaining <= 0) break;

      const batchSize = clampBatchSize(remaining * ctx.config.recall.candidateMultiplier);
      // oxlint-disable-next-line eslint/no-await-in-loop -- 有界顺序游标翻页依赖上一批末位 ID
      const batch = await this.repository.listPublishedIdsAscAfter({
        contentType: ctx.contentType,
        gtId: cursorGtId,
        limit: batchSize,
      });

      if (batch.length === 0) {
        exhausted = true;
        break;
      }

      const lastId = batch.at(-1);
      if (lastId !== undefined) {
        cursorGtId = lastId;
        maxScannedId = lastId;
      }

      for (const workId of batch) {
        if (ctx.exclusions.has(workId) || seenIds.has(workId)) continue;
        seenIds.add(workId);
        collected.push(workId);
        if (collected.length >= desiredCount) break;
      }

      if (batch.length < batchSize) {
        exhausted = true;
        break;
      }
    }

    return { ids: collected, exhausted, maxScannedId };
  }

  /** 按 id 倒序有界翻页扫描指定区间，在内存中剔除排除集与已收集 ID。 */
  private async scanDescRange(
    ctx: RecallContext,
    bounds: { ltId?: number; lteId?: number },
    desiredCount: number,
    seenIds: Set<number>,
  ): Promise<{ ids: Array<number>; exhausted: boolean; minScannedId: number | null }> {
    const collected: Array<number> = [];
    let nextLtId = bounds.ltId;
    let nextLteId = bounds.lteId;
    let exhausted = false;
    let minScannedId: number | null = null;

    for (let round = 0; round < RECOMMENDATION_LIMITS.maxLatestScanRounds; round += 1) {
      const remaining = desiredCount - collected.length;
      if (remaining <= 0) break;

      const batchSize = clampBatchSize(remaining * ctx.config.recall.candidateMultiplier);
      // oxlint-disable-next-line eslint/no-await-in-loop -- 有界顺序游标翻页依赖上一批末位 ID
      const batch = await this.repository.listPublishedIdsDesc({
        contentType: ctx.contentType,
        ltId: nextLtId,
        lteId: nextLteId,
        limit: batchSize,
      });

      if (batch.length === 0) {
        exhausted = true;
        break;
      }

      const lastId = batch.at(-1);
      if (lastId !== undefined) {
        nextLtId = lastId;
        nextLteId = undefined;
        minScannedId = lastId;
      }

      for (const workId of batch) {
        if (ctx.exclusions.has(workId) || seenIds.has(workId)) continue;
        seenIds.add(workId);
        collected.push(workId);
        if (collected.length >= desiredCount) break;
      }

      if (batch.length < batchSize) {
        exhausted = true;
        break;
      }
    }

    return { ids: collected, exhausted, minScannedId };
  }

  /** 从通用通道 meta 字典中安全还原最新路私有扫描上下文。 */
  private extractMeta(rawMeta?: Record<string, unknown>): LatestScanMeta | null {
    const value = rawMeta?.latest;
    if (typeof value !== 'object' || value === null || !('mode' in value)) {
      return null;
    }
    return value as LatestScanMeta;
  }
}
