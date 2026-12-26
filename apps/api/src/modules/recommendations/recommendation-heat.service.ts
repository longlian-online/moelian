import { Injectable } from '@nestjs/common';

import { WorksService } from '#modules/works/works.service.ts';
import type {
  AdminRecommendationHeatMeta,
  AdminRecommendationHotPreviewBody,
  AdminRecommendationHotPreviewItem,
  AdminRecommendationHotPreviewOutput,
} from '@moelian/contracts/admin';
import { RECOMMENDATION_CONFIG_BOUNDS } from '@moelian/contracts/common';
import { ContentType } from '@moelian/db';

import { RecommendationConfigService } from './recommendation-config.service.ts';
import { RecommendationStoreService } from './recommendation-store.service.ts';
import { resolveRecommendationScope } from './recommendations.constants.ts';
import { RecommendationsMapper } from './recommendations.mapper.ts';
import { RecommendationsRepository } from './recommendations.repository.ts';

export interface RecommendationHeatRefreshResult {
  computedAt: Date;
  configVersion: number | null;
  allCount: number;
  mangaCount: number;
  novelCount: number;
}

const roundScore = (value: number): number => Math.round(value * 1000) / 1000;

/** 热度榜计算服务：负责定时重算分区衰减热度榜与管理端草稿只读试算。 */
@Injectable()
export class RecommendationHeatService {
  constructor(
    private readonly repository: RecommendationsRepository,
    private readonly configService: RecommendationConfigService,
    private readonly store: RecommendationStoreService,
    private readonly worksService: WorksService,
    private readonly mapper: RecommendationsMapper,
  ) {}

  /** 强幂等重算全站与分类型热度榜并原子写入 Redis；后续兴趣路可在此复用同一批次分数同步标签热榜。 */
  async refreshHeatRankings(runAt: Date): Promise<RecommendationHeatRefreshResult> {
    const { version, config } = await this.configService.getActiveConfig();
    const rows = await this.repository.computeDecayedHotScores({
      hotConfig: config.hot,
      runAt,
    });

    const maxRank = config.hot.maxRankSize;
    const allEntries = rows
      .slice(0, maxRank)
      .map((row) => ({ workId: row.workId, score: roundScore(row.score) }));
    const mangaEntries = rows
      .filter((row) => row.contentType === ContentType.Manga)
      .slice(0, maxRank)
      .map((row) => ({ workId: row.workId, score: roundScore(row.score) }));
    const novelEntries = rows
      .filter((row) => row.contentType === ContentType.Novel)
      .slice(0, maxRank)
      .map((row) => ({ workId: row.workId, score: roundScore(row.score) }));

    await Promise.all([
      this.store.replaceHotLeaderboard('ALL', allEntries),
      this.store.replaceHotLeaderboard('MANGA', mangaEntries),
      this.store.replaceHotLeaderboard('NOVEL', novelEntries),
    ]);

    const meta: AdminRecommendationHeatMeta = {
      computedAt: runAt.toISOString(),
      configVersion: version,
      windowDays: config.hot.windowDays,
      halfLifeDays: config.hot.halfLifeDays,
      counts: {
        all: allEntries.length,
        manga: mangaEntries.length,
        novel: novelEntries.length,
      },
    };
    await this.store.setHeatMeta(meta);

    return {
      computedAt: runAt,
      configVersion: version,
      allCount: allEntries.length,
      mangaCount: mangaEntries.length,
      novelCount: novelEntries.length,
    };
  }

  /** 只读试算草稿热度榜，并与当前线上 Redis 热度榜对比排名升降，绝不写缓存。 */
  async previewHotRankings(
    body: AdminRecommendationHotPreviewBody,
    now = new Date(),
  ): Promise<AdminRecommendationHotPreviewOutput> {
    const scope = resolveRecommendationScope(body.contentType);
    const [draftRows, liveEntries] = await Promise.all([
      this.repository.computeDecayedHotScores({
        hotConfig: body.draftHotConfig,
        runAt: now,
        contentType: body.contentType,
      }),
      // 始终读取完整线上热榜容量以对比真实历史名次，避免草稿调小 maxRankSize 或超出在线单页拉取上限时误判为新上榜。
      this.store.getHotLeaderboard(scope, RECOMMENDATION_CONFIG_BOUNDS.hotMaxRankSize.max),
    ]);

    const topDraft = draftRows.slice(0, body.limit);
    const liveRankMap = new Map<number, { rank: number; score: number }>();
    for (let i = 0; i < liveEntries.length; i += 1) {
      const entry = liveEntries[i];
      if (!entry) continue;
      liveRankMap.set(entry.workId, { rank: i + 1, score: entry.score });
    }

    const workMap = await this.worksService.listPublicSummariesByIds(
      topDraft.map((row) => row.workId),
    );

    const items: Array<AdminRecommendationHotPreviewItem> = [];
    for (const row of topDraft) {
      const work = workMap.get(row.workId);
      if (!work) continue;

      const draftRank = items.length + 1;
      const liveInfo = liveRankMap.get(row.workId);
      // 正数表示草稿排名相比线上上升，负数表示下降，null 表示新上榜。
      items.push({
        draftRank,
        liveRank: liveInfo?.rank ?? null,
        rankDelta: liveInfo ? liveInfo.rank - draftRank : null,
        draftScore: roundScore(row.score),
        liveScore: liveInfo ? roundScore(liveInfo.score) : null,
        work: this.mapper.toPreviewWork(work),
      });
    }

    return {
      computedAt: now.toISOString(),
      items,
    };
  }
}
