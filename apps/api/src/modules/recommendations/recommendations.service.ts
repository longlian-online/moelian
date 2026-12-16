import { randomUUID } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { AppError } from '#infra/errors/app-error.ts';
import { WorksService } from '#modules/works/works.service.ts';
import type {
  AdminRecommendationFeedPreviewBody,
  AdminRecommendationFeedPreviewOutput,
} from '@moelian/contracts/admin';
import type { ContentType, RecallSource, RecommendationConfig } from '@moelian/contracts/common';
import type {
  PublicRecommendationDismissBody,
  PublicRecommendationFeedOutput,
  PublicRecommendationFeedQuery,
} from '@moelian/contracts/public';
import type { DbClient } from '@moelian/db';
import { PublishStatus, RecommendationExclusionReason } from '@moelian/db';

import { RecommendationConfigService } from './recommendation-config.service.ts';
import { applyFallbackFill, mixCandidates } from './recommendation-mixer.helper.ts';
import type { ChannelMixEntry } from './recommendation-mixer.helper.ts';
import { RecommendationStoreService } from './recommendation-store.service.ts';
import {
  createAnonSubject,
  RECALL_CHANNELS_TOKEN,
  resolveRecommendationScope,
} from './recommendations.constants.ts';
import type {
  MixSlotResult,
  RecallCandidate,
  RecallChannel,
  RecallContext,
  RecommendationSubject,
} from './recommendations.constants.ts';
import { RecommendationsMapper } from './recommendations.mapper.ts';

/** 推荐流水线入参：dryRun 为 true 时仅模拟召回混排，绝不修改用户游标与短期已推集。 */
interface ExecutePipelineOptions {
  config: RecommendationConfig;
  contentType?: ContentType;
  limit: number;
  subject: RecommendationSubject | null;
  extraExcludeIds?: Array<number>;
  dryRun: boolean;
}

/** 推荐主编排服务：协调多路并行召回、平滑混排、兜底补齐、不感兴趣写入与沙盒对比预览。 */
@Injectable()
export class RecommendationsService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    @Inject(RECALL_CHANNELS_TOKEN) private readonly channels: Array<RecallChannel>,
    private readonly configService: RecommendationConfigService,
    private readonly store: RecommendationStoreService,
    private readonly worksService: WorksService,
    private readonly mapper: RecommendationsMapper,
  ) {}

  /** 获取公开双路推荐流：执行召回混排与状态推进，并批量补全作品展示信息与归因字段。 */
  async getPublicFeed(
    query: PublicRecommendationFeedQuery,
  ): Promise<PublicRecommendationFeedOutput> {
    const { config } = await this.configService.getActiveConfig();
    const subject = query.visitorId ? createAnonSubject(query.visitorId) : null;

    const slots = await this.executePipeline({
      config,
      contentType: query.contentType,
      limit: query.limit,
      subject,
      extraExcludeIds: query.excludeWorkIds,
      dryRun: false,
    });

    const workMap = await this.worksService.listPublicSummariesByIds(
      slots.map((slot) => slot.workId),
    );
    const items: PublicRecommendationFeedOutput['items'] = [];

    for (const slot of slots) {
      const work = workMap.get(slot.workId);
      if (!work) continue;
      items.push({
        work,
        recallSource: slot.recallSource,
        position: items.length + 1,
      });
    }

    return {
      requestId: randomUUID(),
      items,
    };
  }

  /** 校验公开作品存在后，将「不感兴趣」持久化写入长期排除集并同步热缓存。 */
  async dismissWork(body: PublicRecommendationDismissBody): Promise<void> {
    const work = await this.db.work.findFirst({
      where: { id: body.workId, status: PublishStatus.Published, deleted_at: null },
      select: { id: true },
    });
    if (!work) {
      throw new AppError('NOT_FOUND', '作品不存在或未上架');
    }

    const subject = createAnonSubject(body.visitorId);
    await this.store.addLongTermExclusion(
      subject.key,
      work.id,
      RecommendationExclusionReason.Dismissed,
    );
  }

  /** 只读沙盒并排对比线上配置与草稿配置的推荐流结果，绝不写入游标与短期已推集。 */
  async previewFeed(
    body: AdminRecommendationFeedPreviewBody,
  ): Promise<AdminRecommendationFeedPreviewOutput> {
    const { config: liveConfig } = await this.configService.getActiveConfig();
    const subject =
      body.subjectMode === 'visitor_id' && body.visitorId
        ? createAnonSubject(body.visitorId)
        : null;

    const [liveSlots, draftSlots] = await Promise.all([
      this.executePipeline({
        config: liveConfig,
        contentType: body.contentType,
        limit: body.limit,
        subject,
        dryRun: true,
      }),
      this.executePipeline({
        config: body.draftConfig,
        contentType: body.contentType,
        limit: body.limit,
        subject,
        dryRun: true,
      }),
    ]);

    const allWorkIds = [
      ...liveSlots.map((slot) => slot.workId),
      ...draftSlots.map((slot) => slot.workId),
    ];
    const workMap = await this.worksService.listPublicSummariesByIds(allWorkIds);

    return {
      live: this.mapper.toPreviewFeedRun(liveSlots, workMap),
      draft: this.mapper.toPreviewFeedRun(draftSlots, workMap),
    };
  }

  /** 根据当前配置提取已注册通道的混排权重（后续新增通道可在此扩展映射）。 */
  private resolveChannelWeights(config: RecommendationConfig): Array<ChannelMixEntry> {
    const entries: Array<ChannelMixEntry> = [];
    for (const channel of this.channels) {
      if (channel.source === 'latest') {
        entries.push({ source: 'latest', weight: config.weights.latest });
      } else if (channel.source === 'hot') {
        entries.push({ source: 'hot', weight: config.weights.hot });
      }
    }
    return entries;
  }

  /** 执行单次推荐流水线：加载过滤集 → 并行召回 → 平滑混排与二次兜底 → 非 dryRun 推进状态。 */
  private async executePipeline(options: ExecutePipelineOptions): Promise<Array<MixSlotResult>> {
    const scope = resolveRecommendationScope(options.contentType);
    const [longTermExclusions, shortTermDedup] = options.subject
      ? await Promise.all([
          this.store.getLongTermExclusions(options.subject.key),
          this.store.getShortTermDedup(options.subject.key, scope),
        ])
      : [new Set<number>(), new Set<number>()];

    // 合并调用方临时排除 ID（如详情页排除当前作品或无状态翻页防重），仅在内存过滤不进 SQL。
    const exclusions = new Set<number>([...longTermExclusions, ...(options.extraExcludeIds ?? [])]);

    // exclusions 全通道生效；shortTermDedup 仅热度/未来兴趣路过滤，保证最新路触底回卷时可兜底。
    const ctx: RecallContext = {
      config: options.config,
      scope,
      contentType: options.contentType,
      subject: options.subject,
      limit: options.limit,
      dryRun: options.dryRun,
      exclusions,
      shortTermDedup,
    };

    const channelWeights = this.resolveChannelWeights(options.config);
    const totalWeight = channelWeights.reduce((sum, entry) => sum + entry.weight, 0) || 100;
    const weightBySource = new Map(channelWeights.map((entry) => [entry.source, entry.weight]));
    const fallbackChannel = this.channels.find((channel) => channel.isFallback);
    if (!fallbackChannel) {
      throw new Error('推荐引擎缺少兜底召回通道（isFallback = true）');
    }

    // 按权重分配各通道配额；即使兜底通道权重为 0 仍预拉兜底配额，保证其他通道不足时可补位。
    const recallResults = await Promise.all(
      this.channels.map((channel) => {
        const weight = weightBySource.get(channel.source) ?? 0;
        const quota =
          weight > 0
            ? Math.ceil((options.limit * weight) / totalWeight)
            : channel.isFallback
              ? options.limit
              : 0;
        return channel.recall(ctx, quota);
      }),
    );

    const candidateMap = new Map<RecallSource, Array<RecallCandidate>>();
    const metaBySource = new Map<RecallSource, Record<string, unknown> | undefined>();
    for (const result of recallResults) {
      candidateMap.set(result.source, result.candidates);
      metaBySource.set(result.source, result.meta);
    }

    const mixed = mixCandidates({
      limit: options.limit,
      channelWeights,
      candidateMap,
      fallbackSource: fallbackChannel.source,
    });

    let finalSlots = mixed.items;
    if (mixed.missingFallbackSlots.length > 0 && fallbackChannel.recallFallback) {
      const extraResult = await fallbackChannel.recallFallback(
        ctx,
        mixed.missingFallbackSlots.length,
        mixed.selectedIds,
        metaBySource.get(fallbackChannel.source),
      );
      metaBySource.set(fallbackChannel.source, extraResult.meta);
      finalSlots = applyFallbackFill(mixed, extraResult.candidates, fallbackChannel.source);
    }

    // 本轮全部下发作品统一写入短期已推集（防新作刚走最新路下一刷又走热度路），再提交各通道私有状态。
    if (!options.dryRun && options.subject && finalSlots.length > 0) {
      const commitTasks: Array<Promise<void>> = [
        this.store.addShortTermDedup(
          options.subject.key,
          scope,
          finalSlots.map((slot) => slot.workId),
          options.config.recall.shortTermDedupTtlSec,
        ),
      ];
      for (const channel of this.channels) {
        if (channel.commitState) {
          commitTasks.push(channel.commitState(ctx, finalSlots, metaBySource.get(channel.source)));
        }
      }
      await Promise.all(commitTasks);
    }

    return finalSlots;
  }
}
