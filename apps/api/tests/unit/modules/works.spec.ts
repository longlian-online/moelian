import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppLoggerService } from '#infra/observability/logger.service.ts';
import type { ObjectStorageService } from '#infra/storage/object-storage.service.ts';
import { AnalyticsQueryService } from '#modules/analytics/analytics-query.service.ts';
import { AnalyticsMapper } from '#modules/analytics/analytics.mapper.ts';
import { AnalyticsRepository } from '#modules/analytics/analytics.repository.ts';
import { ResourceUrlService } from '#modules/resources/resource-url.service.ts';
import { ResourcesService } from '#modules/resources/resources.service.ts';
import { TagsMapper } from '#modules/tags/tags.mapper.ts';
import { TagsService } from '#modules/tags/tags.service.ts';
import { WorksMapper } from '#modules/works/works.mapper.ts';
import { WorksRepository } from '#modules/works/works.repository.ts';
import { WorksService } from '#modules/works/works.service.ts';
import { AdminWorkUpdateBodySchema } from '@moelian/contracts/admin';
import {
  AccountStatus,
  ContentType,
  LengthType,
  PublishStatus,
  ReaderClassificationScene,
  ResourceStatus,
  ResourceType,
  SerialStatus,
  TagKind,
} from '@moelian/db';

import { createPgliteTestDb } from '../../helpers/pglite-db.ts';
import type { PgliteTestDb } from '../../helpers/pglite-db.ts';

describe('WorksService & WorksRepository（无环 DAG + 原子建改 + WorkHourlyMetric 排序）', () => {
  let testDb: PgliteTestDb;
  let service: WorksService;

  beforeAll(async () => {
    testDb = await createPgliteTestDb();
    const storage = {
      getPublicReadUrl: vi.fn<(key: string) => string>((key) => `https://cdn.example.com/${key}`),
      getPresignedUploadUrl: vi.fn<() => Promise<string>>(),
      deleteObject: vi.fn<() => Promise<void>>(),
      deleteDirectory: vi.fn<() => Promise<void>>(),
    } as unknown as ObjectStorageService;
    const logger = {
      info: vi.fn<() => void>(),
      warn: vi.fn<() => void>(),
    } as unknown as AppLoggerService;

    const resourceUrlService = new ResourceUrlService(storage);
    const resourcesService = new ResourcesService(testDb.db, storage, logger);
    const analyticsQueryService = new AnalyticsQueryService(
      testDb.db,
      new AnalyticsRepository(testDb.db),
      new AnalyticsMapper(resourceUrlService),
    );
    const tagsService = new TagsService(
      testDb.db,
      new TagsMapper(resourceUrlService),
      resourcesService,
    );

    service = new WorksService(
      testDb.db,
      new WorksRepository(testDb.db),
      new WorksMapper(resourceUrlService),
      resourcesService,
      tagsService,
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

  it('验证公开列表 UPDATE 排序（last_chapter_published_at）与后台多维筛选及 WorkHourlyMetric 排序', async () => {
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
    await testDb.db.chapter.create({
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
    await testDb.db.workHourlyMetric.createMany({
      data: [
        {
          stat_hour: new Date('2026-12-01T00:00:00.000Z'),
          work_id: workOld.id,
          detail_views: 10n,
          chapter_views: 50n,
          chapter_completions: 20n,
        },
        {
          stat_hour: new Date('2026-12-01T00:00:00.000Z'),
          work_id: workMid.id,
          detail_views: 30n,
          chapter_views: 25n,
          chapter_completions: 10n,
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
    expect(byUpdate.items[0]?.coverUrl).toBeNull();

    const byViewCount = await service.listAdmin({
      page: 1,
      limit: 24,
      sort: 'viewCount',
      order: 'desc',
    });
    expect(byViewCount.items.map((item) => item.id)).toEqual([workMid.id, workOld.id]);
    expect(byViewCount.items[0]?.viewCount).toBe(30);

    const byChapterViews = await service.listAdmin({
      page: 1,
      limit: 24,
      sort: 'chapterViewCount',
      order: 'desc',
    });
    expect(byChapterViews.items.map((item) => item.id)).toEqual([workOld.id, workMid.id]);

    const readyDraftOnly = await service.listAdmin({
      page: 1,
      limit: 24,
      hasReadyDraft: true,
    });
    expect(readyDraftOnly.items.map((item) => item.id)).toEqual([workMid.id]);

    const classifiedOnly = await service.listAdmin({
      page: 1,
      limit: 24,
      hasClassification: true,
      tagIds: [tagSchool.id, tagMagic.id],
    });
    expect(classifiedOnly.items.map((item) => item.id)).toEqual([workOld.id]);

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
});
