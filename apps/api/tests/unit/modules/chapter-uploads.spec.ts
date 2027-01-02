import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppLoggerService } from '#infra/observability/logger.service.ts';
import { AnalyticsQueryService } from '#modules/analytics/analytics-query.service.ts';
import { AnalyticsMapper } from '#modules/analytics/analytics.mapper.ts';
import { AnalyticsRepository } from '#modules/analytics/analytics.repository.ts';
import { ChapterUploadService } from '#modules/chapters/chapter-upload.service.ts';
import { ChaptersMapper } from '#modules/chapters/chapters.mapper.ts';
import { ChaptersService } from '#modules/chapters/chapters.service.ts';
import { ResourceUrlService } from '#modules/resources/resource-url.service.ts';
import { ResourcesService } from '#modules/resources/resources.service.ts';
import { WorksMapper } from '#modules/works/works.mapper.ts';
import { WorksRepository } from '#modules/works/works.repository.ts';
import { WorksService } from '#modules/works/works.service.ts';
import {
  AccountStatus,
  ContentType,
  LengthType,
  PublishStatus,
  ResourceStatus,
  ResourceType,
  SerialStatus,
} from '@moelian/contracts/common';
import { createUploadStorageOrchestrator } from '@moelian/upload-engine/server';

import type { FakeStorage } from '../../helpers/fake-storage.ts';
import { createInMemoryFakeStorage } from '../../helpers/fake-storage.ts';
import type { PgliteTestDb } from '../../helpers/pglite-db.ts';
import { createPgliteTestDb } from '../../helpers/pglite-db.ts';

const encoder = new TextEncoder();

describe('ChapterUploadService（Resource 单作直传：初始化、续签、核验落库、替换与安全护栏）', () => {
  let testDb: PgliteTestDb;
  let service: ChapterUploadService;
  let chaptersService: ChaptersService;
  let resourcesService: ResourcesService;
  let storage: FakeStorage;
  let objects: Map<string, Uint8Array>;
  let uploaderId: number;

  beforeAll(async () => {
    testDb = await createPgliteTestDb();
    const fake = createInMemoryFakeStorage();
    storage = fake.storage;
    objects = fake.objects;

    const orchestrator = createUploadStorageOrchestrator(storage, {
      copyRetryMinTimeoutMs: 0,
      copyRetryMaxTimeoutMs: 0,
    });
    const logger = {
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
    const analyticsQueryService = new AnalyticsQueryService(
      testDb.db,
      new AnalyticsRepository(testDb.db),
      new AnalyticsMapper(resourceUrlService),
    );
    const worksService = new WorksService(
      testDb.db,
      new WorksRepository(testDb.db),
      new WorksMapper(resourceUrlService),
      resourcesService,
      analyticsQueryService,
    );
    chaptersService = new ChaptersService(
      testDb.db,
      new ChaptersMapper(),
      storage,
      orchestrator,
      worksService,
      resourcesService,
      resourceUrlService,
      analyticsQueryService,
    );
    service = new ChapterUploadService(
      testDb.db,
      worksService,
      chaptersService,
      resourcesService,
      storage,
      orchestrator,
    );
  }, 30_000);

  beforeEach(async () => {
    vi.clearAllMocks();
    objects.clear();
    await testDb.reset();
    const admin = await testDb.db.orm.public.Admin.create({
      username: 'uploader_admin',
      nickname: '站务甲',
      password: 'hash',
      status: AccountStatus.Active,
    });
    uploaderId = admin.id;
  });

  afterAll(async () => {
    await testDb.close();
  });

  const seedWork = (
    contentType: ContentType,
    title = '直传测试作品',
    status: PublishStatus = PublishStatus.Draft,
  ) =>
    testDb.db.orm.public.Work.create({
      title,
      content_type: contentType,
      author: '作者',
      description: '简介',
      length_type: LengthType.Short,
      serial_status: SerialStatus.Serializing,
      status,
    });

  it('漫画单作直传新建与同时发布上架：写入 ExtractManga/work-{id}/ 并原子激活 Resource', async () => {
    const work = await seedWork(ContentType.Manga, '百合漫画');
    const manifestFiles = [
      { storageName: '000001.webp', size: 120 },
      { storageName: '000002.webp', size: 180 },
    ];

    const init = await service.initUpload(work.id, {
      title: '第一话',
      files: manifestFiles,
    });
    expect(init.originalProductId).toBeNull();
    expect(init.files).toHaveLength(2);

    const pendingResource = await testDb.db.orm.public.Resource.where({
      id: init.resourceId,
    }).first();
    expect(pendingResource).not.toBeNull();
    expect(pendingResource?.type).toBe(ResourceType.ExtractManga);
    expect(pendingResource?.status).toBe(ResourceStatus.Pending);
    expect(pendingResource?.size).toBe(300n);
    expect(pendingResource?.key.startsWith(`ExtractManga/work-${work.id}/`)).toBe(true);
    expect(pendingResource?.key.endsWith('/')).toBe(true);

    const prefix = pendingResource?.key ?? '';
    objects.set(`${prefix}000001.webp`, new Uint8Array(120));
    objects.set(`${prefix}000002.webp`, new Uint8Array(180));

    const committed = await service.commitUpload(
      work.id,
      init.resourceId,
      {
        title: '第一话',
        files: manifestFiles,
        autoPublish: true,
        publishWork: true,
      },
      uploaderId,
    );
    expect(committed).toMatchObject({
      workId: work.id,
      title: '第一话',
      pageCount: 2,
      wordCount: null,
      chapterStatus: PublishStatus.Published,
      workStatus: PublishStatus.Published,
      workAutoUnpublished: false,
    });
    expect(committed.lastChapterPublishedAt).not.toBeNull();

    const activeResource = await testDb.db.orm.public.Resource.where({
      id: init.resourceId,
    }).first();
    expect(activeResource?.status).toBe(ResourceStatus.Active);

    const preview = await chaptersService.preview(committed.chapterId);
    expect(preview).toMatchObject({
      contentType: ContentType.Manga,
      pageCount: 2,
      urls: [
        `https://cdn.example.com/${prefix}000001.webp`,
        `https://cdn.example.com/${prefix}000002.webp`,
      ],
    });

    // 重复提交同一已激活 resourceId 触发 409 UPLOAD_STATE_CONFLICT
    await expect(
      service.commitUpload(
        work.id,
        init.resourceId,
        {
          title: '第二话',
          files: manifestFiles,
          autoPublish: false,
          publishWork: false,
        },
        uploaderId,
      ),
    ).rejects.toMatchObject({ code: 'UPLOAD_STATE_CONFLICT' });
  });

  it('小说单作直传新建与替换：解析字数、保留原章节标题并释放旧产物回 Pending', async () => {
    const work = await seedWork(ContentType.Novel, '百合小说', PublishStatus.Published);
    const v1Index = encoder.encode(
      JSON.stringify([
        { type: 'text', content: '第一章 序幕🌸' },
        { type: 'img', url: 'placeholder_1' },
      ]),
    );
    const v1Files = [
      { storageName: 'index.json', size: v1Index.byteLength },
      { storageName: 'placeholder_1.webp', size: 200 },
    ];

    const init1 = await service.initUpload(work.id, { title: '序章', files: v1Files });
    const res1 = await testDb.db.orm.public.Resource.where({ id: init1.resourceId }).first();
    const prefix1 = res1?.key ?? '';
    expect(prefix1.startsWith(`ExtractNovel/work-${work.id}/`)).toBe(true);
    objects.set(`${prefix1}index.json`, v1Index);
    objects.set(`${prefix1}placeholder_1.webp`, new Uint8Array(200));

    const created = await service.commitUpload(
      work.id,
      init1.resourceId,
      {
        title: '序章',
        files: v1Files,
        autoPublish: true,
        publishWork: false,
      },
      uploaderId,
    );
    expect(created).toMatchObject({
      title: '序章',
      pageCount: null,
      wordCount: 6,
      chapterStatus: PublishStatus.Published,
    });

    // 单章替换：省略 title 时保留目标章节原标题，并维持已发布章节在线状态
    const v2Index = encoder.encode(
      JSON.stringify([{ type: 'text', content: '修订后的全新正文内容' }]),
    );
    const v2Files = [{ storageName: 'index.json', size: v2Index.byteLength }];
    const init2 = await service.initUpload(work.id, {
      targetChapterId: created.chapterId,
      files: v2Files,
    });
    expect(init2.originalProductId).toBe(init1.resourceId);

    const res2 = await testDb.db.orm.public.Resource.where({ id: init2.resourceId }).first();
    objects.set(`${res2?.key ?? ''}index.json`, v2Index);

    const replaced = await service.commitUpload(
      work.id,
      init2.resourceId,
      {
        targetChapterId: created.chapterId,
        originalProductId: init2.originalProductId,
        files: v2Files,
        autoPublish: false,
        publishWork: false,
      },
      uploaderId,
    );
    expect(replaced).toMatchObject({
      chapterId: created.chapterId,
      title: '序章',
      wordCount: 10,
      chapterStatus: PublishStatus.Published,
    });

    const oldResource = await testDb.db.orm.public.Resource.where({
      id: init1.resourceId,
    }).first();
    const newResource = await testDb.db.orm.public.Resource.where({
      id: init2.resourceId,
    }).first();
    expect(oldResource?.status).toBe(ResourceStatus.Pending);
    expect(newResource?.status).toBe(ResourceStatus.Active);
  });

  it('单章并发替换 originalProductId 失配时抛 UPLOAD_STATE_CONFLICT', async () => {
    const work = await seedWork(ContentType.Manga, '并发替换漫画');
    const files = [{ storageName: '000001.webp', size: 64 }];

    const initBase = await service.initUpload(work.id, { title: '第一话', files });
    const baseRes = await testDb.db.orm.public.Resource.where({
      id: initBase.resourceId,
    }).first();
    objects.set(`${baseRes?.key ?? ''}000001.webp`, new Uint8Array(64));
    const chapter = await service.commitUpload(
      work.id,
      initBase.resourceId,
      { title: '第一话', files, autoPublish: false, publishWork: false },
      uploaderId,
    );

    const initA = await service.initUpload(work.id, { targetChapterId: chapter.chapterId, files });
    const initB = await service.initUpload(work.id, { targetChapterId: chapter.chapterId, files });
    expect(initA.originalProductId).toBe(initBase.resourceId);
    expect(initB.originalProductId).toBe(initBase.resourceId);

    const resA = await testDb.db.orm.public.Resource.where({ id: initA.resourceId }).first();
    const resB = await testDb.db.orm.public.Resource.where({ id: initB.resourceId }).first();
    objects.set(`${resA?.key ?? ''}000001.webp`, new Uint8Array(64));
    objects.set(`${resB?.key ?? ''}000001.webp`, new Uint8Array(64));

    await service.commitUpload(
      work.id,
      initA.resourceId,
      {
        targetChapterId: chapter.chapterId,
        originalProductId: initA.originalProductId,
        files,
        autoPublish: false,
        publishWork: false,
      },
      uploaderId,
    );

    await expect(
      service.commitUpload(
        work.id,
        initB.resourceId,
        {
          targetChapterId: chapter.chapterId,
          originalProductId: initB.originalProductId,
          files,
          autoPublish: false,
          publishWork: false,
        },
        uploaderId,
      ),
    ).rejects.toMatchObject({ code: 'UPLOAD_STATE_CONFLICT' });
  });

  it('严禁跨作品借用、非章节资源滥用与 GC 已抢占资源的 presignUpload / commitUpload', async () => {
    const mangaWorkA = await seedWork(ContentType.Manga, '漫画 A');
    const mangaWorkB = await seedWork(ContentType.Manga, '漫画 B');
    const novelWork = await seedWork(ContentType.Novel, '小说 C');

    const mangaFiles = [{ storageName: '000001.webp', size: 80 }];
    const initA = await service.initUpload(mangaWorkA.id, { title: '第一话', files: mangaFiles });
    const resA = await testDb.db.orm.public.Resource.where({ id: initA.resourceId }).first();
    objects.set(`${resA?.key ?? ''}000001.webp`, new Uint8Array(80));

    // 1. 跨作品借用：work B 试图续签或提交属于 work A 的 resourceId
    await expect(
      service.presignUpload(mangaWorkB.id, initA.resourceId, { storageNames: ['000001.webp'] }),
    ).rejects.toMatchObject({ code: 'UPLOAD_STATE_CONFLICT' });
    await expect(
      service.commitUpload(
        mangaWorkB.id,
        initA.resourceId,
        { title: '第一话', files: mangaFiles, autoPublish: false, publishWork: false },
        uploaderId,
      ),
    ).rejects.toMatchObject({ code: 'UPLOAD_STATE_CONFLICT' });

    // 2. 跨类型借用：小说作品试图使用漫画 resourceId
    const novelJson = encoder.encode('[{"type":"text","content":"测试"}]');
    await expect(
      service.presignUpload(novelWork.id, initA.resourceId, { storageNames: ['index.json'] }),
    ).rejects.toMatchObject({ code: 'UPLOAD_STATE_CONFLICT' });
    await expect(
      service.commitUpload(
        novelWork.id,
        initA.resourceId,
        {
          title: '第一章',
          files: [{ storageName: 'index.json', size: novelJson.byteLength }],
          autoPublish: false,
          publishWork: false,
        },
        uploaderId,
      ),
    ).rejects.toMatchObject({ code: 'UPLOAD_STATE_CONFLICT' });

    // 3. 滥用 Cover 单图资源或 COW chapter-* 目录资源
    const coverResource = await testDb.db.orm.public.Resource.create({
      type: ResourceType.Cover,
      key: 'Cover/asset-1.webp',
      size: 80n,
      status: ResourceStatus.Pending,
    });
    const cowResource = await testDb.db.orm.public.Resource.create({
      type: ResourceType.ExtractManga,
      key: 'ExtractManga/chapter-99/token-1/',
      size: 80n,
      status: ResourceStatus.Pending,
    });
    for (const badId of [coverResource.id, cowResource.id, 999_999]) {
      await expect(
        service.presignUpload(mangaWorkA.id, badId, { storageNames: ['000001.webp'] }),
      ).rejects.toMatchObject({ code: 'UPLOAD_STATE_CONFLICT' });
      await expect(
        service.commitUpload(
          mangaWorkA.id,
          badId,
          { title: '第一话', files: mangaFiles, autoPublish: false, publishWork: false },
          uploaderId,
        ),
      ).rejects.toMatchObject({ code: 'UPLOAD_STATE_CONFLICT' });
    }

    // 4. GC 抢占后（cleanup_claimed_at !== null）拒绝续签与提交
    await testDb.db.orm.public.Resource.where({ id: initA.resourceId }).updateFirst({
      cleanup_claimed_at: new Date(),
    });
    await expect(
      service.presignUpload(mangaWorkA.id, initA.resourceId, { storageNames: ['000001.webp'] }),
    ).rejects.toMatchObject({ code: 'UPLOAD_STATE_CONFLICT' });
    await expect(
      service.commitUpload(
        mangaWorkA.id,
        initA.resourceId,
        { title: '第一话', files: mangaFiles, autoPublish: false, publishWork: false },
        uploaderId,
      ),
    ).rejects.toMatchObject({ code: 'UPLOAD_STATE_CONFLICT' });
  });

  it('校验 presignUpload 续租、对象缺失/大小不符拒收及重名冲突拦截', async () => {
    const work = await seedWork(ContentType.Manga, '校验漫画');
    const files = [
      { storageName: '000001.webp', size: 100 },
      { storageName: '000002.webp', size: 200 },
    ];
    const init = await service.initUpload(work.id, { title: '第一话', files });

    // 把 updated_at 拨回过去，验证 presignUpload 会刷新租期并返回仅请求文件的预签名 URL
    const pastDate = new Date('2026-01-01T00:00:00.000Z');
    await testDb.db.orm.public.Resource.where({ id: init.resourceId }).updateFirst({
      updated_at: pastDate,
    });

    const presigned = await service.presignUpload(work.id, init.resourceId, {
      storageNames: ['000002.webp'],
    });
    expect(presigned.resourceId).toBe(init.resourceId);
    expect(presigned.files).toHaveLength(1);
    expect(presigned.files[0]?.storageName).toBe('000002.webp');
    expect(presigned.files[0]?.url).toContain('000002.webp');

    const refreshed = await testDb.db.orm.public.Resource.where({ id: init.resourceId }).first();
    expect((refreshed?.updated_at.getTime() ?? 0) > pastDate.getTime()).toBe(true);

    // 漫画作品拒绝非法 presign 文件名
    await expect(
      service.presignUpload(work.id, init.resourceId, { storageNames: ['index.json'] }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });

    // 缺失对象时 commitUpload 抛 UPLOAD_PRODUCT_INVALID
    const prefix = refreshed?.key ?? '';
    objects.set(`${prefix}000001.webp`, new Uint8Array(100));
    await expect(
      service.commitUpload(
        work.id,
        init.resourceId,
        { title: '第一话', files, autoPublish: false, publishWork: false },
        uploaderId,
      ),
    ).rejects.toMatchObject({ code: 'UPLOAD_PRODUCT_INVALID' });

    // 大小不符时 commitUpload 抛 UPLOAD_PRODUCT_INVALID
    objects.set(`${prefix}000002.webp`, new Uint8Array(199));
    await expect(
      service.commitUpload(
        work.id,
        init.resourceId,
        { title: '第一话', files, autoPublish: false, publishWork: false },
        uploaderId,
      ),
    ).rejects.toMatchObject({ code: 'UPLOAD_PRODUCT_INVALID' });

    // 提交清单总大小与 initUpload 不一致时抛 UPLOAD_STATE_CONFLICT
    await expect(
      service.commitUpload(
        work.id,
        init.resourceId,
        {
          title: '第一话',
          files: [{ storageName: '000001.webp', size: 100 }],
          autoPublish: false,
          publishWork: false,
        },
        uploaderId,
      ),
    ).rejects.toMatchObject({ code: 'UPLOAD_STATE_CONFLICT' });

    // 补全正确文件提交成功后，再次用同标题 initUpload 快速失败 CHAPTER_TITLE_CONFLICT
    objects.set(`${prefix}000002.webp`, new Uint8Array(200));
    await service.commitUpload(
      work.id,
      init.resourceId,
      { title: '第一话', files, autoPublish: false, publishWork: false },
      uploaderId,
    );
    await expect(service.initUpload(work.id, { title: '第一话', files })).rejects.toMatchObject({
      code: 'CHAPTER_TITLE_CONFLICT',
    });
  });

  it('漫画单话画页在线 COW 整理：支持纯调序删页、补页混排与单页全量替换并释放旧产物', async () => {
    const work = await seedWork(ContentType.Manga, '理图测试漫画', PublishStatus.Published);
    const initialFiles = [
      { storageName: '000001.webp', size: 100 },
      { storageName: '000002.webp', size: 200 },
      { storageName: '000003.webp', size: 300 },
    ];
    const init = await service.initUpload(work.id, { title: '第一话', files: initialFiles });
    const res1 = await testDb.db.orm.public.Resource.where({ id: init.resourceId }).first();
    const prefix1 = res1?.key ?? '';
    objects.set(`${prefix1}000001.webp`, new Uint8Array(100).fill(1));
    objects.set(`${prefix1}000002.webp`, new Uint8Array(200).fill(2));
    objects.set(`${prefix1}000003.webp`, new Uint8Array(300).fill(3));

    const committed = await service.commitUpload(
      work.id,
      init.resourceId,
      { title: '第一话', files: initialFiles, autoPublish: true, publishWork: false },
      uploaderId,
    );

    const preview1 = await chaptersService.preview(committed.chapterId);
    expect(preview1).toMatchObject({
      contentType: ContentType.Manga,
      productId: init.resourceId,
      pageCount: 3,
      pages: [
        { storageName: '000001.webp', size: 100 },
        { storageName: '000002.webp', size: 200 },
        { storageName: '000003.webp', size: 300 },
      ],
    });

    // 1. 纯调序 + 删页（不调 initMangaPagesUpload）：保留 000003 -> 000001 与 000001 -> 000002
    const reordered = await service.updateMangaPages(
      committed.chapterId,
      {
        originalProductId: init.resourceId,
        pages: [
          { source: 'existing', storageName: '000003.webp' },
          { source: 'existing', storageName: '000001.webp' },
        ],
      },
      uploaderId,
    );
    expect(reordered).toEqual({
      chapterId: committed.chapterId,
      pageCount: 2,
      productId: reordered.productId,
    });
    expect(reordered.productId).not.toBe(init.resourceId);

    const oldRes1 = await testDb.db.orm.public.Resource.where({ id: init.resourceId }).first();
    const res2 = await testDb.db.orm.public.Resource.where({ id: reordered.productId }).first();
    expect(oldRes1?.status).toBe(ResourceStatus.Pending);
    expect(res2?.status).toBe(ResourceStatus.Active);
    expect(res2?.size).toBe(400n);
    const prefix2 = res2?.key ?? '';
    expect(objects.get(`${prefix2}000001.webp`)?.[0]).toBe(3);
    expect(objects.get(`${prefix2}000002.webp`)?.[0]).toBe(1);

    // 2. 补页 + 插队混排：将新图插在第 2 页（000002.webp），旧页 000001/000002 分别落位 000001/000003
    const initEdit = await service.initMangaPagesUpload(committed.chapterId, {
      originalProductId: reordered.productId,
      files: [{ storageName: '000002.webp', size: 150 }],
    });
    const res3Pending = await testDb.db.orm.public.Resource.where({
      id: initEdit.resourceId,
    }).first();
    const prefix3 = res3Pending?.key ?? '';
    expect(prefix3.startsWith(`ExtractManga/chapter-${committed.chapterId}/`)).toBe(true);
    objects.set(`${prefix3}000002.webp`, new Uint8Array(150).fill(9));

    const appended = await service.updateMangaPages(
      committed.chapterId,
      {
        originalProductId: reordered.productId,
        resourceId: initEdit.resourceId,
        pages: [
          { source: 'existing', storageName: '000001.webp' },
          { source: 'uploaded', storageName: '000002.webp', size: 150 },
          { source: 'existing', storageName: '000002.webp' },
        ],
      },
      uploaderId,
    );
    expect(appended).toEqual({
      chapterId: committed.chapterId,
      pageCount: 3,
      productId: initEdit.resourceId,
    });
    const res3Active = await testDb.db.orm.public.Resource.where({
      id: initEdit.resourceId,
    }).first();
    expect(res3Active?.status).toBe(ResourceStatus.Active);
    expect(res3Active?.size).toBe(550n);
    expect(objects.get(`${prefix3}000001.webp`)?.[0]).toBe(3);
    expect(objects.get(`${prefix3}000002.webp`)?.[0]).toBe(9);
    expect(objects.get(`${prefix3}000003.webp`)?.[0]).toBe(1);

    // 3. 全部替换为单张新图（零 existing 拷贝路径，直接整目录校验激活）
    const initReplaceAll = await service.initMangaPagesUpload(committed.chapterId, {
      originalProductId: appended.productId,
      files: [{ storageName: '000001.webp', size: 88 }],
    });
    const res4Pending = await testDb.db.orm.public.Resource.where({
      id: initReplaceAll.resourceId,
    }).first();
    objects.set(`${res4Pending?.key ?? ''}000001.webp`, new Uint8Array(88).fill(5));

    const replacedAll = await service.updateMangaPages(
      committed.chapterId,
      {
        originalProductId: appended.productId,
        resourceId: initReplaceAll.resourceId,
        pages: [{ source: 'uploaded', storageName: '000001.webp', size: 88 }],
      },
      uploaderId,
    );
    expect(replacedAll.pageCount).toBe(1);
    const previewFinal = await chaptersService.preview(committed.chapterId);
    expect(previewFinal).toMatchObject({
      contentType: ContentType.Manga,
      productId: initReplaceAll.resourceId,
      pageCount: 1,
      pages: [{ storageName: '000001.webp', size: 88 }],
    });
  });

  it('漫画单话画页整理安全护栏：拦截非漫画章节、过期乐观锁、跨章节借用会话与槽位错配', async () => {
    const mangaWork = await seedWork(ContentType.Manga, '护栏漫画');
    const novelWork = await seedWork(ContentType.Novel, '护栏小说');

    const mangaInitA = await service.initUpload(mangaWork.id, {
      title: '第一话',
      files: [{ storageName: '000001.webp', size: 50 }],
    });
    const mangaResA = await testDb.db.orm.public.Resource.where({
      id: mangaInitA.resourceId,
    }).first();
    objects.set(`${mangaResA?.key ?? ''}000001.webp`, new Uint8Array(50));
    const chapterA = await service.commitUpload(
      mangaWork.id,
      mangaInitA.resourceId,
      {
        title: '第一话',
        files: [{ storageName: '000001.webp', size: 50 }],
        autoPublish: false,
        publishWork: false,
      },
      uploaderId,
    );

    const mangaInitB = await service.initUpload(mangaWork.id, {
      title: '第二话',
      files: [{ storageName: '000001.webp', size: 60 }],
    });
    const mangaResB = await testDb.db.orm.public.Resource.where({
      id: mangaInitB.resourceId,
    }).first();
    objects.set(`${mangaResB?.key ?? ''}000001.webp`, new Uint8Array(60));
    const chapterB = await service.commitUpload(
      mangaWork.id,
      mangaInitB.resourceId,
      {
        title: '第二话',
        files: [{ storageName: '000001.webp', size: 60 }],
        autoPublish: false,
        publishWork: false,
      },
      uploaderId,
    );

    const novelJson = encoder.encode('[{"type":"text","content":"正文"}]');
    const novelInit = await service.initUpload(novelWork.id, {
      title: '第一章',
      files: [{ storageName: 'index.json', size: novelJson.byteLength }],
    });
    const novelRes = await testDb.db.orm.public.Resource.where({
      id: novelInit.resourceId,
    }).first();
    objects.set(`${novelRes?.key ?? ''}index.json`, novelJson);
    const novelChapter = await service.commitUpload(
      novelWork.id,
      novelInit.resourceId,
      {
        title: '第一章',
        files: [{ storageName: 'index.json', size: novelJson.byteLength }],
        autoPublish: false,
        publishWork: false,
      },
      uploaderId,
    );

    // 1. 非漫画章节拒绝
    await expect(
      service.initMangaPagesUpload(novelChapter.chapterId, {
        originalProductId: novelInit.resourceId,
        files: [{ storageName: '000001.webp', size: 10 }],
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });

    // 2. 过期 originalProductId 拦截 409 UPLOAD_STATE_CONFLICT
    await expect(
      service.initMangaPagesUpload(chapterA.chapterId, {
        originalProductId: mangaInitB.resourceId,
        files: [{ storageName: '000001.webp', size: 10 }],
      }),
    ).rejects.toMatchObject({ code: 'UPLOAD_STATE_CONFLICT' });
    await expect(
      service.updateMangaPages(
        chapterA.chapterId,
        {
          originalProductId: mangaInitB.resourceId,
          pages: [{ source: 'existing', storageName: '000001.webp' }],
        },
        uploaderId,
      ),
    ).rejects.toMatchObject({ code: 'UPLOAD_STATE_CONFLICT' });

    // 3. 跨章节借用 resourceId 拦截 409 UPLOAD_STATE_CONFLICT
    const sessionForB = await service.initMangaPagesUpload(chapterB.chapterId, {
      originalProductId: mangaInitB.resourceId,
      files: [{ storageName: '000001.webp', size: 40 }],
    });
    const sessionBRes = await testDb.db.orm.public.Resource.where({
      id: sessionForB.resourceId,
    }).first();
    objects.set(`${sessionBRes?.key ?? ''}000001.webp`, new Uint8Array(40));

    await expect(
      service.updateMangaPages(
        chapterA.chapterId,
        {
          originalProductId: mangaInitA.resourceId,
          resourceId: sessionForB.resourceId,
          pages: [{ source: 'uploaded', storageName: '000001.webp', size: 40 }],
        },
        uploaderId,
      ),
    ).rejects.toMatchObject({ code: 'UPLOAD_STATE_CONFLICT' });

    // 4. 新增页文件名与目标页序不匹配拦截 400 BAD_REQUEST
    await expect(
      service.updateMangaPages(
        chapterB.chapterId,
        {
          originalProductId: mangaInitB.resourceId,
          resourceId: sessionForB.resourceId,
          pages: [
            { source: 'existing', storageName: '000001.webp' },
            { source: 'uploaded', storageName: '000001.webp', size: 40 },
          ],
        },
        uploaderId,
      ),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });

    // 5. 未上传新页对象拦截 UPLOAD_PRODUCT_INVALID
    const emptySession = await service.initMangaPagesUpload(chapterA.chapterId, {
      originalProductId: mangaInitA.resourceId,
      files: [{ storageName: '000002.webp', size: 40 }],
    });
    await expect(
      service.updateMangaPages(
        chapterA.chapterId,
        {
          originalProductId: mangaInitA.resourceId,
          resourceId: emptySession.resourceId,
          pages: [
            { source: 'existing', storageName: '000001.webp' },
            { source: 'uploaded', storageName: '000002.webp', size: 40 },
          ],
        },
        uploaderId,
      ),
    ).rejects.toMatchObject({ code: 'UPLOAD_PRODUCT_INVALID' });
  });

  it('MangaResourceMeta 持久化每页宽高、理图按新页序重映射、公开与预览同步下发且随过期清理级联删除', async () => {
    const work = await seedWork(ContentType.Manga, '带宽高漫画', PublishStatus.Published);
    const v1Files = [
      { storageName: '000001.webp', size: 100, width: 1200, height: 1700 },
      { storageName: '000002.webp', size: 150, width: 800, height: 4000 },
      { storageName: '000003.webp', size: 120 },
    ];
    const initV1 = await service.initUpload(work.id, { title: '第一话', files: v1Files });
    const resV1 = await testDb.db.orm.public.Resource.where({ id: initV1.resourceId }).first();
    const prefixV1 = resV1?.key ?? '';
    objects.set(`${prefixV1}000001.webp`, new Uint8Array(100));
    objects.set(`${prefixV1}000002.webp`, new Uint8Array(150));
    objects.set(`${prefixV1}000003.webp`, new Uint8Array(120));

    const committed = await service.commitUpload(
      work.id,
      initV1.resourceId,
      { title: '第一话', files: v1Files, autoPublish: true, publishWork: false },
      uploaderId,
    );

    const v1Meta = await testDb.db.orm.public.MangaResourceMeta.where({
      resource_id: initV1.resourceId,
    }).first();
    expect(v1Meta?.pages_meta).toEqual({
      '000001.webp': { width: 1200, height: 1700 },
      '000002.webp': { width: 800, height: 4000 },
    });

    const publicV1 = await chaptersService.getPublicContent(committed.chapterId);
    expect(publicV1.manga).toEqual({
      urls: [
        `https://cdn.example.com/${prefixV1}000001.webp`,
        `https://cdn.example.com/${prefixV1}000002.webp`,
        `https://cdn.example.com/${prefixV1}000003.webp`,
      ],
      pages: [
        { url: `https://cdn.example.com/${prefixV1}000001.webp`, width: 1200, height: 1700 },
        { url: `https://cdn.example.com/${prefixV1}000002.webp`, width: 800, height: 4000 },
        { url: `https://cdn.example.com/${prefixV1}000003.webp` },
      ],
    });

    const previewV1 = await chaptersService.preview(committed.chapterId);
    expect(previewV1.contentType).toBe(ContentType.Manga);
    expect(previewV1.contentType === ContentType.Manga ? previewV1.pages : null).toEqual([
      {
        storageName: '000001.webp',
        url: `https://cdn.example.com/${prefixV1}000001.webp`,
        thumbnailUrl: `https://cdn.example.com/${prefixV1}000001.webp`,
        size: 100,
        width: 1200,
        height: 1700,
      },
      {
        storageName: '000002.webp',
        url: `https://cdn.example.com/${prefixV1}000002.webp`,
        thumbnailUrl: `https://cdn.example.com/${prefixV1}000002.webp`,
        size: 150,
        width: 800,
        height: 4000,
      },
      {
        storageName: '000003.webp',
        url: `https://cdn.example.com/${prefixV1}000003.webp`,
        thumbnailUrl: `https://cdn.example.com/${prefixV1}000003.webp`,
        size: 120,
      },
    ]);

    // 在线理图：第 2 页移到第 1 位，插入 1 张新图到第 2 位，保留第 1 页到第 3 位，剔除第 3 页
    const uploadSession = await service.initMangaPagesUpload(committed.chapterId, {
      originalProductId: initV1.resourceId,
      files: [{ storageName: '000002.webp', size: 180 }],
    });
    const resV2 = await testDb.db.orm.public.Resource.where({
      id: uploadSession.resourceId,
    }).first();
    const prefixV2 = resV2?.key ?? '';
    objects.set(`${prefixV2}000002.webp`, new Uint8Array(180));

    const updated = await service.updateMangaPages(
      committed.chapterId,
      {
        originalProductId: initV1.resourceId,
        resourceId: uploadSession.resourceId,
        pages: [
          { source: 'existing', storageName: '000002.webp' },
          { source: 'uploaded', storageName: '000002.webp', size: 180, width: 900, height: 1400 },
          { source: 'existing', storageName: '000001.webp' },
        ],
      },
      uploaderId,
    );

    const publicV2 = await chaptersService.getPublicContent(committed.chapterId);
    expect(publicV2.manga?.pages).toEqual([
      { url: `https://cdn.example.com/${prefixV2}000001.webp`, width: 800, height: 4000 },
      { url: `https://cdn.example.com/${prefixV2}000002.webp`, width: 900, height: 1400 },
      { url: `https://cdn.example.com/${prefixV2}000003.webp`, width: 1200, height: 1700 },
    ]);

    // 旧产物超期清理时，MangaResourceMeta 随 ON DELETE CASCADE 自动删除
    const cleaned = await resourcesService.cleanExpiredResources(
      new Date(Date.now() + 31 * 60 * 1000),
    );
    expect(cleaned).toBe(1);
    expect(
      await testDb.db.orm.public.MangaResourceMeta.where({
        resource_id: initV1.resourceId,
      }).first(),
    ).toBeNull();
    expect(
      await testDb.db.orm.public.MangaResourceMeta.where({
        resource_id: updated.productId,
      }).first(),
    ).not.toBeNull();

    // 存量无尺寸上传不写入 MangaResourceMeta，公开接口仍返回合法 pages
    const legacyFiles = [{ storageName: '000001.webp', size: 80 }];
    const legacyInit = await service.initUpload(work.id, { title: '老章节', files: legacyFiles });
    const legacyRes = await testDb.db.orm.public.Resource.where({
      id: legacyInit.resourceId,
    }).first();
    const legacyPrefix = legacyRes?.key ?? '';
    objects.set(`${legacyPrefix}000001.webp`, new Uint8Array(80));
    const legacyChapter = await service.commitUpload(
      work.id,
      legacyInit.resourceId,
      { title: '老章节', files: legacyFiles, autoPublish: true, publishWork: false },
      uploaderId,
    );
    expect(
      await testDb.db.orm.public.MangaResourceMeta.where({
        resource_id: legacyInit.resourceId,
      }).first(),
    ).toBeNull();
    const legacyPublic = await chaptersService.getPublicContent(legacyChapter.chapterId);
    expect(legacyPublic.manga).toEqual({
      urls: [`https://cdn.example.com/${legacyPrefix}000001.webp`],
      pages: [{ url: `https://cdn.example.com/${legacyPrefix}000001.webp` }],
    });
  });

  it('漫画在线理图与替换已发布章节（autoPublish=false）均自动重算作品篇幅', async () => {
    const work = await seedWork(ContentType.Manga, '上传篇幅重算漫画');

    // 先准备一个已发布的 98 页基础章节，使作品接近 Medium 阈值（100 页）
    const baseProd = await testDb.db.orm.public.Resource.create({
      type: ResourceType.ExtractManga,
      key: 'ExtractManga/base-98/',
      size: 100n,
      status: ResourceStatus.Active,
    });
    await testDb.db.orm.public.Chapter.create({
      work_id: work.id,
      sort_order: 1,
      title: '基础章',
      page_count: 98,
      product_id: baseProd.id,
      status: PublishStatus.Published,
      published_at: new Date('2026-12-01T00:00:00.000Z'),
    });

    // 上传第二话（2 页）并自动发布：累计 100 页 -> Medium
    const twoPages = [
      { storageName: '000001.webp', size: 100 },
      { storageName: '000002.webp', size: 100 },
    ];
    const init1 = await service.initUpload(work.id, { title: '第二话', files: twoPages });
    const res1 = await testDb.db.orm.public.Resource.where({ id: init1.resourceId }).first();
    objects.set(`${res1?.key ?? ''}000001.webp`, new Uint8Array(100));
    objects.set(`${res1?.key ?? ''}000002.webp`, new Uint8Array(100));

    const committed1 = await service.commitUpload(
      work.id,
      init1.resourceId,
      { title: '第二话', files: twoPages, autoPublish: true, publishWork: true },
      uploaderId,
    );
    expect(committed1.lengthType).toBe(LengthType.Medium);
    expect((await testDb.db.orm.public.Work.where({ id: work.id }).first())?.length_type).toBe(
      LengthType.Medium,
    );

    // 1. 在线理图删掉 1 页（累计 99 页）-> 自动降档 Short
    const edited = await service.updateMangaPages(
      committed1.chapterId,
      {
        originalProductId: init1.resourceId,
        pages: [{ source: 'existing', storageName: '000001.webp' }],
      },
      uploaderId,
    );
    expect((await testDb.db.orm.public.Work.where({ id: work.id }).first())?.length_type).toBe(
      LengthType.Short,
    );

    // 2. 替换已发布章节内容且 autoPublish=false（3 页，累计 101 页）-> 自动升档 Medium
    const threePages = [
      { storageName: '000001.webp', size: 100 },
      { storageName: '000002.webp', size: 100 },
      { storageName: '000003.webp', size: 100 },
    ];
    const init2 = await service.initUpload(work.id, {
      targetChapterId: committed1.chapterId,
      files: threePages,
    });
    const res2 = await testDb.db.orm.public.Resource.where({ id: init2.resourceId }).first();
    objects.set(`${res2?.key ?? ''}000001.webp`, new Uint8Array(100));
    objects.set(`${res2?.key ?? ''}000002.webp`, new Uint8Array(100));
    objects.set(`${res2?.key ?? ''}000003.webp`, new Uint8Array(100));

    const committed2 = await service.commitUpload(
      work.id,
      init2.resourceId,
      {
        targetChapterId: committed1.chapterId,
        originalProductId: edited.productId,
        files: threePages,
        autoPublish: false,
        publishWork: false,
      },
      uploaderId,
    );
    expect(committed2.lengthType).toBe(LengthType.Medium);
    expect((await testDb.db.orm.public.Work.where({ id: work.id }).first())?.length_type).toBe(
      LengthType.Medium,
    );

    // 3. 草稿漫画章在线理图增页不计入已发布体量（不触发升档）
    const draftInit = await service.initUpload(work.id, {
      title: '草稿长章',
      files: [{ storageName: '000001.webp', size: 100 }],
    });
    const draftRes = await testDb.db.orm.public.Resource.where({
      id: draftInit.resourceId,
    }).first();
    objects.set(`${draftRes?.key ?? ''}000001.webp`, new Uint8Array(100));
    const draftCommitted = await service.commitUpload(
      work.id,
      draftInit.resourceId,
      {
        title: '草稿长章',
        files: [{ storageName: '000001.webp', size: 100 }],
        autoPublish: false,
        publishWork: false,
      },
      uploaderId,
    );
    await testDb.db.orm.public.Work.where({ id: work.id }).updateFirst({
      status: PublishStatus.Draft,
    });
    await service.updateMangaPages(
      draftCommitted.chapterId,
      {
        originalProductId: draftInit.resourceId,
        pages: [
          { source: 'existing', storageName: '000001.webp' },
          { source: 'existing', storageName: '000001.webp' },
        ],
      },
      uploaderId,
    );
    expect((await testDb.db.orm.public.Work.where({ id: work.id }).first())?.length_type).toBe(
      LengthType.Medium,
    );

    // 4. 草稿作品下替换已发布章节（autoPublish=false, publishWork=true）只重算篇幅，不意外上架作品
    const onePage = [{ storageName: '000001.webp', size: 100 }];
    const init3 = await service.initUpload(work.id, {
      targetChapterId: committed1.chapterId,
      files: onePage,
    });
    const res3 = await testDb.db.orm.public.Resource.where({ id: init3.resourceId }).first();
    objects.set(`${res3?.key ?? ''}000001.webp`, new Uint8Array(100));

    const committed3 = await service.commitUpload(
      work.id,
      init3.resourceId,
      {
        targetChapterId: committed1.chapterId,
        originalProductId: init2.resourceId,
        files: onePage,
        autoPublish: false,
        publishWork: true,
      },
      uploaderId,
    );
    expect(committed3.lengthType).toBe(LengthType.Short);
    expect(committed3.workStatus).toBe(PublishStatus.Draft);
    const workAfterReplace = await testDb.db.orm.public.Work.where({ id: work.id }).first();
    expect(workAfterReplace?.length_type).toBe(LengthType.Short);
    expect(workAfterReplace?.status).toBe(PublishStatus.Draft);
  });
});
