import sharp from 'sharp';
import { expect, it, vi } from 'vitest';

import { ChapterUploadService } from '#modules/chapters/chapter-upload.service.ts';
import { ChaptersMapper } from '#modules/chapters/chapters.mapper.ts';
import { ChaptersService } from '#modules/chapters/chapters.service.ts';
import { ResourceUrlService } from '#modules/resources/resource-url.service.ts';
import { ResourcesService } from '#modules/resources/resources.service.ts';
import { SubmissionMediaService } from '#modules/submissions/submission-media.service.ts';
import { SubmissionQueryService } from '#modules/submissions/submission-query.service.ts';
import { SubmissionReviewService } from '#modules/submissions/submission-review.service.ts';
import { SubmissionUploadService } from '#modules/submissions/submission-upload.service.ts';
import { SubmissionsService } from '#modules/submissions/submissions.service.ts';
import { UsersService } from '#modules/users/users.service.ts';
import { WorkSubmissionService } from '#modules/works/work-submission.service.ts';
import { WorksMapper } from '#modules/works/works.mapper.ts';
import { WorksRepository } from '#modules/works/works.repository.ts';
import { WorksService } from '#modules/works/works.service.ts';
import type { SubmissionCreateBody } from '@moelian/contracts/user';
import { createUploadStorageOrchestrator } from '@moelian/upload-engine/server';

import { createInMemoryFakeStorage } from '../../helpers/fake-storage.ts';
import { createPgliteTestDb } from '../../helpers/pglite-db.ts';

const setup = async () => {
  const test = await createPgliteTestDb();
  const { db } = test;
  try {
    const { storage, objects } = createInMemoryFakeStorage();
    const orchestrator = createUploadStorageOrchestrator(storage, {
      copyRetryMinTimeoutMs: 0,
      copyRetryMaxTimeoutMs: 0,
    });
    const urls = new ResourceUrlService(storage);
    const resources = new ResourcesService(
      db,
      storage,
      orchestrator,
      { info: vi.fn<() => void>(), warn: vi.fn<() => void>() } as never,
      urls,
    );
    const works = new WorksService(db, new WorksRepository(db), new WorksMapper(urls), resources, {
      workVisitCounts: async () => new Map(),
    } as never);
    const chapters = new ChaptersService(
      db,
      new ChaptersMapper(),
      storage,
      orchestrator,
      works,
      resources,
      urls,
      {} as never,
    );
    const chapterUploads = new ChapterUploadService(
      db,
      works,
      chapters,
      resources,
      storage,
      orchestrator,
    );
    const config = {
      redis: { keyPrefix: 'test' },
      cors: { mainAllowedOrigins: ['https://example.org'] },
    } as never;
    const users = new UsersService(db, {} as never, {} as never, urls, resources, config);

    const entries = new WorkSubmissionService(works);
    const service = new SubmissionsService(db, works, chapters, entries);
    const query = new SubmissionQueryService(db, chapters, urls);
    const review = new SubmissionReviewService(db, works, chapters, entries, users);
    const media = new SubmissionMediaService(db, storage, orchestrator, resources);
    const uploads = new SubmissionUploadService(
      db,
      media,
      entries,
      resources,
      chapters,
      chapterUploads,
    );
    const { id: admin } = await db.admin.create({
      data: { username: 'reviewer', nickname: '审核', password: 'test' },
    });
    const { id: user } = await db.user.create({
      data: {
        nickname: '小夏',
        email: 'reader@example.org',
        password_hash: 'test',
        can_submit: true,
      },
    });

    const entry: SubmissionCreateBody = {
      title: '投稿作品',
      author: '作者',
      description: '简介',
      lengthType: 'Short',
      contentType: 'Novel',
      group: null,
      serialStatus: 'Serializing',
      tagIds: [],
    };
    const created = await service.createWork(user, entry);
    await expect(service.submitWork(user, created.id)).rejects.toThrow('请先上传章节');

    const product = await db.resource.create({
      data: {
        type: 'ExtractNovel',
        key: 'ExtractNovel/work-' + created.id + '/chapter/',
        size: 12,
        status: 'Active',
      },
    });
    await db.chapter.create({
      data: {
        work_id: created.id,
        title: '第一章',
        sort_order: 1,
        product_id: product.id,
        word_count: 12,
        status: 'Draft',
      },
    });

    await service.submitWork(user, created.id);
    expect((await db.work.findUniqueOrThrow({ where: { id: created.id } })).review_state).toBe(
      'Pending',
    );
    await expect(service.editWork(user, created.id, entry)).rejects.toThrow('作品已送审');

    const pending = async () => {
      const row = (await query.listForAdmin({ tab: 'pending', page: 1 })).works[0];
      if (!row?.submittedAt) throw Error('缺少送审时间');
      return row.submittedAt;
    };
    const approve = async () =>
      review.reviewWork(admin, created.id, { approve: true, submittedAt: await pending() });
    return {
      db,
      user,
      admin,
      service,
      query,
      review,
      uploads,
      objects,
      resources,
      created,
      pending,
      approve,
      edit: (title: string, tagIds: Array<number> = [], group: string | null = null) =>
        service.editWork(user, created.id, { ...entry, title, tagIds, group }),
      close: () => test.close(),
    };
  } catch (error) {
    await test.close();
    throw error;
  }
};

it('撤回后重新送审，旧版本不能通过或退回', async () => {
  const test = await setup();
  const { admin, service, user, created, pending, edit } = test;
  try {
    const submittedAt = await pending();
    await service.withdrawWork(user, created.id);
    await edit('第二版');
    await service.submitWork(user, created.id);
    expect(await pending()).not.toBe(submittedAt);
    const stale = { submittedAt, reason: '退回' };
    await expect(
      test.review.reviewWork(admin, created.id, { ...stale, approve: true }),
    ).rejects.toThrow('稿件已变更');
    await expect(
      test.review.reviewWork(admin, created.id, { ...stale, approve: false }),
    ).rejects.toThrow('稿件已变更');
    expect(await pending()).not.toBe(submittedAt);
  } finally {
    await test.close();
  }
}, 30000);

it('作者下架后更新待审封面和章节，重新上架只发布最新内容', async () => {
  const test = await setup();
  const { service, db, user, created, objects, uploads, approve } = test;
  try {
    await approve();
    const where = { id: created.id };
    const chapter = await db.chapter.findFirstOrThrow({ where: { work_id: created.id } });
    const replace = async (content: string) => {
      const bytes = Buffer.from(JSON.stringify([{ type: 'text', content }]));
      const body = {
        targetChapterId: chapter.id,
        files: [{ storageName: 'index.json', size: bytes.length }],
      };
      const session = await uploads.initUpload(user, created.id, body);
      const resource = await db.resource.findUniqueOrThrow({ where: { id: session.resourceId } });
      objects.set(resource.key + 'index.json', bytes);
      await uploads.commitUpload(user, created.id, session.resourceId, {
        ...body,
        originalProductId: session.originalProductId,
      });
      const image = await sharp({
        create: { width: 4, height: 4, channels: 3, background: 'white' },
      })
        .webp()
        .toBuffer();
      const cover = await uploads.createCoverUpload(user, created.id, {
        ext: 'webp',
        size: image.length,
      });
      const raw = await db.resource.findUniqueOrThrow({ where: { id: cover.id } });
      objects.set(raw.key, image);
      await uploads.bindCover(user, created.id, cover.id);
      const draft = await db.work.findUniqueOrThrow({ where });
      expect(draft.pending_cover_id).toBeTypeOf('number');
      return { cover: draft.pending_cover_id, product: session.resourceId };
    };
    const old = await replace('下架前正文');
    await test.review.takeDownOwnWork(user, created.id);
    const latest = await replace('下架后正文');
    expect(latest.cover).not.toBe(old.cover);

    if (!old.cover || !latest.cover || !chapter.product_id) throw Error('缺少测试资源');
    const pendingIds = [old.cover, old.product];
    const liveIds = [latest.cover, latest.product, chapter.product_id];
    const count = (ids: Array<number>) => db.resource.count({ where: { id: { in: ids } } });
    const run = Date.now();
    const sweep = (hours: number) =>
      test.resources.cleanExpiredResources(new Date(run + hours * 3600000));
    await sweep(1);
    expect(await count(pendingIds)).toBe(2);
    await sweep(2);
    expect(await count(pendingIds)).toBe(0);
    expect(await count(liveIds)).toBe(3);
    await service.submitWork(user, created.id);
    await approve();
    expect(await db.work.findUniqueOrThrow({ where, include: { chapters: true } })).toMatchObject({
      status: 'Published',
      cover_id: latest.cover,
      pending_cover_id: null,
      chapters: [{ product_id: latest.product, pending_product_id: null }],
    });
    await sweep(3);
    await sweep(4);
    expect(await count([latest.cover, latest.product])).toBe(2);
    expect(await count([chapter.product_id])).toBe(0);
    const cancelled = await replace('撤销替换');
    await service.removeChapter(user, chapter.id);
    await sweep(5);
    await sweep(6);
    expect(await count([cancelled.product])).toBe(0);
    expect(await count([latest.product])).toBe(1);
  } finally {
    await test.close();
  }
}, 30000);

it('移除未发布的草稿章节后，由定时任务延迟回收正文', async () => {
  const test = await setup();
  try {
    const { service, db, user, created, resources } = test;
    await service.withdrawWork(user, created.id);
    const chapter = await db.chapter.findFirstOrThrow({ where: { work_id: created.id } });
    if (!chapter.product_id) throw Error('缺少草稿正文');
    const where = { id: chapter.product_id };
    await service.removeChapter(user, chapter.id);
    expect((await test.query.listForReader(user)).works[0]?.chapters).toHaveLength(0);
    expect(await db.resource.findUniqueOrThrow({ where })).toMatchObject({ status: 'Active' });
    const now = Date.now();
    await resources.cleanExpiredResources(new Date(now + 3600000));
    expect(await db.resource.findUniqueOrThrow({ where })).toMatchObject({ status: 'Deprecated' });
    await resources.cleanExpiredResources(new Date(now + 7200000));
    expect(await db.resource.findUnique({ where })).toBeNull();
  } finally {
    await test.close();
  }
}, 30000);

it('强制下架后可解除限制，重新上架保留最后一次编辑', async () => {
  const test = await setup();
  const { service, created, user, approve, edit } = test;
  try {
    await approve();
    await edit('下架前');
    await service.submitWork(user, created.id);
    await test.review.takeDownWork(created.id, '调整');
    const list = await test.query.listForAdmin({ tab: 'works', page: 1 });
    expect(list.works[0]).toMatchObject({ blocked: true, status: 'Draft', reviewState: 'Editing' });
    await test.review.unlockWork(created.id);
    await edit('下架后');
    await service.submitWork(user, created.id);
    await approve();
    expect(await test.db.work.findUniqueOrThrow({ where: { id: created.id } })).toMatchObject({
      title: '下架后',
      pending_entry: null,
      status: 'Published',
    });
  } finally {
    await test.close();
  }
}, 30000);

it('待审标签和清空的汉化组与发布结果一致，资料更新不改变章节时间', async () => {
  const test = await setup();
  const { db, service, created, user, approve, edit } = test;
  try {
    await service.withdrawWork(user, created.id);
    await edit('投稿作品', [], '原组');
    await service.submitWork(user, created.id);
    await approve();
    const where = { id: created.id };
    const before = (await db.work.findUniqueOrThrow({ where })).last_chapter_published_at;
    expect(before).toBeInstanceOf(Date);
    const tag = await db.tag.create({ data: { name: '校园' } });
    await edit('投稿作品', [tag.id]);
    await service.submitWork(user, created.id);
    const expected = { tags: [{ id: tag.id, name: tag.name, kind: tag.kind }], group: null };
    expect((await test.query.listForReader(user)).works[0]).toMatchObject(expected);
    expect((await test.query.listForAdmin({ tab: 'pending', page: 1 })).works[0]).toMatchObject(
      expected,
    );
    await approve();
    expect((await test.query.listForReader(user)).works[0]).toMatchObject(expected);
    expect((await db.work.findUniqueOrThrow({ where })).last_chapter_published_at).toEqual(before);
  } finally {
    await test.close();
  }
}, 30000);

it('发布后未修改或改回原资料不能重复送审', async () => {
  const test = await setup();
  const { db, service, created, user, approve, edit } = test;
  try {
    await approve();
    const published = await db.work.findUniqueOrThrow({
      where: { id: created.id },
      include: { chapters: true },
    });
    expect(published.status).toBe('Published');
    expect(published.review_state).toBe('Editing');
    expect(published.chapters[0]?.status).toBe('Published');

    const dashboard = await test.query.listForReader(user);
    expect(dashboard.works[0]?.title).toBe('投稿作品');
    expect(dashboard.works[0]?.hasChanges).toBe(false);
    await expect(service.submitWork(user, created.id)).rejects.toThrow('没有待审核的变更');
    await edit('新标题');
    await edit('投稿作品');
    await expect(service.submitWork(user, created.id)).rejects.toThrow('没有待审核的变更');
    const second = await db.resource.create({
      data: {
        type: 'ExtractNovel',
        key: 'ExtractNovel/work-' + created.id + '/second/',
        size: 12,
        status: 'Active',
      },
    });
    await db.chapter.create({
      data: {
        work_id: created.id,
        title: '续章',
        sort_order: 2,
        status: 'Draft',
        product_id: second.id,
      },
    });
    expect((await test.query.listForReader(user)).works[0]?.hasChanges).toBe(true);
    await service.submitWork(user, created.id);
    await approve();
    const updated = await db.work.findUniqueOrThrow({ where: { id: created.id } });
    expect(updated.last_chapter_published_at?.getTime()).toBeGreaterThan(
      published.last_chapter_published_at?.getTime() ?? 0,
    );
  } finally {
    await test.close();
  }
}, 30000);
