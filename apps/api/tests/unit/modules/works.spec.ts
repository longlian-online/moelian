import { randomUUID } from 'node:crypto';

import type { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppConfigService } from '#infra/config/app-config.service.ts';
import type { AppLoggerService } from '#infra/observability/logger.service.ts';
import { CdnUrlSigner } from '#infra/storage/cdn-url-signer.ts';
import { AnalyticsMetricsService } from '#modules/analytics/analytics-metrics.service.ts';
import { AnalyticsQueryService } from '#modules/analytics/analytics-query.service.ts';
import { AnalyticsMapper } from '#modules/analytics/analytics.mapper.ts';
import { AnalyticsRepository } from '#modules/analytics/analytics.repository.ts';
import { ResourceUrlService } from '#modules/resources/resource-url.service.ts';
import { ResourcesService } from '#modules/resources/resources.service.ts';
import { WorksMapper } from '#modules/works/works.mapper.ts';
import { WorksRepository } from '#modules/works/works.repository.ts';
import type { WorkWithCoverAndTags } from '#modules/works/works.repository.ts';
import { WorksService } from '#modules/works/works.service.ts';
import { AdminWorkUpdateBodySchema } from '@moelian/contracts/admin';
import { buildWorkSearchCompactFields } from '@moelian/contracts/common';
import {
  AccountStatus,
  AnalyticsGranularity,
  ContentType,
  LengthType,
  PublishStatus,
  ReaderClassificationScene,
  ResourceStatus,
  ResourceType,
  SerialStatus,
  TagKind,
} from '@moelian/db';

import { createFakeOrchestrator, createFakeStorage } from '../../helpers/fake-storage.ts';
import { createPgliteTestDb } from '../../helpers/pglite-db.ts';
import type { PgliteTestDb } from '../../helpers/pglite-db.ts';

describe('WorksService & WorksRepository（无环 DAG + 原子建改 + 实时阅读量排序）', () => {
  let testDb: PgliteTestDb;
  let service: WorksService;
  let metricsService: AnalyticsMetricsService;
  let analyticsQueryService: AnalyticsQueryService;
  let worksRepository: WorksRepository;
  let worksMapper: WorksMapper;
  let resourcesService: ResourcesService;
  let logger: AppLoggerService;

  beforeAll(async () => {
    testDb = await createPgliteTestDb();
    const analyticsRepository = new AnalyticsRepository(testDb.db);
    metricsService = new AnalyticsMetricsService(testDb.db, analyticsRepository);
    const storage = createFakeStorage();
    const orchestrator = createFakeOrchestrator();
    logger = {
      info: vi.fn<() => void>(),
      warn: vi.fn<() => void>(),
    } as unknown as AppLoggerService;

    const resourceUrlService = new ResourceUrlService(storage);
    resourcesService = new ResourcesService(
      testDb.db,
      storage,
      orchestrator,
      logger,
      resourceUrlService,
    );
    analyticsQueryService = new AnalyticsQueryService(
      testDb.db,
      analyticsRepository,
      new AnalyticsMapper(resourceUrlService),
    );
    worksRepository = new WorksRepository(testDb.db);
    worksMapper = new WorksMapper(resourceUrlService);

    service = new WorksService(
      testDb.db,
      worksRepository,
      worksMapper,
      resourcesService,
      analyticsQueryService,
    );
  }, 30_000);

  beforeEach(async () => {
    await testDb.reset();
  });

  afterAll(async () => {
    await testDb.close();
  });

  const seedCover = (name: string, status: ResourceStatus = ResourceStatus.Pending) =>
    testDb.db.resource.create({
      data: {
        type: ResourceType.Cover,
        key: `Cover/${name}.webp`,
        size: 1024n,
        status,
      },
    });

  it('单步原子建改书、结局互斥、有章锁 contentType、上架门槛、applyTag 与删除清理全闭环', async () => {
    const creator = await testDb.db.admin.create({
      data: {
        username: 'works_creator',
        nickname: '作品创建者',
        password: 'unused-hash-placeholder',
        status: AccountStatus.Active,
      },
    });
    const genreTag = await testDb.db.tag.create({ data: { name: '校园', kind: TagKind.Genre } });
    const heTag = await testDb.db.tag.create({ data: { name: 'HE', kind: TagKind.Ending } });
    const beTag = await testDb.db.tag.create({ data: { name: 'BE', kind: TagKind.Ending } });
    const cover1 = await seedCover('c1');
    const cover2 = await seedCover('c2');

    await expect(
      service.create(
        {
          title: '多结局拦截',
          contentType: ContentType.Manga,
          author: '作者甲',
          group: null,
          description: '',
          lengthType: LengthType.Short,
          serialStatus: SerialStatus.Serializing,
          tagIds: [heTag.id, beTag.id],
        },
        creator.id,
      ),
    ).rejects.toMatchObject({ code: 'MULTIPLE_ENDING_TAGS', status: 409 });

    const created = await service.create(
      {
        title: '星月物语',
        contentType: ContentType.Manga,
        author: '作者甲',
        group: '汉化组A',
        description: '',
        lengthType: LengthType.Short,
        serialStatus: SerialStatus.Serializing,
        coverId: cover1.id,
        tagIds: [genreTag.id, heTag.id],
      },
      creator.id,
    );
    expect((await testDb.db.resource.findUnique({ where: { id: cover1.id } }))?.status).toBe(
      ResourceStatus.Active,
    );

    // 0 已发布章节时禁止上架
    await expect(service.updateStatus(created.id, PublishStatus.Published)).rejects.toMatchObject({
      code: 'WORK_NO_PUBLISHED_CHAPTERS',
      status: 409,
    });

    // applyTag：替换结局、增删题材、removeGenre 不误删结局标签及 setEnding: null 清空结局
    const extraGenre = await testDb.db.tag.create({ data: { name: '奇幻', kind: TagKind.Genre } });
    const applied = await service.applyTag(created.id, { action: 'setEnding', tagId: beTag.id });
    expect(applied.tags.map((t) => t.name)).toEqual(['校园', 'BE']);

    const addedGenre = await service.applyTag(created.id, {
      action: 'addGenre',
      tagId: extraGenre.id,
    });
    expect(addedGenre.tags.map((t) => t.name)).toEqual(['校园', 'BE', '奇幻']);

    const ignoredEndingRemoval = await service.applyTag(created.id, {
      action: 'removeGenre',
      tagId: beTag.id,
    });
    expect(ignoredEndingRemoval.tags.map((t) => t.name)).toEqual(['校园', 'BE', '奇幻']);

    const removedGenre = await service.applyTag(created.id, {
      action: 'removeGenre',
      tagId: extraGenre.id,
    });
    expect(removedGenre.tags.map((t) => t.name)).toEqual(['校园', 'BE']);

    const clearedEnding = await service.applyTag(created.id, { action: 'setEnding', tagId: null });
    expect(clearedEnding.tags.map((t) => t.name)).toEqual(['校园']);

    // 有章节时锁定 contentType
    const prod = await testDb.db.resource.create({
      data: {
        type: ResourceType.ExtractManga,
        key: 'ExtractManga/w1/c1/',
        size: 512n,
        status: ResourceStatus.Active,
      },
    });
    const chapter = await testDb.db.chapter.create({
      data: {
        work_id: created.id,
        sort_order: 1,
        title: '第一话',
        status: PublishStatus.Published,
        product_id: prod.id,
        published_at: new Date('2026-12-01T00:00:00.000Z'),
      },
    });

    await expect(
      service.update(created.id, {
        title: '星月物语',
        contentType: ContentType.Novel,
        author: '作者甲',
        group: null,
        description: '新简介',
        lengthType: LengthType.Short,
        serialStatus: SerialStatus.Completed,
        coverId: cover2.id,
        tagIds: [genreTag.id],
      }),
    ).rejects.toMatchObject({ code: 'WORK_CONTENT_TYPE_LOCKED', status: 409 });

    // PUT 全量改书省略 group 时必须重置旧汉化组为 null
    const parsedPutWithoutGroup = AdminWorkUpdateBodySchema.parse({
      title: '星月物语改',
      contentType: ContentType.Manga,
      author: '作者甲',
      description: '新简介',
      lengthType: LengthType.Medium,
      serialStatus: SerialStatus.Completed,
      coverId: cover2.id,
      tagIds: [genreTag.id],
    });
    expect(parsedPutWithoutGroup.group).toBeNull();
    await service.update(created.id, parsedPutWithoutGroup);
    expect((await testDb.db.work.findUnique({ where: { id: created.id } }))?.group).toBeNull();
    expect((await testDb.db.resource.findUnique({ where: { id: cover1.id } }))?.status).toBe(
      ResourceStatus.Pending,
    );
    expect((await testDb.db.resource.findUnique({ where: { id: cover2.id } }))?.status).toBe(
      ResourceStatus.Active,
    );

    // 有已发布章节后允许上架并首次写入 published_at
    await service.updateStatus(created.id, PublishStatus.Published);
    const detail = await service.getAdminDetail(created.id);
    expect(detail).toMatchObject({
      id: created.id,
      title: '星月物语改',
      status: PublishStatus.Published,
      coverId: cover2.id,
      coverUrl: 'https://cdn.example.com/Cover/c2.webp',
      publishedChapterCount: 1,
      totalChapterCount: 1,
      readyDraftChapterCount: 0,
    });
    expect(detail.publishedAt).not.toBeNull();

    // 有章禁删
    await expect(service.delete(created.id)).rejects.toMatchObject({
      code: 'WORK_HAS_CHAPTERS',
      status: 409,
    });

    await testDb.db.chapter.update({
      where: { id: chapter.id },
      data: { deleted_at: new Date(), status: PublishStatus.Draft },
    });
    await service.delete(created.id);
    const deleted = await testDb.db.work.findUnique({ where: { id: created.id } });
    expect(deleted?.deleted_at).not.toBeNull();
    expect(deleted?.status).toBe(PublishStatus.Draft);
    expect(deleted?.cover_id).toBeNull();
    expect(await testDb.db.workTag.count({ where: { work_id: created.id } })).toBe(0);
    expect((await testDb.db.resource.findUnique({ where: { id: cover2.id } }))?.status).toBe(
      ResourceStatus.Pending,
    );
  });

  it('验证公开列表 UPDATE 排序（last_chapter_published_at）与后台多维筛选及实时阅读量排序', async () => {
    const tagSchool = await testDb.db.tag.create({ data: { name: '校园', kind: TagKind.Genre } });
    const tagMagic = await testDb.db.tag.create({ data: { name: '奇幻', kind: TagKind.Genre } });
    const prod1 = await testDb.db.resource.create({
      data: {
        type: ResourceType.ExtractManga,
        key: 'ExtractManga/p1/',
        size: 100n,
        status: ResourceStatus.Active,
      },
    });
    const prod2 = await testDb.db.resource.create({
      data: {
        type: ResourceType.ExtractManga,
        key: 'ExtractManga/p2/',
        size: 100n,
        status: ResourceStatus.Active,
      },
    });
    const prodDraft = await testDb.db.resource.create({
      data: {
        type: ResourceType.ExtractManga,
        key: 'ExtractManga/p3/',
        size: 100n,
        status: ResourceStatus.Active,
      },
    });

    const workOld = await testDb.db.work.create({
      data: {
        title: '旧作刚更新',
        content_type: ContentType.Manga,
        author: '甲',
        ...buildWorkSearchCompactFields({ title: '旧作刚更新', author: '甲' }),
        description: '',
        length_type: LengthType.Short,
        serial_status: SerialStatus.Serializing,
        status: PublishStatus.Published,
        created_at: new Date('2026-01-01T00:00:00.000Z'),
        last_chapter_published_at: new Date('2026-11-20T00:00:00.000Z'),
      },
    });
    const workMid = await testDb.db.work.create({
      data: {
        title: '中作较早更新',
        content_type: ContentType.Manga,
        author: '乙',
        group: '星辉汉化组',
        ...buildWorkSearchCompactFields({
          title: '中作较早更新',
          author: '乙',
          group: '星辉汉化组',
        }),
        description: '',
        length_type: LengthType.Short,
        serial_status: SerialStatus.Serializing,
        status: PublishStatus.Published,
        created_at: new Date('2026-06-01T00:00:00.000Z'),
        last_chapter_published_at: new Date('2026-10-01T00:00:00.000Z'),
      },
    });

    const chOld = await testDb.db.chapter.create({
      data: {
        work_id: workOld.id,
        sort_order: 2,
        title: '旧作最新话',
        status: PublishStatus.Published,
        product_id: prod1.id,
        published_at: new Date('2026-11-20T00:00:00.000Z'),
      },
    });
    const chMid = await testDb.db.chapter.create({
      data: {
        work_id: workMid.id,
        sort_order: 1,
        title: '中作一话',
        status: PublishStatus.Published,
        product_id: prod2.id,
        published_at: new Date('2026-10-01T00:00:00.000Z'),
      },
    });
    await testDb.db.chapter.create({
      data: {
        work_id: workMid.id,
        sort_order: 2,
        title: '中作待发草稿',
        status: PublishStatus.Draft,
        product_id: prodDraft.id,
      },
    });

    await testDb.db.workTag.createMany({
      data: [
        { work_id: workOld.id, tag_id: tagSchool.id },
        { work_id: workOld.id, tag_id: tagMagic.id },
        { work_id: workMid.id, tag_id: tagSchool.id },
      ],
    });
    await testDb.db.readerClassificationSubmission.create({
      data: {
        work_id: workOld.id,
        chapter_id: chOld.id,
        scene: ReaderClassificationScene.FirstChapter,
        request_id: randomUUID(),
      },
    });
    const eventTime = new Date('2026-12-01T00:15:00.000Z');
    await testDb.db.analyticsEvent.createMany({
      data: [
        ...Array.from({ length: 2 }, () => ({
          event_id: randomUUID(),
          event_type: 'work_detail_view',
          work_id: workOld.id,
          received_at: eventTime,
        })),
        ...Array.from({ length: 5 }, () => ({
          event_id: randomUUID(),
          event_type: 'chapter_view',
          work_id: workOld.id,
          chapter_id: chOld.id,
          received_at: eventTime,
        })),
        ...Array.from({ length: 4 }, () => ({
          event_id: randomUUID(),
          event_type: 'work_detail_view',
          work_id: workMid.id,
          received_at: eventTime,
        })),
        ...Array.from({ length: 3 }, () => ({
          event_id: randomUUID(),
          event_type: 'chapter_view',
          work_id: workMid.id,
          chapter_id: chMid.id,
          received_at: eventTime,
        })),
      ],
    });
    // 先生成 AnalyticsWorkMetric 预聚合行，再将 WorkHourlyMetric 篡改为相反口径以验证后台累计计数不读 24h 热榜表
    await metricsService.refreshHourlyMetrics(new Date('2026-12-01T01:05:00.000Z'));
    await testDb.db.workHourlyMetric.deleteMany();
    await testDb.db.workHourlyMetric.createMany({
      data: [
        {
          stat_hour: new Date('2026-12-01T00:00:00.000Z'),
          work_id: workOld.id,
          detail_views: 99n,
          chapter_views: 1n,
          chapter_completions: 0n,
        },
        {
          stat_hour: new Date('2026-12-01T00:00:00.000Z'),
          work_id: workMid.id,
          detail_views: 1n,
          chapter_views: 99n,
          chapter_completions: 0n,
        },
      ],
    });

    const byUpdate = await service.listPublic({
      contentType: ContentType.Manga,
      sortType: 'UPDATE',
      page: 1,
      limit: 10,
    });
    expect(byUpdate.items.map((item) => item.id)).toEqual([workOld.id, workMid.id]);
    expect(byUpdate.items[0]?.lastChapterSortOrder).toBe(2);
    expect(byUpdate.items[0]?.publishedChapterCount).toBe(1);
    expect(byUpdate.items[0]?.coverUrl).toBeNull();

    // 跨类型（省略 contentType）且按汉化组 group 关键词检索
    const byGroup = await service.listPublic({
      key: '星辉汉化组',
      sortType: 'UPDATE',
      page: 1,
      limit: 10,
    });
    expect(byGroup.items.map((item) => item.id)).toEqual([workMid.id]);
    expect(byGroup.items[0]?.publishedChapterCount).toBe(1);

    const byViewCount = await service.listAdmin({
      page: 1,
      limit: 24,
      sort: 'viewCount',
      order: 'desc',
    });
    expect(byViewCount.items.map((item) => item.id)).toEqual([workMid.id, workOld.id]);
    expect(byViewCount.items[0]).toMatchObject({ viewCount: 4, chapterViewCount: 3 });
    expect(byViewCount.items[1]).toMatchObject({ viewCount: 2, chapterViewCount: 5 });

    const byChapterViews = await service.listAdmin({
      page: 1,
      limit: 24,
      sort: 'chapterViewCount',
      order: 'desc',
    });
    expect(byChapterViews.items.map((item) => item.id)).toEqual([workOld.id, workMid.id]);
    expect(byChapterViews.items[0]).toMatchObject({ viewCount: 2, chapterViewCount: 5 });

    expect(await service.getAdminDetail(workOld.id)).toMatchObject({
      viewCount: 2,
      chapterViewCount: 5,
    });

    const readyDraftOnly = await service.listAdmin({
      page: 1,
      limit: 24,
      hasReadyDraft: true,
    });
    expect(readyDraftOnly.items.map((item) => item.id)).toEqual([workMid.id]);

    const taggedOnly = await service.listAdmin({
      page: 1,
      limit: 24,
      tagIds: [tagSchool.id, tagMagic.id],
    });
    expect(taggedOnly.items.map((item) => item.id)).toEqual([workOld.id]);

    const byIdQuery = await service.listAdmin({
      page: 1,
      limit: 24,
      q: String(workMid.id),
    });
    expect(byIdQuery.items.map((item) => item.id)).toEqual([workMid.id]);

    const boundAsc = await service.listAdmin({
      page: 1,
      limit: 24,
      boundToTagId: tagMagic.id,
      sort: 'bound',
      order: 'asc',
    });
    expect(boundAsc.items.map((item) => item.id)).toEqual([workOld.id, workMid.id]);

    const unboundOnly = await service.listAdmin({
      page: 1,
      limit: 24,
      boundToTagId: tagMagic.id,
      boundToTag: false,
    });
    expect(unboundOnly.items.map((item) => item.id)).toEqual([workMid.id]);
  });

  it('验证公开 24h 热榜（popular）窗口排序、过滤排除与搜索联想（suggest）跨字段上限', async () => {
    const now = new Date('2026-12-08T12:30:00.000Z');
    const inWindowHour = new Date('2026-12-08T10:00:00.000Z');
    const expiredHour = new Date('2026-12-07T11:00:00.000Z');
    const currentHour = new Date('2026-12-08T12:00:00.000Z');

    const prod1 = await testDb.db.resource.create({
      data: {
        type: ResourceType.ExtractManga,
        key: 'ExtractManga/pop1/',
        size: 100n,
        status: ResourceStatus.Active,
      },
    });
    const prod2 = await testDb.db.resource.create({
      data: {
        type: ResourceType.ExtractManga,
        key: 'ExtractManga/pop2/',
        size: 100n,
        status: ResourceStatus.Active,
      },
    });
    const mangaA = await testDb.db.work.create({
      data: {
        title: '热榜漫画甲',
        content_type: ContentType.Manga,
        author: '作者甲',
        group: '星尘汉化组',
        ...buildWorkSearchCompactFields({
          title: '热榜漫画甲',
          author: '作者甲',
          group: '星尘汉化组',
        }),
        description: '',
        length_type: LengthType.Short,
        serial_status: SerialStatus.Serializing,
        status: PublishStatus.Published,
        last_chapter_published_at: new Date('2026-12-01T00:00:00.000Z'),
      },
    });
    const mangaB = await testDb.db.work.create({
      data: {
        title: '热榜漫画乙',
        content_type: ContentType.Manga,
        author: '作者乙',
        ...buildWorkSearchCompactFields({ title: '热榜漫画乙', author: '作者乙' }),
        description: '',
        length_type: LengthType.Short,
        serial_status: SerialStatus.Serializing,
        status: PublishStatus.Published,
        last_chapter_published_at: new Date('2026-12-08T00:00:00.000Z'),
      },
    });
    const novelC = await testDb.db.work.create({
      data: {
        title: '热榜小说丙',
        content_type: ContentType.Novel,
        author: '星尘老师',
        ...buildWorkSearchCompactFields({ title: '热榜小说丙', author: '星尘老师' }),
        description: '',
        length_type: LengthType.Long,
        serial_status: SerialStatus.Completed,
        status: PublishStatus.Published,
        last_chapter_published_at: new Date('2026-12-02T00:00:00.000Z'),
      },
    });
    await testDb.db.work.create({
      data: {
        title: '星尘草稿作品',
        content_type: ContentType.Manga,
        author: '草稿作者',
        ...buildWorkSearchCompactFields({ title: '星尘草稿作品', author: '草稿作者' }),
        description: '',
        length_type: LengthType.Short,
        serial_status: SerialStatus.Serializing,
        status: PublishStatus.Draft,
      },
    });

    await testDb.db.chapter.createMany({
      data: [
        {
          work_id: mangaA.id,
          sort_order: 1,
          title: '第一话',
          status: PublishStatus.Published,
          product_id: prod1.id,
          published_at: new Date('2026-12-01T00:00:00.000Z'),
        },
        {
          work_id: mangaA.id,
          sort_order: 2,
          title: '第二话',
          status: PublishStatus.Published,
          product_id: prod2.id,
          published_at: new Date('2026-12-01T01:00:00.000Z'),
        },
      ],
    });

    await testDb.db.workHourlyMetric.createMany({
      data: [
        // mangaA 近 24h 阅读 30 / 完读 10
        {
          stat_hour: inWindowHour,
          work_id: mangaA.id,
          detail_views: 5n,
          chapter_views: 30n,
          chapter_completions: 10n,
        },
        // novelC 同为 30 阅读但完读 25，应排在 mangaA 前
        {
          stat_hour: inWindowHour,
          work_id: novelC.id,
          detail_views: 5n,
          chapter_views: 30n,
          chapter_completions: 25n,
        },
        // mangaB 的指标全部落在窗口外（超 24h 及当前未闭合小时），热度计 0，按最新章节时间排第 3
        {
          stat_hour: expiredHour,
          work_id: mangaB.id,
          detail_views: 100n,
          chapter_views: 999n,
          chapter_completions: 500n,
        },
        {
          stat_hour: currentHour,
          work_id: mangaB.id,
          detail_views: 100n,
          chapter_views: 999n,
          chapter_completions: 500n,
        },
      ],
    });

    const allPopular = await service.listPopularPublic({ limit: 4 }, now);
    expect(allPopular.map((item) => item.id)).toEqual([novelC.id, mangaA.id, mangaB.id]);
    expect(allPopular[1]?.publishedChapterCount).toBe(2);

    const mangaOnlyExcluded = await service.listPopularPublic(
      { contentType: ContentType.Manga, excludeId: mangaA.id, limit: 4 },
      now,
    );
    expect(mangaOnlyExcluded.map((item) => item.id)).toEqual([mangaB.id]);

    const suggestions = await service.suggestPublic('星尘');
    expect(suggestions.map((item) => item.id)).toEqual([novelC.id, mangaA.id]);
    expect(suggestions[1]).toMatchObject({
      id: mangaA.id,
      title: '热榜漫画甲',
      group: '星尘汉化组',
      contentType: ContentType.Manga,
      coverUrl: null,
    });
  });

  it('applyTag 仅在标签实际变化时刷新已发布作品 updated_at，不误触草稿与幂等重复操作', async () => {
    const past = new Date('2025-01-01T00:00:00.000Z');
    const genre = await testDb.db.tag.create({ data: { name: '日常', kind: TagKind.Genre } });
    const he = await testDb.db.tag.create({ data: { name: 'HE', kind: TagKind.Ending } });
    const publishedWork = await testDb.db.work.create({
      data: {
        title: '上架标签作品',
        content_type: ContentType.Manga,
        author: '作者',
        description: '',
        length_type: LengthType.Short,
        serial_status: SerialStatus.Serializing,
        status: PublishStatus.Published,
      },
    });
    const draftWork = await testDb.db.work.create({
      data: {
        title: '草稿标签作品',
        content_type: ContentType.Manga,
        author: '作者',
        description: '',
        length_type: LengthType.Short,
        serial_status: SerialStatus.Serializing,
        status: PublishStatus.Draft,
      },
    });
    await testDb.db.$executeRaw`
      UPDATE "Work" SET "updated_at" = ${past} WHERE "id" IN (${publishedWork.id}, ${draftWork.id})
    `;

    await service.applyTag(draftWork.id, { action: 'addGenre', tagId: genre.id });
    expect(
      (await testDb.db.work.findUnique({ where: { id: draftWork.id } }))?.updated_at.toISOString(),
    ).toBe(past.toISOString());

    await service.applyTag(publishedWork.id, { action: 'addGenre', tagId: genre.id });
    expect(
      (await testDb.db.work.findUnique({ where: { id: publishedWork.id } }))?.updated_at.getTime(),
    ).toBeGreaterThan(past.getTime());

    await testDb.db
      .$executeRaw`UPDATE "Work" SET "updated_at" = ${past} WHERE "id" = ${publishedWork.id}`;
    await service.applyTag(publishedWork.id, { action: 'addGenre', tagId: genre.id });
    expect(
      (
        await testDb.db.work.findUnique({ where: { id: publishedWork.id } })
      )?.updated_at.toISOString(),
    ).toBe(past.toISOString());

    await service.applyTag(publishedWork.id, { action: 'setEnding', tagId: he.id });
    expect(
      (await testDb.db.work.findUnique({ where: { id: publishedWork.id } }))?.updated_at.getTime(),
    ).toBeGreaterThan(past.getTime());

    await testDb.db
      .$executeRaw`UPDATE "Work" SET "updated_at" = ${past} WHERE "id" = ${publishedWork.id}`;
    await service.applyTag(publishedWork.id, { action: 'setEnding', tagId: he.id });
    expect(
      (
        await testDb.db.work.findUnique({ where: { id: publishedWork.id } })
      )?.updated_at.toISOString(),
    ).toBe(past.toISOString());
  });

  it('WorksMapper 在 CDN 开启时按 Tier 1 无签名公开缩略图输出 cover_sm、cover_md 与 cover_share', () => {
    const signer = new CdnUrlSigner({
      enabled: true,
      urlPrefix: 'https://storage.moelian.longlian.online',
      authKey: 'mapper-secret',
      authTtlSeconds: 14_400,
      urlReusePercent: 50,
    });
    const mapper = new WorksMapper(new ResourceUrlService(createFakeStorage(), signer));
    const now = new Date('2026-12-25T00:00:00.000Z');
    const work: WorkWithCoverAndTags = {
      id: 42,
      title: '测试作品',
      author: '作者',
      group: null,
      content_type: ContentType.Manga,
      length_type: LengthType.Short,
      serial_status: SerialStatus.Serializing,
      status: PublishStatus.Published,
      description: '简介',
      creator_id: null,
      cover_id: 7,
      cover: {
        id: 7,
        type: ResourceType.Cover,
        creator_id: null,
        key: 'Cover/019a.webp',
        size: 1024n,
        status: ResourceStatus.Active,
        cleanup_claimed_at: null,
        created_at: now,
        updated_at: now,
      },
      workTags: [],
      published_at: now,
      last_chapter_published_at: now,
      deleted_at: null,
      created_at: now,
      updated_at: now,
    };

    const summary = mapper.toPublicSummary(work, undefined);
    expect(summary.coverUrl).toBe(
      'https://storage.moelian.longlian.online/Cover/019a.webp!cover_sm',
    );
    expect(summary.publishedAt).toBe(now.toISOString());
    expect(summary.updatedAt).toBe(now.toISOString());
    const detail = mapper.toPublicDetail(work, []);
    expect(detail.coverUrl).toBe(
      'https://storage.moelian.longlian.online/Cover/019a.webp!cover_md',
    );
    expect(detail.shareCoverUrl).toBe(
      'https://storage.moelian.longlian.online/Cover/019a.webp!cover_share',
    );
    expect(detail.publishedAt).toBe(now.toISOString());
    expect(detail.updatedAt).toBe(now.toISOString());
    expect(mapper.toAdminListItem(work).coverUrl).toBe(
      'https://storage.moelian.longlian.online/Cover/019a.webp!cover_sm',
    );
    expect(mapper.toAdminDetail(work).coverUrl).toBe(
      'https://storage.moelian.longlian.online/Cover/019a.webp!cover_md',
    );
  });

  it('getRandomPublic 仅抽取已上架作品并附带首章 ID，支持 excludeWorkIds 防重与全排除回退', async () => {
    await expect(service.getRandomPublic({})).rejects.toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
    });

    const publishedA = await testDb.db.work.create({
      data: {
        title: '已上架作品 A',
        content_type: ContentType.Manga,
        author: '作者 A',
        description: '简介 A',
        length_type: LengthType.Short,
        serial_status: SerialStatus.Serializing,
        status: PublishStatus.Published,
      },
    });
    const publishedB = await testDb.db.work.create({
      data: {
        title: '已上架作品 B',
        content_type: ContentType.Novel,
        author: '作者 B',
        description: '简介 B',
        length_type: LengthType.Long,
        serial_status: SerialStatus.Completed,
        status: PublishStatus.Published,
      },
    });
    await testDb.db.work.create({
      data: {
        title: '草稿作品',
        content_type: ContentType.Manga,
        author: '作者 C',
        description: '简介 C',
        length_type: LengthType.Short,
        serial_status: SerialStatus.Serializing,
        status: PublishStatus.Draft,
      },
    });
    await testDb.db.work.create({
      data: {
        title: '已软删作品',
        content_type: ContentType.Manga,
        author: '作者 D',
        description: '简介 D',
        length_type: LengthType.Short,
        serial_status: SerialStatus.Serializing,
        status: PublishStatus.Published,
        deleted_at: new Date(),
      },
    });

    // 为作品 A 创建草稿首章 + 2 话已发布章（顺序故意乱序插入，应命中 sort_order 最小的已发布章）
    const product1 = await testDb.db.resource.create({
      data: {
        type: ResourceType.ExtractManga,
        key: `ExtractManga/${publishedA.id}/ch-1`,
        size: 1024n,
        status: ResourceStatus.Active,
      },
    });
    const product2 = await testDb.db.resource.create({
      data: {
        type: ResourceType.ExtractManga,
        key: `ExtractManga/${publishedA.id}/ch-2`,
        size: 1024n,
        status: ResourceStatus.Active,
      },
    });
    await testDb.db.chapter.create({
      data: {
        work_id: publishedA.id,
        title: '草稿第 0 话',
        sort_order: 1,
        status: PublishStatus.Draft,
      },
    });
    const secondChapter = await testDb.db.chapter.create({
      data: {
        work_id: publishedA.id,
        title: '第二话',
        sort_order: 3,
        status: PublishStatus.Published,
        product_id: product2.id,
      },
    });
    const firstChapter = await testDb.db.chapter.create({
      data: {
        work_id: publishedA.id,
        title: '第一话',
        sort_order: 2,
        status: PublishStatus.Published,
        product_id: product1.id,
      },
    });
    expect(secondChapter.id).toBeGreaterThan(0);

    // 排除 B 时必然抽中 A，且返回最小 sort_order 的已发布章 ID 与正确章节数
    const pickA = await service.getRandomPublic({ excludeWorkIds: [publishedB.id] });
    expect(pickA.work.id).toBe(publishedA.id);
    expect(pickA.work.publishedChapterCount).toBe(2);
    expect(pickA.firstChapterId).toBe(firstChapter.id);

    // 排除 A 时必然抽中 B，B 无已发布章节则 firstChapterId 为 null
    const pickB = await service.getRandomPublic({ excludeWorkIds: [publishedA.id] });
    expect(pickB.work.id).toBe(publishedB.id);
    expect(pickB.work.publishedChapterCount).toBe(0);
    expect(pickB.firstChapterId).toBeNull();

    // 全部已上架作品都被排除时自动回退到全量已上架池，绝不抽到草稿/软删
    const fallback = await service.getRandomPublic({
      excludeWorkIds: [publishedA.id, publishedB.id],
    });
    expect([publishedA.id, publishedB.id]).toContain(fallback.work.id);

    // 按内容类型过滤抽取
    const onlyManga = await service.getRandomPublic({ contentType: ContentType.Manga });
    expect(onlyManga.work.id).toBe(publishedA.id);
    const onlyNovel = await service.getRandomPublic({ contentType: ContentType.Novel });
    expect(onlyNovel.work.id).toBe(publishedB.id);
  });

  it('getTimelinePublic 按站点时区返回近 7 天分组、同日同作品仅留最新章并过滤草稿与超窗数据', async () => {
    const workA = await testDb.db.work.create({
      data: {
        title: '漫画甲',
        content_type: ContentType.Manga,
        author: '作者甲',
        description: '简介甲',
        length_type: LengthType.Long,
        serial_status: SerialStatus.Serializing,
        status: PublishStatus.Published,
      },
    });
    const workB = await testDb.db.work.create({
      data: {
        title: '小说乙',
        content_type: ContentType.Novel,
        author: '作者乙',
        description: '简介乙',
        length_type: LengthType.Medium,
        serial_status: SerialStatus.Completed,
        status: PublishStatus.Published,
      },
    });
    const draftWork = await testDb.db.work.create({
      data: {
        title: '草稿丙',
        content_type: ContentType.Manga,
        author: '作者丙',
        description: '',
        length_type: LengthType.Short,
        serial_status: SerialStatus.Serializing,
        status: PublishStatus.Draft,
      },
    });

    // 基准时间：上海时间 2026-12-28 21:00:00（UTC 2026-12-28T13:00:00Z）
    const now = new Date('2026-12-28T13:00:00.000Z');
    const seedProduct = async (key: string, type: ResourceType) =>
      testDb.db.resource.create({
        data: { type, key, size: 1024n, status: ResourceStatus.Active },
      });

    // 当天同作品两话：应去重只保留更晚发布的第 2 话
    await testDb.db.chapter.create({
      data: {
        work_id: workA.id,
        title: '第一话',
        sort_order: 1,
        status: PublishStatus.Published,
        product_id: (await seedProduct(`ExtractManga/tl-a-1`, ResourceType.ExtractManga)).id,
        published_at: new Date('2026-12-28T02:00:00.000Z'), // 上海 10:00
      },
    });
    const workATodayLatest = await testDb.db.chapter.create({
      data: {
        work_id: workA.id,
        title: '第二话 樱子的寒假',
        sort_order: 2,
        status: PublishStatus.Published,
        product_id: (await seedProduct(`ExtractManga/tl-a-2`, ResourceType.ExtractManga)).id,
        published_at: new Date('2026-12-28T12:00:00.000Z'), // 上海 20:00
      },
    });
    // 跨 UTC 零点但在上海时间仍属 2026-12-28 00:30 的更新
    const workBTodayEarly = await testDb.db.chapter.create({
      data: {
        work_id: workB.id,
        title: '终章',
        sort_order: 10,
        status: PublishStatus.Published,
        product_id: (await seedProduct(`ExtractNovel/tl-b-10`, ResourceType.ExtractNovel)).id,
        published_at: new Date('2026-12-27T16:30:00.000Z'), // 上海 2026-12-28 00:30
      },
    });
    // 6 天前（第 7 天窗口边界内：2026-12-22 15:00 上海）
    const workAOldestInWindow = await testDb.db.chapter.create({
      data: {
        work_id: workA.id,
        title: '序章',
        sort_order: 1,
        status: PublishStatus.Published,
        product_id: (await seedProduct(`ExtractManga/tl-a-0`, ResourceType.ExtractManga)).id,
        published_at: new Date('2026-12-22T07:00:00.000Z'),
      },
    });
    // 7 天前（超出 7 天窗口：2026-12-21 23:00 上海）与草稿章/草稿作品均应被过滤
    await testDb.db.chapter.create({
      data: {
        work_id: workB.id,
        title: '超窗章节',
        sort_order: 1,
        status: PublishStatus.Published,
        product_id: (await seedProduct(`ExtractNovel/tl-b-1`, ResourceType.ExtractNovel)).id,
        published_at: new Date('2026-12-21T15:00:00.000Z'),
      },
    });
    await testDb.db.chapter.create({
      data: {
        work_id: workA.id,
        title: '草稿章',
        sort_order: 99,
        status: PublishStatus.Draft,
        published_at: new Date('2026-12-28T12:30:00.000Z'),
      },
    });
    await testDb.db.chapter.create({
      data: {
        work_id: draftWork.id,
        title: '草稿作品章',
        sort_order: 1,
        status: PublishStatus.Published,
        product_id: (await seedProduct(`ExtractManga/tl-draft-1`, ResourceType.ExtractManga)).id,
        published_at: new Date('2026-12-28T12:30:00.000Z'),
      },
    });

    const result = await service.getTimelinePublic({ days: 7 }, now);
    expect(result.days).toHaveLength(7);
    expect(result.days.map((day) => day.date)).toEqual([
      '2026-12-28',
      '2026-12-27',
      '2026-12-26',
      '2026-12-25',
      '2026-12-24',
      '2026-12-23',
      '2026-12-22',
    ]);

    const todayBucket = result.days[0];
    expect(todayBucket?.count).toBe(2);
    expect(todayBucket?.items.map((item) => item.work.id)).toEqual([workA.id, workB.id]);
    expect(todayBucket?.items[0]).toMatchObject({
      latestChapterId: workATodayLatest.id,
      latestChapterTitle: '第二话 樱子的寒假',
      latestChapterSortOrder: 2,
    });
    expect(todayBucket?.items[1]).toMatchObject({
      latestChapterId: workBTodayEarly.id,
      latestChapterTitle: '终章',
      latestChapterSortOrder: 10,
    });

    // 中间无更新的日期保留空桶
    expect(result.days[1]).toEqual({ date: '2026-12-27', count: 0, items: [] });

    // 按内容类型过滤时间线
    const novelTimeline = await service.getTimelinePublic(
      { days: 7, contentType: ContentType.Novel },
      now,
    );
    expect(novelTimeline.days[0]?.items.map((item) => item.work.id)).toEqual([workB.id]);

    // 第 7 天边界正常命中，超窗数据不入列
    const oldestBucket = result.days[6];
    expect(oldestBucket?.count).toBe(1);
    expect(oldestBucket?.items[0]?.latestChapterId).toBe(workAOldestInWindow.id);
  });

  it('getRankingsPublic 按自然日/自然周/自然月从 AnalyticsWorkMetric 三层零重叠聚合热度并支持 Redis 缓存与降级', async () => {
    const mangaA = await testDb.db.work.create({
      data: {
        title: '漫画甲',
        content_type: ContentType.Manga,
        author: '作者甲',
        description: '',
        length_type: LengthType.Short,
        serial_status: SerialStatus.Serializing,
        status: PublishStatus.Published,
      },
    });
    const novelB = await testDb.db.work.create({
      data: {
        title: '小说乙',
        content_type: ContentType.Novel,
        author: '作者乙',
        description: '',
        length_type: LengthType.Medium,
        serial_status: SerialStatus.Completed,
        status: PublishStatus.Published,
      },
    });
    const draftC = await testDb.db.work.create({
      data: {
        title: '草稿丙',
        content_type: ContentType.Manga,
        author: '作者丙',
        description: '',
        length_type: LengthType.Short,
        serial_status: SerialStatus.Serializing,
        status: PublishStatus.Draft,
      },
    });

    // 基准时间：上海时间 2026-12-30（周三）14:20 -> 已完成整点 2026-12-30 14:00+08 = 2026-12-30T06:00:00Z
    const now = new Date('2026-12-30T06:20:00.000Z');
    const seedMetric = (data: {
      granularity: AnalyticsGranularity;
      bucketStart: string;
      workId: number;
      chapterId?: number;
      detailViews?: bigint;
      chapterViews?: bigint;
      chapterCompletions?: bigint;
    }) =>
      testDb.db.analyticsWorkMetric.create({
        data: {
          granularity: data.granularity,
          bucket_start: new Date(data.bucketStart),
          work_id: data.workId,
          chapter_id: data.chapterId ?? 0,
          detail_views: data.detailViews ?? 0n,
          chapter_views: data.chapterViews ?? 0n,
          chapter_completions: data.chapterCompletions ?? 0n,
          reading_attempts: 0n,
          completed_attempts: 0n,
          share_clicks: 0n,
          quote_clicks: 0n,
        },
      });

    // 今日（12-30 10:00+08）Hour：mangaA=120，novelB=550，未上架 draftC 应过滤。
    await seedMetric({
      granularity: AnalyticsGranularity.Hour,
      bucketStart: '2026-12-30T02:00:00.000Z',
      workId: mangaA.id,
      detailViews: 10n,
      chapterViews: 20n,
      chapterCompletions: 5n,
    });
    await seedMetric({
      granularity: AnalyticsGranularity.Hour,
      bucketStart: '2026-12-30T02:00:00.000Z',
      workId: novelB.id,
      detailViews: 50n,
      chapterViews: 100n,
      chapterCompletions: 20n,
    });
    await seedMetric({
      granularity: AnalyticsGranularity.Hour,
      bucketStart: '2026-12-30T02:00:00.000Z',
      workId: draftC.id,
      chapterCompletions: 999n,
    });

    // 本周已归档自然日（周一 12-28 00:00+08 = 12-27T16:00:00Z）Day + 同日保留 Hour（验证零重复叠加）：
    // mangaA = 200*3 + 50*10 = 1100（本周累计应为 120 + 1100 = 1220）
    await seedMetric({
      granularity: AnalyticsGranularity.Day,
      bucketStart: '2026-12-27T16:00:00.000Z',
      workId: mangaA.id,
      chapterViews: 200n,
      chapterCompletions: 50n,
    });
    await seedMetric({
      granularity: AnalyticsGranularity.Hour,
      bucketStart: '2026-12-28T03:00:00.000Z',
      workId: mangaA.id,
      chapterViews: 200n,
      chapterCompletions: 50n,
    });

    // 本月完整自然周（12-14..12-21 周一 00:00+08 = 12-13T16:00:00Z）Week + 同周保留 Day（验证零重复）：
    // novelB = 1000*10 = 10000（本月累计应为 550 + 10000 = 10550）
    await seedMetric({
      granularity: AnalyticsGranularity.Week,
      bucketStart: '2026-12-13T16:00:00.000Z',
      workId: novelB.id,
      chapterCompletions: 1000n,
    });
    await seedMetric({
      granularity: AnalyticsGranularity.Day,
      bucketStart: '2026-12-14T16:00:00.000Z',
      workId: novelB.id,
      chapterCompletions: 1000n,
    });

    // 上月（11-28）数据不应计入本月榜
    await seedMetric({
      granularity: AnalyticsGranularity.Day,
      bucketStart: '2026-11-27T16:00:00.000Z',
      workId: mangaA.id,
      chapterCompletions: 5000n,
    });

    const dayRank = await service.getRankingsPublic({ period: 'day', limit: 9 }, now);
    expect(dayRank.updatedAt).toBe('2026-12-30T06:00:00.000Z');
    expect(
      dayRank.items.map((item) => ({ id: item.work.id, rank: item.rank, heat: item.heatScore })),
    ).toEqual([
      { id: novelB.id, rank: 1, heat: 550 },
      { id: mangaA.id, rank: 2, heat: 120 },
    ]);

    const weekRank = await service.getRankingsPublic({ period: 'week', limit: 9 }, now);
    expect(
      weekRank.items.map((item) => ({ id: item.work.id, rank: item.rank, heat: item.heatScore })),
    ).toEqual([
      { id: mangaA.id, rank: 1, heat: 1220 },
      { id: novelB.id, rank: 2, heat: 550 },
    ]);

    const monthRank = await service.getRankingsPublic({ period: 'month', limit: 9 }, now);
    expect(
      monthRank.items.map((item) => ({ id: item.work.id, rank: item.rank, heat: item.heatScore })),
    ).toEqual([
      { id: novelB.id, rank: 1, heat: 10550 },
      { id: mangaA.id, rank: 2, heat: 1220 },
    ]);

    const mangaMonthRank = await service.getRankingsPublic(
      { period: 'month', contentType: ContentType.Manga, limit: 9 },
      now,
    );
    expect(mangaMonthRank.items.map((item) => item.work.id)).toEqual([mangaA.id]);

    // Redis 缓存命中、TTL 对齐下一个 :06，且下架作品在命中缓存时会被实时过滤
    const store = new Map<string, string>();
    const setSpy = vi.fn<(key: string, value: string, ex: string, ttl: number) => Promise<string>>(
      async (key, value) => {
        store.set(key, value);
        return 'OK';
      },
    );
    const getSpy = vi.fn<(key: string) => Promise<string | null>>(
      async (key) => store.get(key) ?? null,
    );
    const fakeRedis = { get: getSpy, set: setSpy } as unknown as Redis;
    const fakeConfig = { redis: { keyPrefix: 'test' } } as unknown as AppConfigService;
    const cachedService = new WorksService(
      testDb.db,
      worksRepository,
      worksMapper,
      resourcesService,
      analyticsQueryService,
      fakeRedis,
      fakeConfig,
      logger,
    );

    const firstCall = await cachedService.getRankingsPublic({ period: 'month', limit: 9 }, now);
    expect(firstCall.items).toHaveLength(2);
    expect(setSpy).toHaveBeenCalledTimes(1);
    // 14:20 -> 下一个整点 15:08 = 48 分钟 = 2880 秒
    expect(setSpy).toHaveBeenCalledWith('test:rank:hot:month:all', expect.any(String), 'EX', 2880);

    // 将第 1 名 novelB 下架后再次命中缓存，结果应自动跳过 novelB 并重排 rank=1
    await testDb.db.work.update({
      where: { id: novelB.id },
      data: { status: PublishStatus.Draft },
    });
    const secondCall = await cachedService.getRankingsPublic({ period: 'month', limit: 9 }, now);
    expect(secondCall.items.map((item) => ({ id: item.work.id, rank: item.rank }))).toEqual([
      { id: mangaA.id, rank: 1 },
    ]);
    expect(setSpy).toHaveBeenCalledTimes(1);

    // Redis 读写异常时应优雅降级直查 PG 并记录告警日志，不中断接口响应
    const warnSpy = vi.fn<() => void>();
    const brokenRedis = {
      get: vi.fn<() => Promise<never>>(async () => {
        throw new Error('ECONNREFUSED');
      }),
      set: vi.fn<() => Promise<never>>(async () => {
        throw new Error('ECONNREFUSED');
      }),
    } as unknown as Redis;
    const degradedService = new WorksService(
      testDb.db,
      worksRepository,
      worksMapper,
      resourcesService,
      analyticsQueryService,
      brokenRedis,
      fakeConfig,
      { info: vi.fn<() => void>(), warn: warnSpy } as unknown as AppLoggerService,
    );
    const degradedRes = await degradedService.getRankingsPublic({ period: 'month', limit: 9 }, now);
    expect(degradedRes.items.map((item) => item.work.id)).toEqual([mangaA.id]);
    expect(warnSpy).toHaveBeenCalledTimes(2);
  });
});
