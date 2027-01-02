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
import { PublishStatus } from '@moelian/contracts/common';
import type {
  PublicRecommendationDismissBody,
  PublicRecommendationFeedOutput,
  PublicRecommendationFeedQuery,
} from '@moelian/contracts/public';
import type {
  UserRecommendationDismissBody,
  UserRecommendationFeedQuery,
} from '@moelian/contracts/user';
import type { DbClient } from '@moelian/db';
import { notDeleted } from '@moelian/db';

import { RecommendationConfigService } from './recommendation-config.service.ts';
import type { ChannelMixEntry } from './recommendation-mixer.helper.ts';
import { applyFallbackFill, mixCandidates } from './recommendation-mixer.helper.ts';
import { RecommendationStoreService } from './recommendation-store.service.ts';
import type {
  MixSlotResult,
  RecallCandidate,
  RecallChannel,
  RecallChannelMeta,
  RecallContext,
  RecommendationSubject,
} from './recommendations.constants.ts';
import {
  createAnonSubject,
  createUserSubject,
  RECALL_CHANNELS_TOKEN,
  resolveRecommendationScope,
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

  /** 获取匿名公开双路推荐流：按 `visitorId` 绑定匿名主体（缺省时降级为无状态召回）。 */
  async getPublicFeed(
    query: PublicRecommendationFeedQuery,
  ): Promise<PublicRecommendationFeedOutput> {
    const subject = query.visitorId ? createAnonSubject(query.visitorId) : null;
    return this.getFeedForSubject(subject, query);
  }

  /** 获取当前登录读者的双路推荐流：按 `u:<userId>` 跨设备同步游标、短期已推集与长期排除集。 */
  async getUserFeed(
    userId: number,
    query: UserRecommendationFeedQuery,
  ): Promise<PublicRecommendationFeedOutput> {
    return this.getFeedForSubject(createUserSubject(userId), query);
  }

  /** 为匿名访客标记「不感兴趣」，校验作品已发布后写入长期排除集并失效热缓存。 */
  async dismissWork(body: PublicRecommendationDismissBody): Promise<void> {
    await this.dismissWorkForSubject(createAnonSubject(body.visitorId), body.workId);
  }

  /** 为当前登录读者标记「不感兴趣」，按 `u:<userId>` 持久化写入长期排除集并失效热缓存。 */
  async dismissUserWork(userId: number, body: UserRecommendationDismissBody): Promise<void> {
    await this.dismissWorkForSubject(createUserSubject(userId), body.workId);
  }

  private async getFeedForSubject(
    subject: RecommendationSubject | null,
    query: UserRecommendationFeedQuery,
  ): Promise<PublicRecommendationFeedOutput> {
    const { config } = await this.configService.getActiveConfig();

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

  private async dismissWorkForSubject(
    subject: RecommendationSubject,
    workId: number,
  ): Promise<void> {
    const work = await this.db.orm.public.Work.where({
      id: workId,
      status: PublishStatus.Published,
    })
      .with(notDeleted)
      .select('id')
      .first();
    if (!work) {
      throw new AppError('NOT_FOUND', '作品不存在或未上架');
    }

    await this.store.addLongTermExclusion(
      subject.key,
      work.id,
      this.db.nativeEnums.public.RecommendationExclusionReason.members.Dismissed,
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

  /** 执行单次推荐流水线：加载上下文与过滤集 → 多路并行召回 → 混排与兜底补齐 → 推进状态。 */
  private async executePipeline(options: ExecutePipelineOptions): Promise<Array<MixSlotResult>> {
    const ctx = await this.loadRecallContext(options);
    const channelWeights = this.resolveChannelWeights(options.config);
    const fallbackChannel = this.requireFallbackChannel();

    const { candidateMap, metaBySource } = await this.recallFromChannels(ctx, channelWeights);
    const finalSlots = await this.mixAndFallback(
      ctx,
      channelWeights,
      fallbackChannel,
      candidateMap,
      metaBySource,
    );
    await this.commitRecallState(ctx, finalSlots, metaBySource);

    return finalSlots;
  }

  /** 步骤 1：解析分区并加载长期排除集与短期已推集，合并临时排除列表构造召回上下文。 */
  private async loadRecallContext(options: ExecutePipelineOptions): Promise<RecallContext> {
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
    return {
      config: options.config,
      scope,
      contentType: options.contentType,
      subject: options.subject,
      limit: options.limit,
      dryRun: options.dryRun,
      exclusions,
      shortTermDedup,
    };
  }

  /** 校验并获取已注册的全局兜底通道（isFallback = true）。 */
  private requireFallbackChannel(): RecallChannel {
    const fallbackChannel = this.channels.find((channel) => channel.isFallback);
    if (!fallbackChannel) {
      throw new Error('推荐引擎缺少兜底召回通道（isFallback = true）');
    }
    return fallbackChannel;
  }

  /** 步骤 2：按配置权重计算各通道配额并并行拉取候选池，收集通道私有扫描上下文。 */
  private async recallFromChannels(
    ctx: RecallContext,
    channelWeights: Array<ChannelMixEntry>,
  ): Promise<{
    candidateMap: Map<RecallSource, Array<RecallCandidate>>;
    metaBySource: Map<RecallSource, RecallChannelMeta | undefined>;
  }> {
    const totalWeight = channelWeights.reduce((sum, entry) => sum + entry.weight, 0) || 100;
    const weightBySource = new Map(channelWeights.map((entry) => [entry.source, entry.weight]));

    // 按权重分配各通道配额；即使兜底通道权重为 0 仍预拉兜底配额，保证其他通道不足时可补位。
    const recallResults = await Promise.all(
      this.channels.map((channel) => {
        const weight = weightBySource.get(channel.source) ?? 0;
        const quota =
          weight > 0
            ? Math.ceil((ctx.limit * weight) / totalWeight)
            : channel.isFallback
              ? ctx.limit
              : 0;
        return channel.recall(ctx, quota);
      }),
    );

    const candidateMap = new Map<RecallSource, Array<RecallCandidate>>();
    const metaBySource = new Map<RecallSource, RecallChannelMeta | undefined>();
    for (const result of recallResults) {
      candidateMap.set(result.source, result.candidates);
      metaBySource.set(result.source, result.meta);
    }
    return { candidateMap, metaBySource };
  }

  /** 步骤 3：平滑加权穿插混排并跨路去重；若兜底预捞池耗尽仍有缺口，触发一次兜底补拉。 */
  private async mixAndFallback(
    ctx: RecallContext,
    channelWeights: Array<ChannelMixEntry>,
    fallbackChannel: RecallChannel,
    candidateMap: Map<RecallSource, Array<RecallCandidate>>,
    metaBySource: Map<RecallSource, RecallChannelMeta | undefined>,
  ): Promise<Array<MixSlotResult>> {
    const mixed = mixCandidates({
      limit: ctx.limit,
      channelWeights,
      candidateMap,
      fallbackSource: fallbackChannel.source,
    });

    if (mixed.missingFallbackSlots.length === 0 || !fallbackChannel.recallFallback) {
      return mixed.items;
    }

    const extraResult = await fallbackChannel.recallFallback(
      ctx,
      mixed.missingFallbackSlots.length,
      mixed.selectedIds,
      metaBySource.get(fallbackChannel.source),
    );
    metaBySource.set(fallbackChannel.source, extraResult.meta);
    return applyFallbackFill(mixed, extraResult.candidates, fallbackChannel.source);
  }

  /** 步骤 4：非 dryRun 下写入本轮全部下发作品至短期已推集（防跨路重复），并提交各通道私有状态。 */
  private async commitRecallState(
    ctx: RecallContext,
    finalSlots: Array<MixSlotResult>,
    metaBySource: Map<RecallSource, RecallChannelMeta | undefined>,
  ): Promise<void> {
    if (ctx.dryRun || !ctx.subject || finalSlots.length === 0) {
      return;
    }

    const commitTasks: Array<Promise<void>> = [
      this.store.addShortTermDedup(
        ctx.subject.key,
        ctx.scope,
        finalSlots.map((slot) => slot.workId),
        ctx.config.recall.shortTermDedupTtlSec,
      ),
    ];
    for (const channel of this.channels) {
      if (channel.commitState) {
        commitTasks.push(channel.commitState(ctx, finalSlots, metaBySource.get(channel.source)));
      }
    }
    await Promise.all(commitTasks);
  }
}
