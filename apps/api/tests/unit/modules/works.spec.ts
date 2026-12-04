import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { ResourceType } from '@moelian/contracts/common';
import { ContentType, LengthType, Role, SerialStatus, Status } from '@moelian/db';

import type { CosService } from '../../../src/infra/cos/cos.service.ts';
import type { AppLoggerService } from '../../../src/infra/observability/logger.service.ts';
import { AnalyticsQueryService } from '../../../src/modules/analytics/analytics-query.service.ts';
import { AnalyticsMapper } from '../../../src/modules/analytics/analytics.mapper.ts';
import { AnalyticsRepository } from '../../../src/modules/analytics/analytics.repository.ts';
import { ChaptersMapper } from '../../../src/modules/chapters/chapters.mapper.ts';
import { ChaptersService } from '../../../src/modules/chapters/chapters.service.ts';
import { ResourceUrlService } from '../../../src/modules/resources/resource-url.service.ts';
import { ResourcesService } from '../../../src/modules/resources/resources.service.ts';
import { TagsMapper } from '../../../src/modules/tags/tags.mapper.ts';
import { TagsService } from '../../../src/modules/tags/tags.service.ts';
import { WorksMapper } from '../../../src/modules/works/works.mapper.ts';
import { WorksRepository } from '../../../src/modules/works/works.repository.ts';
import { WorksService } from '../../../src/modules/works/works.service.ts';
import { createPgliteTestDb } from '../../helpers/pglite-db.ts';
import type { PgliteTestDb } from '../../helpers/pglite-db.ts';

describe('WorksService & WorksRepository（PGlite 真实 SQL 行为测试）', () => {
  let testDb: PgliteTestDb;
  let service: WorksService;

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
    const analyticsQueryService = new AnalyticsQueryService(
      testDb.db,
      new AnalyticsRepository(testDb.db),
      new AnalyticsMapper(resourceUrlService),
    );
    const chaptersService = new ChaptersService(
      testDb.db,
      new ChaptersMapper(),
      cos,
      resourcesService,
      resourceUrlService,
      analyticsQueryService,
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
      chaptersService,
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

  const seedCover = (name: string, status: Status = Status.Disable) =>
    testDb.db.resource.create({
      data: {
        type: ResourceType.Cover,
        key: `Cover/${name}.webp`,
        name,
        ext: 'webp',
        size: 1024,
        status,
        updated_at: new Date(),
      },
    });

  it('创建、更新、封面切换、标签绑定与删除校验完整闭环（含 WORK_TITLE_CONFLICT / TAG_NOT_FOUND / WORK_HAS_CHAPTERS）', async () => {
    const creator = await testDb.db.user.create({
      data: {
        username: 'works_creator',
        nickname: '作品创建者',
        password: 'unused-hash-placeholder',
        role: Role.SuperAdmin,
        status: Status.Enable,
      },
    });
    const created = await service.create(
      {
        title: '星月物语',
        contentType: ContentType.Manga,
        author: '作者甲',
        group: '汉化组A',
        description: '简介',
        lengthType: LengthType.Short,
      },
      creator.id,
    );

    await expect(
      service.create(
        {
          title: '星月物语',
          contentType: ContentType.Manga,
          author: '作者乙',
          description: '重复标题',
          lengthType: LengthType.Short,
        },
        creator.id,
      ),
    ).rejects.toMatchObject({ code: 'WORK_TITLE_CONFLICT', status: 409 });

    const cover1 = await seedCover('c1');
    const cover2 = await seedCover('c2');
    await service.updateCover(created.id, cover1.id);
    await service.updateCover(created.id, cover2.id);
    expect((await testDb.db.resource.findUnique({ where: { id: cover1.id } }))?.status).toBe(
      Status.Disable,
    );
    expect((await testDb.db.resource.findUnique({ where: { id: cover2.id } }))?.status).toBe(
      Status.Enable,
    );

    await expect(service.updateTags(999_999, [1])).rejects.toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
    });

    const tagA = await testDb.db.tag.create({ data: { content: '校园', updated_at: new Date() } });
    const tagB = await testDb.db.tag.create({ data: { content: '奇幻', updated_at: new Date() } });
    await expect(service.updateTags(created.id, [tagA.id, 999_999])).rejects.toMatchObject({
      code: 'TAG_NOT_FOUND',
      status: 404,
    });

    await service.updateTags(created.id, [tagA.id, tagB.id, tagB.id]);
    const detail = await service.getAdminDetail(created.id);
    expect(detail).toMatchObject({
      id: created.id,
      title: '星月物语',
      coverId: cover2.id,
      coverUrl: 'https://cdn.example.com/Cover/c2.webp',
      tagIds: [tagA.id, tagB.id],
      tags: ['校园', '奇幻'],
      viewCount: 0,
      chapterViewCount: 0,
    });

    const product = await testDb.db.resource.create({
      data: {
        type: ResourceType.ExtractManga,
        key: 'ExtractManga/w1/c1/',
        name: 'c1',
        ext: '',
        size: 512,
        status: Status.Enable,
        updated_at: new Date(),
      },
    });
    const chapter = await testDb.db.chapter.create({
      data: {
        biz_no: 'ch-1',
        work_id: created.id,
        no: 1,
        priority: 10,
        title: '第一话',
        content_type: ContentType.Manga,
        status: Status.Disable,
        product_id: product.id,
      },
    });

    await expect(service.publishAllChapters(created.id)).resolves.toEqual({
      published: 1,
      skipped: 0,
    });

    await expect(service.delete(created.id)).rejects.toMatchObject({
      code: 'WORK_HAS_CHAPTERS',
      status: 409,
    });

    await testDb.db.chapter.update({
      where: { id: chapter.id },
      data: { deleted_at: new Date() },
    });
    await service.delete(created.id);

    expect((await testDb.db.work.findUnique({ where: { id: created.id } }))?.deleted_at).not.toBe(
      null,
    );
    expect((await testDb.db.resource.findUnique({ where: { id: cover2.id } }))?.status).toBe(
      Status.Disable,
    );
  });

  it('真实 SQL 验证公开列表 UPDATE 排序（DISTINCT ON）、ANY/ALL 标签筛选、推荐与后台 bound 分段分页', async () => {
    const tagSchool = await testDb.db.tag.create({
      data: { content: '校园', updated_at: new Date() },
    });
    const tagMagic = await testDb.db.tag.create({
      data: { content: '奇幻', updated_at: new Date() },
    });

    const workOld = await testDb.db.work.create({
      data: {
        biz_no: 'w-old',
        title: '旧作但刚更新',
        content_type: ContentType.Manga,
        author: '甲',
        description: '简介',
        length_type: LengthType.Short,
        serial_status: SerialStatus.Serializing,
        status: Status.Enable,
        created_at: new Date('2026-01-01T00:00:00.000Z'),
      },
    });
    const workMid = await testDb.db.work.create({
      data: {
        biz_no: 'w-mid',
        title: '中作较早更新',
        content_type: ContentType.Manga,
        author: '乙',
        description: '简介',
        length_type: LengthType.Short,
        serial_status: SerialStatus.Serializing,
        status: Status.Enable,
        created_at: new Date('2026-06-01T00:00:00.000Z'),
      },
    });
    const workNoChapter = await testDb.db.work.create({
      data: {
        biz_no: 'w-empty',
        title: '无章节新作',
        content_type: ContentType.Manga,
        author: '丙',
        description: '简介',
        length_type: LengthType.Short,
        serial_status: SerialStatus.Serializing,
        status: Status.Enable,
        created_at: new Date('2026-11-01T00:00:00.000Z'),
      },
    });

    await testDb.db.chapter.createMany({
      data: [
        {
          biz_no: 'c-mid-1',
          work_id: workMid.id,
          no: 1,
          priority: 1,
          title: '中作一话',
          content_type: ContentType.Manga,
          status: Status.Enable,
          created_at: new Date('2026-10-01T00:00:00.000Z'),
        },
        {
          biz_no: 'c-old-1',
          work_id: workOld.id,
          no: 1,
          priority: 1,
          title: '旧作最新话',
          content_type: ContentType.Manga,
          status: Status.Enable,
          created_at: new Date('2026-11-20T00:00:00.000Z'),
        },
      ],
    });

    await testDb.db.workTags.createMany({
      data: [
        { work_id: workOld.id, tag_id: tagSchool.id },
        { work_id: workOld.id, tag_id: tagMagic.id },
        { work_id: workMid.id, tag_id: tagSchool.id },
      ],
    });

    // UPDATE 排序：按最新已上架章节时间倒序，无章节作品排末尾
    const byUpdate = await service.listPublic({
      contentType: ContentType.Manga,
      sortType: 'UPDATE',
      page: 1,
      limit: 10,
    });
    expect(byUpdate.total).toBe(3);
    expect(byUpdate.items.map((item) => item.id)).toEqual([
      workOld.id,
      workMid.id,
      workNoChapter.id,
    ]);
    expect(byUpdate.items[0]?.lastChapterNo).toBe(1);
    expect(byUpdate.items[2]?.lastChapterNo).toBeNull();

    // 标签 ALL vs ANY
    const allTags = await service.listPublic({
      contentType: ContentType.Manga,
      sortType: 'UPDATE',
      tags: ['校园', '奇幻'],
      tagMatchMode: 'ALL',
      page: 1,
      limit: 10,
    });
    expect(allTags.items.map((item) => item.id)).toEqual([workOld.id]);

    const anyTags = await service.listPublic({
      contentType: ContentType.Manga,
      sortType: 'PUBLISH',
      tags: ['校园', '奇幻'],
      tagMatchMode: 'ANY',
      page: 1,
      limit: 10,
    });
    expect(anyTags.items.map((item) => item.id)).toEqual([workMid.id, workOld.id]);

    // 推荐按共同标签数排序且排除自身
    const recommended = await service.recommendPublic(workMid.id, 5);
    expect(recommended.items.map((item) => item.id)).toEqual([workOld.id]);

    // 后台 bound 跨段分页：asc 先已绑定再未绑定，desc 先未绑定再已绑定
    const boundAscPage1 = await service.listAdmin({
      page: 1,
      limit: 2,
      boundToTagId: tagMagic.id,
      sortBy: 'bound',
      sortOrder: 'asc',
    });
    expect(boundAscPage1.total).toBe(3);
    expect(boundAscPage1.items.map((item) => item.id)).toEqual([workOld.id, workNoChapter.id]);

    const boundDescPage1 = await service.listAdmin({
      page: 1,
      limit: 2,
      boundToTagId: tagMagic.id,
      sortBy: 'bound',
      sortOrder: 'desc',
    });
    expect(boundDescPage1.items.map((item) => item.id)).toEqual([workNoChapter.id, workMid.id]);
  });
});
