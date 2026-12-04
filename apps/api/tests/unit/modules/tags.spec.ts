import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { ResourceType } from '@moelian/contracts/common';
import { ContentType, LengthType, SerialStatus, Status } from '@moelian/db';

import type { CosService } from '../../../src/infra/cos/cos.service.ts';
import type { AppLoggerService } from '../../../src/infra/observability/logger.service.ts';
import { ResourceUrlService } from '../../../src/modules/resources/resource-url.service.ts';
import { ResourcesService } from '../../../src/modules/resources/resources.service.ts';
import { TagsMapper } from '../../../src/modules/tags/tags.mapper.ts';
import { TagsService } from '../../../src/modules/tags/tags.service.ts';
import { createPgliteTestDb } from '../../helpers/pglite-db.ts';
import type { PgliteTestDb } from '../../helpers/pglite-db.ts';

describe('TagsService', () => {
  let testDb: PgliteTestDb;
  let service: TagsService;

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

    const resourcesService = new ResourcesService(testDb.db, cos, logger);
    const mapper = new TagsMapper(new ResourceUrlService(cos));
    service = new TagsService(testDb.db, mapper, resourcesService);
  }, 30_000);

  beforeEach(async () => {
    await testDb.reset();
  });

  afterAll(async () => {
    await testDb.close();
  });

  it('3 处标签查询均直接通过 include 映射 Cover 并仅统计已上架未删作品数', async () => {
    const cover = await testDb.db.resource.create({
      data: {
        type: ResourceType.Cover,
        key: 'Cover/tag-7.webp',
        name: 'tag-7',
        ext: 'webp',
        size: 1024,
        status: Status.Enable,
        updated_at: new Date(),
      },
    });
    const tagPlain = await testDb.db.tag.create({
      data: { content: '校园', updated_at: new Date() },
    });
    const tagFantasy = await testDb.db.tag.create({
      data: { content: '奇幻', cover_id: cover.id, updated_at: new Date() },
    });

    const enabledWork = await testDb.db.work.create({
      data: {
        biz_no: 'biz-w1',
        title: '上架作品',
        content_type: ContentType.Manga,
        author: '作者',
        description: '简介',
        length_type: LengthType.Short,
        serial_status: SerialStatus.Serializing,
        status: Status.Enable,
      },
    });
    const disabledWork = await testDb.db.work.create({
      data: {
        biz_no: 'biz-w2',
        title: '下架作品',
        content_type: ContentType.Manga,
        author: '作者',
        description: '简介',
        length_type: LengthType.Short,
        serial_status: SerialStatus.Serializing,
        status: Status.Disable,
      },
    });
    await testDb.db.workTags.createMany({
      data: [
        { work_id: enabledWork.id, tag_id: tagFantasy.id },
        { work_id: disabledWork.id, tag_id: tagFantasy.id },
      ],
    });

    const pub = await service.listAllPublic();
    expect(pub).toEqual([
      {
        id: tagFantasy.id,
        content: '奇幻',
        coverUrl: 'https://cdn.example.com/Cover/tag-7.webp',
        workTotal: 1,
      },
      {
        id: tagPlain.id,
        content: '校园',
        coverUrl: 'https://cdn.example.com/Default/Cover',
        workTotal: 0,
      },
    ]);

    const adminAll = await service.listAllAdmin();
    expect(adminAll[0]?.coverUrl).toBe('https://cdn.example.com/Cover/tag-7.webp');
    expect(adminAll[1]?.coverUrl).toBe('https://cdn.example.com/Default/Cover');

    const adminPage = await service.listForAdmin({ page: 1, limit: 20 });
    expect(adminPage.total).toBe(2);
    expect(adminPage.items[0]?.coverUrl).toBe('https://cdn.example.com/Cover/tag-7.webp');
  });

  it('创建与更新校验名称唯一并联动封面状态，删除拦截仍有关联作品的标签（TAG_IN_USE）', async () => {
    const cover = await testDb.db.resource.create({
      data: {
        type: ResourceType.Cover,
        key: 'Cover/new-tag.webp',
        name: 'new-tag',
        ext: 'webp',
        size: 512,
        status: Status.Disable,
        updated_at: new Date(),
      },
    });

    const created = await service.create({ content: '校园', coverId: cover.id });
    const enabledCover = await testDb.db.resource.findUnique({ where: { id: cover.id } });
    expect(enabledCover?.status).toBe(Status.Enable);

    await expect(service.create({ content: '校园' })).rejects.toMatchObject({
      code: 'TAG_CONFLICT',
      status: 409,
    });

    const otherTag = await service.create({ content: '纯爱' });
    await expect(service.update(created.id, { content: '纯爱' })).rejects.toMatchObject({
      code: 'TAG_CONFLICT',
      status: 409,
    });

    const nextCover = await testDb.db.resource.create({
      data: {
        type: ResourceType.Cover,
        key: 'Cover/next-tag.webp',
        name: 'next-tag',
        ext: 'webp',
        size: 512,
        status: Status.Disable,
        updated_at: new Date(),
      },
    });
    await service.update(created.id, { content: '日常校园', coverId: nextCover.id });
    expect((await testDb.db.tag.findUnique({ where: { id: created.id } }))?.content).toBe(
      '日常校园',
    );
    expect((await testDb.db.resource.findUnique({ where: { id: cover.id } }))?.status).toBe(
      Status.Disable,
    );
    expect((await testDb.db.resource.findUnique({ where: { id: nextCover.id } }))?.status).toBe(
      Status.Enable,
    );
    expect(otherTag.id).toBeGreaterThan(0);

    const work = await testDb.db.work.create({
      data: {
        biz_no: 'biz-tag-work',
        title: '关联作品',
        content_type: ContentType.Manga,
        author: '作者',
        description: '简介',
        length_type: LengthType.Short,
        serial_status: SerialStatus.Serializing,
        status: Status.Enable,
      },
    });
    await testDb.db.workTags.create({ data: { work_id: work.id, tag_id: created.id } });

    await expect(service.delete(created.id)).rejects.toMatchObject({
      code: 'TAG_IN_USE',
      status: 409,
    });

    await testDb.db.workTags.deleteMany({ where: { tag_id: created.id } });
    await service.delete(created.id);

    const deletedTag = await testDb.db.tag.findUnique({ where: { id: created.id } });
    const disabledCover = await testDb.db.resource.findUnique({ where: { id: nextCover.id } });
    expect(deletedTag?.deleted_at).not.toBeNull();
    expect(disabledCover?.status).toBe(Status.Disable);
  });

  it('批量同步作品绑定按最后一次提交去重，并校验目标作品均有效', async () => {
    const tag = await testDb.db.tag.create({
      data: { content: '日常', updated_at: new Date() },
    });
    const workA = await testDb.db.work.create({
      data: {
        biz_no: 'biz-sync-a',
        title: '作品 A',
        content_type: ContentType.Manga,
        author: '作者',
        description: '简介',
        length_type: LengthType.Short,
        serial_status: SerialStatus.Serializing,
        status: Status.Enable,
      },
    });
    const workB = await testDb.db.work.create({
      data: {
        biz_no: 'biz-sync-b',
        title: '作品 B',
        content_type: ContentType.Manga,
        author: '作者',
        description: '简介',
        length_type: LengthType.Short,
        serial_status: SerialStatus.Serializing,
        status: Status.Enable,
      },
    });
    await testDb.db.workTags.create({ data: { work_id: workA.id, tag_id: tag.id } });

    const result = await service.syncWorks(tag.id, [
      { workId: workA.id, bound: true },
      { workId: workA.id, bound: false },
      { workId: workB.id, bound: true },
    ]);
    expect(result).toEqual({ added: 1, removed: 1 });

    const remaining = await testDb.db.workTags.findMany({ where: { tag_id: tag.id } });
    expect(remaining.map((row) => row.work_id)).toEqual([workB.id]);

    await expect(
      service.syncWorks(tag.id, [
        { workId: workA.id, bound: true },
        { workId: 999_999, bound: true },
      ]),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST', status: 400 });
  });
});
