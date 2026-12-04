import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { ResourceType } from '@moelian/contracts/common';
import { PublicReaderClassificationSubmitBodySchema } from '@moelian/contracts/public';
import {
  ContentType,
  LengthType,
  ReaderClassificationScene,
  SerialStatus,
  Status,
} from '@moelian/db';

import type { CosService } from '../../../src/infra/cos/cos.service.ts';
import type { AppLoggerService } from '../../../src/infra/observability/logger.service.ts';
import type { AnalyticsQueryService } from '../../../src/modules/analytics/analytics-query.service.ts';
import { ChaptersMapper } from '../../../src/modules/chapters/chapters.mapper.ts';
import { ChaptersService } from '../../../src/modules/chapters/chapters.service.ts';
import { ReaderClassificationsMapper } from '../../../src/modules/reader-classifications/reader-classifications.mapper.ts';
import { ReaderClassificationsService } from '../../../src/modules/reader-classifications/reader-classifications.service.ts';
import { ResourceUrlService } from '../../../src/modules/resources/resource-url.service.ts';
import { ResourcesService } from '../../../src/modules/resources/resources.service.ts';
import { TagsMapper } from '../../../src/modules/tags/tags.mapper.ts';
import { TagsService } from '../../../src/modules/tags/tags.service.ts';
import { createPgliteTestDb } from '../../helpers/pglite-db.ts';
import type { PgliteTestDb } from '../../helpers/pglite-db.ts';

const SAMPLE_UUID = '550e8400-e29b-41d4-a716-446655440000';

describe('ReaderClassificationsModule 规则校验、幂等冲突与统计聚合', () => {
  let testDb: PgliteTestDb;
  let service: ReaderClassificationsService;

  beforeAll(async () => {
    testDb = await createPgliteTestDb();
    const cos = {
      getPublicReadUrl: vi.fn<(key: string) => string>((key) => `https://cdn.example.com/${key}`),
      getPresignedUploadUrl: vi.fn<() => string>(),
      deleteObject: vi.fn<() => Promise<void>>(),
      deleteDirectory: vi.fn<() => Promise<void>>(),
    } as unknown as CosService;
    const logger = {
      info: vi.fn<() => void>(),
      warn: vi.fn<() => void>(),
    } as unknown as AppLoggerService;

    const resourceUrlService = new ResourceUrlService(cos);
    const resourcesService = new ResourcesService(testDb.db, cos, logger);
    const tagsService = new TagsService(
      testDb.db,
      new TagsMapper(resourceUrlService),
      resourcesService,
    );
    const chaptersService = new ChaptersService(
      testDb.db,
      new ChaptersMapper(),
      cos,
      resourcesService,
      resourceUrlService,
      {} as unknown as AnalyticsQueryService,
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
        name: 'p1',
        ext: '',
        size: 100,
        status: Status.Enable,
        updated_at: new Date(),
      },
    });
    const product2 = await testDb.db.resource.create({
      data: {
        type: ResourceType.ExtractManga,
        key: `ExtractManga/p2-${Math.random()}/`,
        name: 'p2',
        ext: '',
        size: 100,
        status: Status.Enable,
        updated_at: new Date(),
      },
    });
    const work = await testDb.db.work.create({
      data: {
        biz_no: `biz-${Date.now()}-${Math.random()}`,
        title: '测试作品',
        content_type: ContentType.Manga,
        author: '作者',
        description: '简介',
        length_type: LengthType.Short,
        serial_status: serialStatus,
        status: Status.Enable,
      },
    });
    const ch1 = await testDb.db.chapter.create({
      data: {
        biz_no: `ch1-${Date.now()}-${Math.random()}`,
        work_id: work.id,
        no: 1,
        priority: 1,
        title: '第一话',
        content_type: ContentType.Manga,
        status: Status.Enable,
        product_id: product1.id,
      },
    });
    const ch2 = await testDb.db.chapter.create({
      data: {
        biz_no: `ch2-${Date.now()}-${Math.random()}`,
        work_id: work.id,
        no: 2,
        priority: 2,
        title: '第二话',
        content_type: ContentType.Manga,
        status: Status.Enable,
        product_id: product2.id,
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

    expect(
      PublicReaderClassificationSubmitBodySchema.safeParse({
        workId: 1,
        chapterId: 10,
        genreTagIds: [1, 2, 3, 4],
        requestId: SAMPLE_UUID,
      }).success,
    ).toBe(false);
  });

  it('submit 校验 requestId 幂等、载荷冲突 REQUEST_ID_CONFLICT、完结末章结局必填与标签时效', async () => {
    const { work, ch1, ch2 } = await seedReadableWork(SerialStatus.Completed);
    const genreA = await testDb.db.tag.create({
      data: { content: '奇幻', updated_at: new Date() },
    });
    const genreB = await testDb.db.tag.create({
      data: { content: '校园', updated_at: new Date() },
    });
    const heTag = await testDb.db.tag.create({ data: { content: 'HE', updated_at: new Date() } });
    await testDb.db.tag.create({ data: { content: 'BE', updated_at: new Date() } });

    // 首章成功写入 + 同 requestId 乱序标签幂等重试 + 不同载荷抛冲突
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

    // 模拟并发写入绕过前检触发真实唯一约束 P2002，验证回查幂等返回与冲突拦截。
    const preCheckSpy = vi
      .spyOn(testDb.db.readerClassificationSubmission, 'findUnique')
      .mockResolvedValueOnce(null);
    await expect(
      service.submit({
        workId: work.id,
        chapterId: ch1.id,
        genreTagIds: [genreB.id, genreA.id],
        endingTagId: null,
        requestId: SAMPLE_UUID,
      }),
    ).resolves.toEqual({ scene: ReaderClassificationScene.FirstChapter });

    preCheckSpy.mockResolvedValueOnce(null);
    await expect(
      service.submit({
        workId: work.id,
        chapterId: ch1.id,
        genreTagIds: [genreA.id],
        endingTagId: null,
        requestId: SAMPLE_UUID,
      }),
    ).rejects.toMatchObject({ code: 'REQUEST_ID_CONFLICT', status: 409 });
    preCheckSpy.mockRestore();

    // 完结末章缺结局拒收
    await expect(
      service.submit({
        workId: work.id,
        chapterId: ch2.id,
        genreTagIds: [genreA.id],
        endingTagId: null,
        requestId: '550e8400-e29b-41d4-a716-446655440001',
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST', status: 400 });

    // 不存在或失效标签抛 CLASSIFICATION_TAG_STALE
    await expect(
      service.submit({
        workId: work.id,
        chapterId: ch2.id,
        genreTagIds: [genreA.id],
        endingTagId: 999_999,
        requestId: '550e8400-e29b-41d4-a716-446655440002',
      }),
    ).rejects.toMatchObject({ code: 'CLASSIFICATION_TAG_STALE', status: 409 });

    // 合法完结末章投票成功
    await expect(
      service.submit({
        workId: work.id,
        chapterId: ch2.id,
        genreTagIds: [genreA.id],
        endingTagId: heTag.id,
        requestId: '550e8400-e29b-41d4-a716-446655440003',
      }),
    ).resolves.toEqual({ scene: ReaderClassificationScene.CompletedLastChapter });
  });

  it('getWorkSummary 聚合三场景总数、HE/BE 结局分布并按总票数倒序排列题材（保留已删标记）', async () => {
    const { work, ch1, ch2 } = await seedReadableWork(SerialStatus.Completed);
    const officialTag = await testDb.db.tag.create({
      data: { content: '校园', updated_at: new Date() },
    });
    const suspenseTag = await testDb.db.tag.create({
      data: { content: '悬疑', updated_at: new Date() },
    });
    const deletedTag = await testDb.db.tag.create({
      data: { content: '已删标签', updated_at: new Date() },
    });
    const heTag = await testDb.db.tag.create({ data: { content: 'he', updated_at: new Date() } });
    const beTag = await testDb.db.tag.create({ data: { content: 'BE', updated_at: new Date() } });
    await testDb.db.workTags.createMany({
      data: [
        { work_id: work.id, tag_id: officialTag.id },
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
      endingTagId: beTag.id,
      requestId: '550e8400-e29b-41d4-a716-446655440012',
    });

    await testDb.db.tag.update({
      where: { id: deletedTag.id },
      data: { deleted_at: new Date() },
    });

    const summary = await service.getWorkSummary(work.id);
    expect(summary).toEqual({
      workId: work.id,
      title: '测试作品',
      serialStatus: 'Completed',
      officialTags: ['校园', 'he'],
      totals: {
        all: 3,
        firstChapter: 1,
        serialLatestChapter: 0,
        completedLastChapter: 2,
      },
      endings: [
        { content: 'HE', count: 1 },
        { content: 'BE', count: 1 },
      ],
      genres: [
        {
          tagId: suspenseTag.id,
          content: '悬疑',
          deleted: false,
          total: 2,
          firstChapter: 1,
          serialLatestChapter: 0,
          completedLastChapter: 1,
        },
        {
          tagId: deletedTag.id,
          content: '已删标签',
          deleted: true,
          total: 2,
          firstChapter: 0,
          serialLatestChapter: 0,
          completedLastChapter: 2,
        },
      ],
    });
  });
});
