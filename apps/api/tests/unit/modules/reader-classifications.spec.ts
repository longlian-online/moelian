import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppLoggerService } from '#infra/observability/logger.service.ts';
import type { ObjectStorageService } from '#infra/storage/object-storage.service.ts';
import type { AnalyticsQueryService } from '#modules/analytics/analytics-query.service.ts';
import { ChaptersMapper } from '#modules/chapters/chapters.mapper.ts';
import { ChaptersService } from '#modules/chapters/chapters.service.ts';
import { ReaderClassificationsMapper } from '#modules/reader-classifications/reader-classifications.mapper.ts';
import { ReaderClassificationsService } from '#modules/reader-classifications/reader-classifications.service.ts';
import { ResourceUrlService } from '#modules/resources/resource-url.service.ts';
import { ResourcesService } from '#modules/resources/resources.service.ts';
import { TagsMapper } from '#modules/tags/tags.mapper.ts';
import { TagsService } from '#modules/tags/tags.service.ts';
import { WorksMapper } from '#modules/works/works.mapper.ts';
import { WorksRepository } from '#modules/works/works.repository.ts';
import { WorksService } from '#modules/works/works.service.ts';
import { PublicReaderClassificationSubmitBodySchema } from '@moelian/contracts/public';
import {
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

const SAMPLE_UUID = '550e8400-e29b-41d4-a716-446655440000';

describe('ReaderClassificationsModule 动态 Tag.kind 校验、幂等冲突与 adopted 统计聚合', () => {
  let testDb: PgliteTestDb;
  let service: ReaderClassificationsService;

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
    const tagsService = new TagsService(
      testDb.db,
      new TagsMapper(resourceUrlService),
      resourcesService,
    );
    const analyticsQueryService = {} as unknown as AnalyticsQueryService;
    const worksService = new WorksService(
      testDb.db,
      new WorksRepository(testDb.db),
      new WorksMapper(resourceUrlService),
      resourcesService,
      tagsService,
      analyticsQueryService,
    );
    const chaptersService = new ChaptersService(
      testDb.db,
      new ChaptersMapper(),
      storage,
      worksService,
      resourcesService,
      analyticsQueryService,
    );
    service = new ReaderClassificationsService(
      testDb.db,
      new ReaderClassificationsMapper(),
      chaptersService,
      tagsService,
    );
  }, 30_000);

  beforeEach(async () => {
    await testDb.reset();
  });

  afterAll(async () => {
    await testDb.close();
  });

  const seedReadableWork = async (serialStatus: SerialStatus) => {
    const product1 = await testDb.db.resource.create({
      data: {
        type: ResourceType.ExtractManga,
        key: `ExtractManga/p1-${Math.random()}/`,
        size: 100n,
        status: ResourceStatus.Active,
      },
    });
    const product2 = await testDb.db.resource.create({
      data: {
        type: ResourceType.ExtractManga,
        key: `ExtractManga/p2-${Math.random()}/`,
        size: 100n,
        status: ResourceStatus.Active,
      },
    });
    const work = await testDb.db.work.create({
      data: {
        title: `测试作品-${Math.random()}`,
        content_type: ContentType.Manga,
        author: '作者',
        description: '简介',
        length_type: LengthType.Short,
        serial_status: serialStatus,
        status: PublishStatus.Published,
      },
    });
    const ch1 = await testDb.db.chapter.create({
      data: {
        work_id: work.id,
        sort_order: 1,
        title: '第一话',
        status: PublishStatus.Published,
        product_id: product1.id,
        published_at: new Date(),
      },
    });
    const ch2 = await testDb.db.chapter.create({
      data: {
        work_id: work.id,
        sort_order: 2,
        title: '第二话',
        status: PublishStatus.Published,
        product_id: product2.id,
        published_at: new Date(),
      },
    });
    return { work, ch1, ch2 };
  };

  it('Schema 去重题材标签、校验 1-3 个数量范围并将 requestId 转为小写 UUID', () => {
    const parsed = PublicReaderClassificationSubmitBodySchema.parse({
      workId: 1,
      chapterId: 10,
      genreTagIds: [2, 2, 3],
      requestId: SAMPLE_UUID.toUpperCase(),
    });
    expect(parsed).toEqual({
      workId: 1,
      chapterId: 10,
      genreTagIds: [2, 3],
      endingTagId: null,
      requestId: SAMPLE_UUID,
    });
  });

  it('submit 按 Tag.kind 校验题材与结局、支持 requestId 幂等与冲突拦截', async () => {
    const { work, ch1, ch2 } = await seedReadableWork(SerialStatus.Completed);
    const genreA = await testDb.db.tag.create({ data: { name: '奇幻', kind: TagKind.Genre } });
    const genreB = await testDb.db.tag.create({ data: { name: '校园', kind: TagKind.Genre } });
    const endingOpen = await testDb.db.tag.create({ data: { name: 'OE', kind: TagKind.Ending } });
    await testDb.db.tag.create({ data: { name: '自定义好结局', kind: TagKind.Ending } });

    await expect(
      service.submit({
        workId: work.id,
        chapterId: ch1.id,
        genreTagIds: [genreA.id, genreB.id],
        endingTagId: null,
        requestId: SAMPLE_UUID,
      }),
    ).resolves.toEqual({ scene: ReaderClassificationScene.FirstChapter });

    await expect(
      service.submit({
        workId: work.id,
        chapterId: ch1.id,
        genreTagIds: [genreB.id, genreA.id],
        endingTagId: null,
        requestId: SAMPLE_UUID,
      }),
    ).resolves.toEqual({ scene: ReaderClassificationScene.FirstChapter });

    await expect(
      service.submit({
        workId: work.id,
        chapterId: ch1.id,
        genreTagIds: [genreA.id],
        endingTagId: null,
        requestId: SAMPLE_UUID,
      }),
    ).rejects.toMatchObject({ code: 'REQUEST_ID_CONFLICT', status: 409 });

    // 完结末章缺结局拒收（库内已有 2 个活跃 Ending 标签）
    await expect(
      service.submit({
        workId: work.id,
        chapterId: ch2.id,
        genreTagIds: [genreA.id],
        endingTagId: null,
        requestId: '550e8400-e29b-41d4-a716-446655440001',
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST', status: 400 });

    // 把 Genre 标签当结局提交或把 Ending 标签当题材提交均抛 CLASSIFICATION_TAG_STALE
    await expect(
      service.submit({
        workId: work.id,
        chapterId: ch2.id,
        genreTagIds: [genreA.id],
        endingTagId: genreB.id,
        requestId: '550e8400-e29b-41d4-a716-446655440002',
      }),
    ).rejects.toMatchObject({ code: 'CLASSIFICATION_TAG_STALE', status: 409 });

    await expect(
      service.submit({
        workId: work.id,
        chapterId: ch2.id,
        genreTagIds: [endingOpen.id],
        endingTagId: endingOpen.id,
        requestId: '550e8400-e29b-41d4-a716-446655440004',
      }),
    ).rejects.toMatchObject({ code: 'CLASSIFICATION_TAG_STALE', status: 409 });

    // 合法非 HE/BE 名称的 Ending 标签可正常投票
    await expect(
      service.submit({
        workId: work.id,
        chapterId: ch2.id,
        genreTagIds: [genreA.id],
        endingTagId: endingOpen.id,
        requestId: '550e8400-e29b-41d4-a716-446655440003',
      }),
    ).resolves.toEqual({ scene: ReaderClassificationScene.CompletedLastChapter });
  });

  it('getWorkSummary 返回结构化 officialTags、动态结局列表及每项 adopted 状态', async () => {
    const { work, ch1, ch2 } = await seedReadableWork(SerialStatus.Completed);
    const officialTag = await testDb.db.tag.create({ data: { name: '校园', kind: TagKind.Genre } });
    const suspenseTag = await testDb.db.tag.create({ data: { name: '悬疑', kind: TagKind.Genre } });
    const deletedTag = await testDb.db.tag.create({
      data: { name: '已删标签', kind: TagKind.Genre },
    });
    const heTag = await testDb.db.tag.create({ data: { name: 'HE', kind: TagKind.Ending } });
    const oeTag = await testDb.db.tag.create({ data: { name: 'OE', kind: TagKind.Ending } });
    await testDb.db.workTag.createMany({
      data: [
        { work_id: work.id, tag_id: officialTag.id },
        { work_id: work.id, tag_id: suspenseTag.id },
        { work_id: work.id, tag_id: heTag.id },
      ],
    });

    await service.submit({
      workId: work.id,
      chapterId: ch1.id,
      genreTagIds: [suspenseTag.id],
      endingTagId: null,
      requestId: '550e8400-e29b-41d4-a716-446655440010',
    });
    await service.submit({
      workId: work.id,
      chapterId: ch2.id,
      genreTagIds: [suspenseTag.id, deletedTag.id],
      endingTagId: heTag.id,
      requestId: '550e8400-e29b-41d4-a716-446655440011',
    });
    await service.submit({
      workId: work.id,
      chapterId: ch2.id,
      genreTagIds: [deletedTag.id],
      endingTagId: oeTag.id,
      requestId: '550e8400-e29b-41d4-a716-446655440012',
    });

    await testDb.db.tag.update({
      where: { id: deletedTag.id },
      data: { deleted_at: new Date() },
    });

    const summary = await service.getWorkSummary(work.id);
    expect(summary).toEqual({
      workId: work.id,
      title: work.title,
      serialStatus: 'Completed',
      officialTags: [
        { id: officialTag.id, name: '校园', kind: TagKind.Genre },
        { id: suspenseTag.id, name: '悬疑', kind: TagKind.Genre },
        { id: heTag.id, name: 'HE', kind: TagKind.Ending },
      ],
      totals: {
        all: 3,
        firstChapter: 1,
        serialLatestChapter: 0,
        completedLastChapter: 2,
      },
      endings: [
        { tagId: heTag.id, name: 'HE', deleted: false, count: 1, adopted: true },
        { tagId: oeTag.id, name: 'OE', deleted: false, count: 1, adopted: false },
      ],
      genres: [
        {
          tagId: suspenseTag.id,
          name: '悬疑',
          deleted: false,
          total: 2,
          firstChapter: 1,
          serialLatestChapter: 0,
          completedLastChapter: 1,
          adopted: true,
        },
        {
          tagId: deletedTag.id,
          name: '已删标签',
          deleted: true,
          total: 2,
          firstChapter: 0,
          serialLatestChapter: 0,
          completedLastChapter: 2,
          adopted: false,
        },
      ],
    });
  });
});
