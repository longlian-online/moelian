import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppLoggerService } from '#infra/observability/logger.service.ts';
import { CdnUrlSigner } from '#infra/storage/cdn-url-signer.ts';
import type { AnalyticsQueryService } from '#modules/analytics/analytics-query.service.ts';
import { ResourceUrlService } from '#modules/resources/resource-url.service.ts';
import { ResourcesService } from '#modules/resources/resources.service.ts';
import { TagsMapper } from '#modules/tags/tags.mapper.ts';
import { TagsService } from '#modules/tags/tags.service.ts';
import { WorksMapper } from '#modules/works/works.mapper.ts';
import { WorksRepository } from '#modules/works/works.repository.ts';
import { WorksService } from '#modules/works/works.service.ts';
import {
  ContentType,
  LengthType,
  PublishStatus,
  ReaderClassificationScene,
  ResourceStatus,
  ResourceType,
  SerialStatus,
  TagKind,
} from '@moelian/contracts/common';
import { pgDateParam } from '@moelian/db';

import { createFakeOrchestrator, createFakeStorage } from '../../helpers/fake-storage.ts';
import type { PgliteTestDb } from '../../helpers/pglite-db.ts';
import { createPgliteTestDb } from '../../helpers/pglite-db.ts';

describe('TagsService', () => {
  let testDb: PgliteTestDb;
  let service: TagsService;

  beforeAll(async () => {
    testDb = await createPgliteTestDb();
    const storage = createFakeStorage();
    const orchestrator = createFakeOrchestrator();
    const logger = {
      info: vi.fn<() => void>(),
      warn: vi.fn<() => void>(),
    } as unknown as AppLoggerService;

    const resourceUrlService = new ResourceUrlService(storage);
    const resourcesService = new ResourcesService(
      testDb.db,
      storage,
      orchestrator,
      logger,
      resourceUrlService,
    );
    const worksService = new WorksService(
      testDb.db,
      new WorksRepository(testDb.db),
      new WorksMapper(resourceUrlService),
      resourcesService,
      {} as unknown as AnalyticsQueryService,
    );
    const mapper = new TagsMapper(resourceUrlService);
    service = new TagsService(testDb.db, mapper, resourcesService, worksService);
  }, 30_000);

  beforeEach(async () => {
    await testDb.reset();
  });

  afterAll(async () => {
    await testDb.close();
  });

  it('3 处标签查询通过 _count 聚合（公开仅计 Published，后台计全量未删）且返回可空 coverUrl', async () => {
    const cover = await testDb.db.orm.public.Resource.create({
      type: ResourceType.Cover,
      key: 'Cover/tag-7.webp',
      size: 1024n,
      status: ResourceStatus.Active,
    });
    const tagPlain = await testDb.db.orm.public.Tag.create({
      name: '校园',
      kind: TagKind.Genre,
    });
    const tagFantasy = await testDb.db.orm.public.Tag.create({
      name: 'HE',
      kind: TagKind.Ending,
      cover_id: cover.id,
    });

    const publishedWork = await testDb.db.orm.public.Work.create({
      title: '上架作品',
      content_type: ContentType.Manga,
      author: '作者',
      description: '简介',
      length_type: LengthType.Short,
      serial_status: SerialStatus.Serializing,
      status: PublishStatus.Published,
    });
    const draftWork = await testDb.db.orm.public.Work.create({
      title: '草稿作品',
      content_type: ContentType.Manga,
      author: '作者',
      description: '简介',
      length_type: LengthType.Short,
      serial_status: SerialStatus.Serializing,
      status: PublishStatus.Draft,
    });
    await testDb.db.orm.public.WorkTag.createAndCount([
      { work_id: publishedWork.id, tag_id: tagFantasy.id },
      { work_id: draftWork.id, tag_id: tagFantasy.id },
    ]);

    const pub = await service.listAllPublic();
    expect(pub).toEqual([
      {
        id: tagFantasy.id,
        kind: TagKind.Ending,
        name: 'HE',
        coverUrl: 'https://cdn.example.com/Cover/tag-7.webp',
        thumbnailUrl: 'https://cdn.example.com/Cover/tag-7.webp',
        workTotal: 1,
      },
      {
        id: tagPlain.id,
        kind: TagKind.Genre,
        name: '校园',
        coverUrl: null,
        thumbnailUrl: null,
        workTotal: 0,
      },
    ]);

    const adminAll = await service.listAllAdmin();
    expect(adminAll[0]).toMatchObject({
      id: tagFantasy.id,
      kind: TagKind.Ending,
      workTotal: 2,
      coverUrl: 'https://cdn.example.com/Cover/tag-7.webp',
    });
    expect(adminAll[1]?.coverUrl).toBeNull();

    const adminPage = await service.listForAdmin({ page: 1, limit: 20, kind: TagKind.Ending });
    expect(adminPage.total).toBe(1);
    expect(adminPage.items[0]).toMatchObject({
      id: tagFantasy.id,
      coverId: cover.id,
      workTotal: 2,
    });
  });

  it('创建/更新大小写不敏感查重、有引用时锁定 kind（TAG_KIND_LOCKED）、删除释放封面', async () => {
    const cover = await testDb.db.orm.public.Resource.create({
      type: ResourceType.Cover,
      key: 'Cover/new-tag.webp',
      size: 512n,
      status: ResourceStatus.Pending,
    });

    const created = await service.create({
      name: 'School',
      kind: TagKind.Genre,
      coverId: cover.id,
    });
    expect((await testDb.db.orm.public.Resource.where({ id: cover.id }).first())?.status).toBe(
      ResourceStatus.Active,
    );

    await expect(service.create({ name: 'school', kind: TagKind.Genre })).rejects.toMatchObject({
      code: 'TAG_CONFLICT',
      status: 409,
    });

    // 无引用时允许切换 kind
    await service.update(created.id, { name: 'School', kind: TagKind.Ending });
    expect((await testDb.db.orm.public.Tag.where({ id: created.id }).first())?.kind).toBe(
      TagKind.Ending,
    );

    const work = await testDb.db.orm.public.Work.create({
      title: '关联作品',
      content_type: ContentType.Manga,
      author: '作者',
      description: '简介',
      length_type: LengthType.Short,
      serial_status: SerialStatus.Completed,
      status: PublishStatus.Published,
    });
    const chapter = await testDb.db.orm.public.Chapter.create({
      work_id: work.id,
      title: '第一话',
      sort_order: 1,
      status: PublishStatus.Draft,
    });
    await testDb.db.orm.public.WorkTag.create({ work_id: work.id, tag_id: created.id });

    await expect(
      service.update(created.id, { name: 'School', kind: TagKind.Genre }),
    ).rejects.toMatchObject({ code: 'TAG_KIND_LOCKED', status: 409 });

    await expect(service.delete(created.id)).rejects.toMatchObject({
      code: 'TAG_IN_USE',
      status: 409,
    });

    await testDb.db.orm.public.WorkTag.where({ tag_id: created.id }).deleteAndCount();
    // 存在读者分类投票引用时同样锁定 kind
    await testDb.db.orm.public.ReaderClassificationSubmission.create({
      work_id: work.id,
      chapter_id: chapter.id,
      scene: ReaderClassificationScene.CompletedLastChapter,
      ending_tag_id: created.id,
      request_id: randomUUID(),
    });
    await expect(
      service.update(created.id, { name: 'School', kind: TagKind.Genre }),
    ).rejects.toMatchObject({ code: 'TAG_KIND_LOCKED', status: 409 });

    await service.delete(created.id);
    const deletedTag = await testDb.db.orm.public.Tag.where({ id: created.id }).first();
    expect(deletedTag?.deleted_at).not.toBeNull();
    expect(deletedTag?.cover_id).toBeNull();
    expect((await testDb.db.orm.public.Resource.where({ id: cover.id }).first())?.status).toBe(
      ResourceStatus.Pending,
    );
  });

  it('syncWorks 对 Ending 标签绑定时自动替换目标作品原有其他 Ending 标签，且校验完备结局数', async () => {
    const he = await service.create({ name: 'HE', kind: TagKind.Ending });
    expect(await service.hasCompleteActiveEndingTags()).toBe(false);

    const be = await service.create({ name: 'BE', kind: TagKind.Ending });
    expect(await service.hasCompleteActiveEndingTags()).toBe(true);

    const genre = await service.create({ name: '日常', kind: TagKind.Genre });
    const workA = await testDb.db.orm.public.Work.create({
      title: '作品 A',
      content_type: ContentType.Manga,
      author: '作者',
      description: '简介',
      length_type: LengthType.Short,
      serial_status: SerialStatus.Serializing,
      status: PublishStatus.Published,
    });
    await testDb.db.orm.public.WorkTag.createAndCount([
      { work_id: workA.id, tag_id: he.id },
      { work_id: workA.id, tag_id: genre.id },
    ]);

    const result = await service.syncWorks(be.id, [{ workId: workA.id, bound: true }]);
    expect(result).toEqual({ added: 1, removed: 0 });

    const remaining = await testDb.db.orm.public.WorkTag.where({ work_id: workA.id }).all();
    expect(remaining.map((row) => row.tag_id).toSorted((a, b) => a - b)).toEqual(
      [be.id, genre.id].toSorted((a, b) => a - b),
    );

    const summaryEndings = await service.listEndingTagsForSummary();
    expect(summaryEndings.map((item) => item.name)).toEqual(['HE', 'BE']);

    await expect(
      service.syncWorks(be.id, [{ workId: 999_999, bound: true }]),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST', status: 400 });
  });

  it('syncWorks 仅对绑定关系实际变化的已发布作品刷新 updated_at，不误触草稿或幂等空操作', async () => {
    const past = new Date('2025-01-01T00:00:00.000Z');
    const tag = await service.create({ name: '职场', kind: TagKind.Genre });
    const publishedWork = await testDb.db.orm.public.Work.create({
      title: '上架职场作品',
      content_type: ContentType.Manga,
      author: '作者',
      description: '简介',
      length_type: LengthType.Short,
      serial_status: SerialStatus.Serializing,
      status: PublishStatus.Published,
    });
    const draftWork = await testDb.db.orm.public.Work.create({
      title: '草稿职场作品',
      content_type: ContentType.Manga,
      author: '作者',
      description: '简介',
      length_type: LengthType.Short,
      serial_status: SerialStatus.Serializing,
      status: PublishStatus.Draft,
    });
    await testDb.db.execute(
      testDb.db.raw.sql`
        UPDATE "Work" SET "updated_at" = ${pgDateParam(past)} WHERE "id" IN (${publishedWork.id}, ${draftWork.id})
      `
        .affectedCount()
        .build(),
    );

    // 幂等解绑未绑定作品 + 绑定草稿作品均不刷新 updated_at
    await service.syncWorks(tag.id, [
      { workId: publishedWork.id, bound: false },
      { workId: draftWork.id, bound: true },
    ]);
    expect(
      (
        await testDb.db.orm.public.Work.where({ id: publishedWork.id }).first()
      )?.updated_at.toISOString(),
    ).toBe(past.toISOString());
    expect(
      (
        await testDb.db.orm.public.Work.where({ id: draftWork.id }).first()
      )?.updated_at.toISOString(),
    ).toBe(past.toISOString());

    // 实际绑定已发布作品刷新 updated_at
    await service.syncWorks(tag.id, [{ workId: publishedWork.id, bound: true }]);
    expect(
      (
        await testDb.db.orm.public.Work.where({ id: publishedWork.id }).first()
      )?.updated_at.getTime(),
    ).toBeGreaterThan(past.getTime());

    // 重复绑定同一标签为幂等空操作，不刷新 updated_at
    await testDb.db.execute(
      testDb.db.raw
        .sql`UPDATE "Work" SET "updated_at" = ${pgDateParam(past)} WHERE "id" = ${publishedWork.id}`
        .affectedCount()
        .build(),
    );
    await service.syncWorks(tag.id, [{ workId: publishedWork.id, bound: true }]);
    expect(
      (
        await testDb.db.orm.public.Work.where({ id: publishedWork.id }).first()
      )?.updated_at.toISOString(),
    ).toBe(past.toISOString());
  });

  it('TagsMapper 在 CDN 开启时为公开标签输出 tag_md（coverUrl）与 tag_sm（thumbnailUrl）', () => {
    const cdnSigner = new CdnUrlSigner({
      enabled: true,
      urlPrefix: 'https://storage.moelian.longlian.online',
      authKey: 'secret-auth-key',
      authTtlSeconds: 14_400,
      urlReusePercent: 50,
    });
    const mapper = new TagsMapper(new ResourceUrlService(createFakeStorage(), cdnSigner));
    const now = new Date('2026-12-28T00:00:00.000Z');
    const item = mapper.toPublicItem({
      id: 7,
      kind: TagKind.Genre,
      name: '校园',
      cover_id: 101,
      created_at: now,
      updated_at: now,
      deleted_at: null,
      cover: {
        id: 101,
        type: ResourceType.Cover,
        key: 'Cover/01a2.webp',
        size: 1024n,
        status: ResourceStatus.Active,
        creator_id: null,
        cleanup_claimed_at: null,
        created_at: now,
        updated_at: now,
      },
      workTags: 12,
    });

    expect(item).toEqual({
      id: 7,
      kind: TagKind.Genre,
      name: '校园',
      coverUrl: 'https://storage.moelian.longlian.online/Cover/01a2.webp!tag_md',
      thumbnailUrl: 'https://storage.moelian.longlian.online/Cover/01a2.webp!tag_sm',
      workTotal: 12,
    });
  });
});
