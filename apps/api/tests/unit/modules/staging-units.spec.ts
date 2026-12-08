import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppLoggerService } from '#infra/observability/logger.service.ts';
import type { AnalyticsQueryService } from '#modules/analytics/analytics-query.service.ts';
import { ChaptersMapper } from '#modules/chapters/chapters.mapper.ts';
import { ChaptersService } from '#modules/chapters/chapters.service.ts';
import { ResourceUrlService } from '#modules/resources/resource-url.service.ts';
import { ResourcesService } from '#modules/resources/resources.service.ts';
import { TagsMapper } from '#modules/tags/tags.mapper.ts';
import { TagsService } from '#modules/tags/tags.service.ts';
import { StagingPromoteService } from '#modules/uploads/staging-promote.service.ts';
import { StagingUnitsService } from '#modules/uploads/staging-units.service.ts';
import { UploadsMapper } from '#modules/uploads/uploads.mapper.ts';
import { WorksMapper } from '#modules/works/works.mapper.ts';
import { WorksRepository } from '#modules/works/works.repository.ts';
import { WorksService } from '#modules/works/works.service.ts';
import { UPLOAD_LIMITS } from '@moelian/contracts/common';
import {
  AccountStatus,
  ContentType,
  LengthType,
  PublishStatus,
  ResourceStatus,
  ResourceType,
  SerialStatus,
  StagingUnitStatus,
} from '@moelian/db';
import { stagingPrefix } from '@moelian/upload-engine/core';
import { createUploadStorageOrchestrator } from '@moelian/upload-engine/server';

import { createInMemoryFakeStorage } from '../../helpers/fake-storage.ts';
import { createPgliteTestDb } from '../../helpers/pglite-db.ts';
import type { PgliteTestDb } from '../../helpers/pglite-db.ts';

const SAMPLE_BATCH_KEY = '01950000-0000-7000-8000-000000000099';
const TEXT_ENCODER = new TextEncoder();

const createMockLogger = () => {
  const warn = vi.fn<(...args: Array<unknown>) => void>();
  const logger = {
    info: vi.fn<(...args: Array<unknown>) => void>(),
    warn,
    error: vi.fn<(...args: Array<unknown>) => void>(),
    debug: vi.fn<(...args: Array<unknown>) => void>(),
  } as unknown as AppLoggerService;
  return { logger, warn };
};

describe('StagingUnitsService（11 端点全生命周期、乐观锁与 24h/14d/10min 定时回收）', () => {
  let testDb: PgliteTestDb;

  beforeAll(async () => {
    testDb = await createPgliteTestDb();
  }, 30_000);

  beforeEach(async () => {
    await testDb.reset();
  });

  afterAll(async () => {
    await testDb.close();
  });

  const createHarness = () => {
    const { storage, objects } = createInMemoryFakeStorage();
    const { logger, warn } = createMockLogger();

    const orchestrator = createUploadStorageOrchestrator(storage, {
      copyRetryMinTimeoutMs: 0,
      copyRetryMaxTimeoutMs: 0,
    });
    const resourceUrlService = new ResourceUrlService(storage);
    const resourcesService = new ResourcesService(testDb.db, storage, orchestrator, logger);
    const analyticsQueryService = {} as unknown as AnalyticsQueryService;
    const tagsService = new TagsService(
      testDb.db,
      new TagsMapper(resourceUrlService),
      resourcesService,
    );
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
      orchestrator,
      worksService,
      resourcesService,
      resourceUrlService,
      analyticsQueryService,
    );
    const service = new StagingUnitsService(
      testDb.db,
      new UploadsMapper(),
      storage,
      orchestrator,
      logger,
    );
    const promoteService = new StagingPromoteService(
      testDb.db,
      worksService,
      chaptersService,
      resourcesService,
      orchestrator,
    );
    return { service, promoteService, storage, objects, warn };
  };

  const seedAdmin = (username: string, nickname: string) =>
    testDb.db.admin.create({
      data: {
        username,
        nickname,
        password: 'hash',
        status: AccountStatus.Active,
      },
    });

  const seedWork = (
    contentType: ContentType,
    title: string,
    status: PublishStatus = PublishStatus.Draft,
  ) =>
    testDb.db.work.create({
      data: {
        title,
        content_type: contentType,
        author: '作者',
        description: '简介',
        length_type: LengthType.Short,
        serial_status: SerialStatus.Serializing,
        status,
      },
    });

  it('create 幂等复用、冲突返回 409，并支持共享池 list/get/seal/update/promote（含尾页删页六位重排与联动发布）', async () => {
    const { service, promoteService, storage, objects } = createHarness();
    const uploader = await seedAdmin('uploader_a', '搬运工 A');
    const editor = await seedAdmin('editor_b', '整理员 B');
    const work = await seedWork(ContentType.Manga, '晴空漫话', PublishStatus.Draft);

    const createPayload = {
      requestId: 'req-manga-01',
      batchKey: SAMPLE_BATCH_KEY,
      sourceBundleName: '晴空合集.zip',
      contentType: ContentType.Manga,
      title: '第 1 话',
      sortHint: 1,
      suggestedMeta: { workTitle: '晴空漫话', author: '作者', rawSourceName: '晴空合集.zip' },
      files: [
        {
          fileId: 'p1',
          storageName: 'raw_a.webp',
          originalName: '01.jpg',
          size: 100,
          width: 800,
          height: 1200,
          kept: true,
        },
        {
          fileId: 'p2',
          storageName: 'raw_b.png',
          originalName: '02.png',
          size: 150,
          width: 800,
          height: 1200,
          kept: true,
        },
        {
          fileId: 'p3',
          storageName: 'raw_c.webp',
          originalName: '999_credit.jpg',
          size: 80,
          kept: true,
          flaggedReason: 'suspicious_tail_name',
        },
      ],
    };

    const created = await service.create(createPayload, uploader.id);
    expect(created.status).toBe(StagingUnitStatus.Uploading);
    expect(created.version).toBe(1);
    expect(created.files).toHaveLength(3);
    expect(created.files.every((slot) => !slot.uploaded && slot.url !== null)).toBe(true);

    const prefix = stagingPrefix(created.id);
    objects.set(`${prefix}raw_a.webp`, new Uint8Array(100));

    // 同 requestId 幂等重放仅签发未传文件 PUT URL
    const replay = await service.create(createPayload, uploader.id);
    expect(replay.id).toBe(created.id);
    expect(replay.files[0]).toMatchObject({ fileId: 'p1', uploaded: true, url: null });
    expect(replay.files[1]).toMatchObject({ fileId: 'p2', uploaded: false });
    expect(replay.files[1]?.url).not.toBeNull();

    // 同 requestId 载荷不同抛 409 REQUEST_ID_CONFLICT
    await expect(
      service.create({ ...createPayload, title: '被篡改标题' }, uploader.id),
    ).rejects.toMatchObject({ code: 'REQUEST_ID_CONFLICT', status: 409 });

    // Uploading 态缺失文件 seal 返回 400 UPLOAD_PRODUCT_INVALID
    await expect(service.seal(created.id)).rejects.toMatchObject({
      code: 'UPLOAD_PRODUCT_INVALID',
      status: 400,
    });

    // get 在 Uploading 态续租 24h 且允许非上传者共享访问（editor 身份语义同任意已登录站务）
    expect(editor.id).not.toBe(uploader.id);
    const uploadingDetail = await service.get(created.id);
    expect(uploadingDetail.status).toBe(StagingUnitStatus.Uploading);
    expect(uploadingDetail.files[0]).toMatchObject({
      fileId: 'p1',
      uploaded: true,
      uploadUrl: null,
      previewUrl: null,
    });
    expect(uploadingDetail.files[1]?.uploadUrl).not.toBeNull();

    // 补齐其余文件并 seal 推进至 Ready（延期 14 天、version 递增）
    objects.set(`${prefix}raw_b.png`, new Uint8Array(150));
    objects.set(`${prefix}raw_c.webp`, new Uint8Array(80));
    const sealed = await service.seal(created.id);
    expect(sealed).toMatchObject({
      id: created.id,
      status: StagingUnitStatus.Ready,
      version: 2,
      pageCount: 3,
      wordCount: null,
    });
    expect(new Date(sealed.expiresAt).getTime()).toBeGreaterThan(
      Date.now() + UPLOAD_LIMITS.STAGING_READY_TTL_MS - 60_000,
    );

    // seal 幂等重放返回相同快照
    await expect(service.seal(created.id)).resolves.toEqual(sealed);

    // list 共享池多维筛选 + 零 listDirectoryObjects N+1 + 签发首张 kept 页 previewUrl
    storage.listDirectoryObjects.mockClear();
    const listed = await service.list({
      page: 1,
      limit: 50,
      status: StagingUnitStatus.Ready,
      unboundOnly: true,
      uploaderId: uploader.id,
      batchKey: SAMPLE_BATCH_KEY,
      q: '合集',
    });
    expect(storage.listDirectoryObjects).not.toHaveBeenCalled();
    expect(listed.total).toBe(1);
    expect(listed.items[0]).toMatchObject({
      id: created.id,
      uploaderName: '搬运工 A',
      fileCount: 3,
      keptCount: 3,
      flaggedCount: 1,
      totalSize: 330,
      previewUrl: `https://cos.example.com/${prefix}raw_a.webp?sign=get`,
      version: 2,
    });

    // Ready 态 get 签发全部漫画页 previewUrl
    const readyDetail = await service.get(created.id);
    expect(
      readyDetail.files.every((file) => file.previewUrl !== null && file.uploadUrl === null),
    ).toBe(true);

    // update 校验非法置换与 0 页拦截
    await expect(
      service.update(created.id, {
        version: 2,
        files: [{ fileId: 'p1', kept: true }],
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST', status: 400 });
    await expect(
      service.update(created.id, {
        version: 2,
        files: [
          { fileId: 'p1', kept: false },
          { fileId: 'p2', kept: false },
          { fileId: 'p3', kept: false },
        ],
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST', status: 400 });

    // update 重排（p2 在前、p1 在后、p3 剔除）+ 绑定作品 + 改名
    const updated = await service.update(created.id, {
      version: 2,
      workId: work.id,
      title: '第 1 话 整理版',
      files: [
        { fileId: 'p2', kept: true },
        { fileId: 'p1', kept: true },
        { fileId: 'p3', kept: false },
      ],
    });
    expect(updated).toMatchObject({
      id: created.id,
      version: 3,
      workId: work.id,
      title: '第 1 话 整理版',
      pageCount: 2,
    });
    expect((await service.get(created.id)).flaggedCount).toBe(0);

    // 旧 version 再次 update 触发 409 UPLOAD_STATE_CONFLICT
    await expect(
      service.update(created.id, { version: 2, title: '过期版本提交' }),
    ).rejects.toMatchObject({ code: 'UPLOAD_STATE_CONFLICT', status: 409 });

    // promote 转正（剔除 p3，按 p2->000001.png、p1->000002.webp 六位补零输出）并一步发布上架
    const beforePromote = Date.now();
    const promoted = await promoteService.promote(created.id, {
      version: 3,
      workId: work.id,
      autoPublish: true,
      publishWork: true,
    });
    expect(promoted).toMatchObject({
      unitId: created.id,
      workId: work.id,
      title: '第 1 话 整理版',
      pageCount: 2,
      wordCount: null,
      chapterStatus: PublishStatus.Published,
      workStatus: PublishStatus.Published,
      workAutoUnpublished: false,
    });

    const chapter = await testDb.db.chapter.findUnique({
      where: { id: promoted.chapterId },
      include: { product: true },
    });
    expect(chapter?.uploader_id).toBe(uploader.id);
    const finalPrefix = chapter?.product?.key ?? '';
    expect(finalPrefix).toMatch(new RegExp(`^ExtractManga/${created.id}/`));
    expect(objects.get(`${finalPrefix}000001.png`)?.byteLength).toBe(150);
    expect(objects.get(`${finalPrefix}000002.webp`)?.byteLength).toBe(100);
    expect(objects.has(`${finalPrefix}000003.webp`)).toBe(false);

    // Promoted 态自动将 expires_at 重置为 now，且不可 discard，get 返回只读 null URL
    const promotedRow = await testDb.db.stagingUnit.findUnique({ where: { id: created.id } });
    expect(promotedRow?.status).toBe(StagingUnitStatus.Promoted);
    expect(promotedRow?.promoted_chapter_id).toBe(promoted.chapterId);
    expect(promotedRow?.expires_at.getTime()).toBeLessThanOrEqual(Date.now() + 5_000);
    expect(promotedRow?.expires_at.getTime()).toBeGreaterThanOrEqual(beforePromote - 1_000);

    await expect(service.discard(created.id)).rejects.toMatchObject({
      code: 'UPLOAD_STATE_CONFLICT',
      status: 409,
    });
    const promotedDetail = await service.get(created.id);
    expect(promotedDetail.novelBlocks).toBeNull();
    expect(promotedDetail.files.every((f) => f.uploadUrl === null && f.previewUrl === null)).toBe(
      true,
    );
  });

  it('覆盖小说暂存 updateNovelIndex 同步尺寸/字数、替换章节 original_product_id 冲突拦截与 batchPromote 顺序入库', async () => {
    const { service, promoteService, objects } = createHarness();
    const uploader = await seedAdmin('novel_uploader', '小说搬运');
    const novelWork = await seedWork(ContentType.Novel, '冬日手记', PublishStatus.Draft);

    const existingProd = await testDb.db.resource.create({
      data: {
        type: ResourceType.ExtractNovel,
        key: 'ExtractNovel/existing/v1/',
        size: 100n,
        status: ResourceStatus.Active,
      },
    });
    const existingChapter = await testDb.db.chapter.create({
      data: {
        work_id: novelWork.id,
        title: '序章',
        sort_order: 1,
        word_count: 10,
        product_id: existingProd.id,
        status: PublishStatus.Draft,
      },
    });

    const initialIndex = JSON.stringify([
      { type: 'text', content: '原始正文' },
      { type: 'img', url: 'placeholder_1' },
    ]);
    const initialIndexBytes = TEXT_ENCODER.encode(initialIndex);

    const novelUnit = await service.create(
      {
        requestId: 'req-novel-replace',
        contentType: ContentType.Novel,
        workId: novelWork.id,
        targetChapterId: existingChapter.id,
        title: '序章修订',
        sortHint: 1,
        files: [
          {
            fileId: 'idx',
            storageName: 'index.json',
            originalName: 'index.json',
            size: initialIndexBytes.byteLength,
            kept: true,
          },
          {
            fileId: 'img1',
            storageName: 'placeholder_1.webp',
            originalName: 'pic.webp',
            size: 200,
            kept: true,
          },
        ],
      },
      uploader.id,
    );

    const novelPrefix = stagingPrefix(novelUnit.id);
    objects.set(`${novelPrefix}index.json`, initialIndexBytes);
    objects.set(`${novelPrefix}placeholder_1.webp`, new Uint8Array(200));

    const sealed = await service.seal(novelUnit.id);
    expect(sealed.wordCount).toBe(4);

    // Ready 态小说 get 返回解析后的 novelBlocks 与 novelImageUrls
    const readyNovel = await service.get(novelUnit.id);
    expect(readyNovel.novelBlocks).toEqual([
      { type: 'text', content: '原始正文' },
      { type: 'img', url: 'placeholder_1' },
    ]);
    expect(readyNovel.novelImageUrls).toEqual({
      placeholder_1: `https://cos.example.com/${novelPrefix}placeholder_1.webp?sign=get`,
    });

    // 暂存态在线改字更新 COS index.json 并同步更新 files JSONB size + wordCount + version
    const edited = await service.updateNovelIndex(novelUnit.id, {
      version: sealed.version,
      blocks: [
        { type: 'text', content: '修订后的更长正文段落' },
        { type: 'img', url: 'placeholder_1' },
      ],
    });
    expect(edited.version).toBe(sealed.version + 1);
    expect(edited.wordCount).toBe(10);

    // 旧 version 改字返回 409
    await expect(
      service.updateNovelIndex(novelUnit.id, {
        version: sealed.version,
        blocks: [{ type: 'text', content: '过期写入' }],
      }),
    ).rejects.toMatchObject({ code: 'UPLOAD_STATE_CONFLICT', status: 409 });

    // 模拟目标章节已被其他操作替换产物，promote 触发 original_product_id 冲突 409
    const otherProd = await testDb.db.resource.create({
      data: {
        type: ResourceType.ExtractNovel,
        key: 'ExtractNovel/existing/v2/',
        size: 120n,
        status: ResourceStatus.Active,
      },
    });
    await testDb.db.chapter.update({
      where: { id: existingChapter.id },
      data: { product_id: otherProd.id },
    });
    await expect(
      promoteService.promote(novelUnit.id, {
        version: edited.version,
        workId: novelWork.id,
        autoPublish: false,
        publishWork: false,
      }),
    ).rejects.toMatchObject({ code: 'UPLOAD_STATE_CONFLICT', status: 409 });

    // 显式传 targetChapterId: null 改为新建章节转正成功（验证改字后新 size 通过 promote 核验）
    const promotedNew = await promoteService.promote(novelUnit.id, {
      version: edited.version,
      workId: novelWork.id,
      targetChapterId: null,
      autoPublish: false,
      publishWork: false,
    });
    expect(promotedNew.wordCount).toBe(10);
    expect(promotedNew.chapterId).not.toBe(existingChapter.id);

    // 单章替换未传 body.title 时保留目标章节并发重命名后的最新标题
    const replaceIdxBytes = TEXT_ENCODER.encode(
      JSON.stringify([{ type: 'text', content: '替换正文' }]),
    );
    const replaceUnit = await service.create(
      {
        requestId: 'req-novel-replace-keep-title',
        contentType: ContentType.Novel,
        workId: novelWork.id,
        targetChapterId: existingChapter.id,
        title: '旧快照标题',
        sortHint: 1,
        files: [
          {
            fileId: 'idx',
            storageName: 'index.json',
            originalName: 'index.json',
            size: replaceIdxBytes.byteLength,
            kept: true,
          },
        ],
      },
      uploader.id,
    );
    objects.set(`${stagingPrefix(replaceUnit.id)}index.json`, replaceIdxBytes);
    const sealedReplace = await service.seal(replaceUnit.id);
    await testDb.db.chapter.update({
      where: { id: existingChapter.id },
      data: { title: '序章并发改名版' },
    });
    const promotedReplace = await promoteService.promote(replaceUnit.id, {
      version: sealedReplace.version,
      workId: novelWork.id,
      autoPublish: false,
      publishWork: false,
    });
    expect(promotedReplace.chapterId).toBe(existingChapter.id);
    expect(promotedReplace.title).toBe('序章并发改名版');
    expect((await testDb.db.chapter.findUnique({ where: { id: existingChapter.id } }))?.title).toBe(
      '序章并发改名版',
    );
    await testDb.db.chapter.update({
      where: { id: existingChapter.id },
      data: { title: '序章' },
    });

    // batchPromote 前置校验 + 按顺序落库 sort_order + 仅末章上架作品
    const createReadyNovelUnit = async (reqId: string, title: string, text: string) => {
      const idxBytes = TEXT_ENCODER.encode(JSON.stringify([{ type: 'text', content: text }]));
      const u = await service.create(
        {
          requestId: reqId,
          contentType: ContentType.Novel,
          title,
          sortHint: 0,
          files: [
            {
              fileId: 'idx',
              storageName: 'index.json',
              originalName: 'index.json',
              size: idxBytes.byteLength,
              kept: true,
            },
          ],
        },
        uploader.id,
      );
      objects.set(`${stagingPrefix(u.id)}index.json`, idxBytes);
      const s = await service.seal(u.id);
      return { id: u.id, version: s.version };
    };

    const u1 = await createReadyNovelUnit('req-batch-1', '第二章', '正文二');
    const u2 = await createReadyNovelUnit('req-batch-2', '第三章', '正文三');

    // 批内重复标题前置拦截（不产生任何已转正章）
    await expect(
      promoteService.batchPromote({
        workId: novelWork.id,
        units: [
          { id: u1.id, version: u1.version, title: '重复名' },
          { id: u2.id, version: u2.version, title: '重复名' },
        ],
        autoPublish: true,
        publishWork: true,
      }),
    ).rejects.toMatchObject({ code: 'CHAPTER_TITLE_CONFLICT', status: 409 });

    const batchRes = await promoteService.batchPromote({
      workId: novelWork.id,
      units: [
        { id: u1.id, version: u1.version },
        { id: u2.id, version: u2.version },
      ],
      autoPublish: true,
      publishWork: true,
    });
    expect(batchRes.workStatus).toBe(PublishStatus.Published);
    expect(batchRes.promoted.map((item) => item.title)).toEqual(['第二章', '第三章']);

    const chapters = await testDb.db.chapter.findMany({
      where: { work_id: novelWork.id, deleted_at: null },
      orderBy: { sort_order: 'asc' },
      select: { title: true, sort_order: true },
    });
    expect(chapters.map((c) => c.title)).toEqual(['序章', '序章修订', '第二章', '第三章']);
  });

  it('discard 幂等、过期过滤与 cleanExpiredStagingUnits（24h/14d/10min 宽限与失败隔离）', async () => {
    const { service, storage, objects, warn } = createHarness();
    const uploader = await seedAdmin('gc_uploader', '清理测试员');
    const pastGrace = new Date(Date.now() - UPLOAD_LIMITS.STAGING_CLEANUP_GRACE_MS - 60_000);
    const withinGrace = new Date(Date.now() - 60_000);

    const makeUnit = async (reqId: string) =>
      service.create(
        {
          requestId: reqId,
          contentType: ContentType.Manga,
          title: reqId,
          sortHint: 0,
          files: [
            {
              fileId: 'p1',
              storageName: '000001.webp',
              originalName: '01.jpg',
              size: 64,
              kept: true,
            },
          ],
        },
        uploader.id,
      );

    const expiredUploading = await makeUnit('u-exp-uploading');
    const expiredReady = await makeUnit('u-exp-ready');
    const graceDiscarded = await makeUnit('u-grace-discarded');
    const failUnit = await makeUnit('u-fail-delete');

    for (const u of [expiredUploading, expiredReady, graceDiscarded, failUnit]) {
      objects.set(`${stagingPrefix(u.id)}000001.webp`, new Uint8Array(64));
    }

    // 立即 discard 进入 10 分钟宽限期（且重复 discard 幂等）
    await expect(service.discard(graceDiscarded.id)).resolves.toEqual({
      id: graceDiscarded.id,
      discarded: true,
    });
    await expect(service.discard(graceDiscarded.id)).resolves.toEqual({
      id: graceDiscarded.id,
      discarded: true,
    });

    // 伪造过时时间戳：expiredUploading（超过 24h+10m）、expiredReady（超过 14d+10m）、failUnit（终态且过宽限）、graceDiscarded（宽限期内）
    await testDb.db.stagingUnit.update({
      where: { id: expiredUploading.id },
      data: { expires_at: pastGrace },
    });
    await testDb.db.stagingUnit.update({
      where: { id: expiredReady.id },
      data: { status: StagingUnitStatus.Ready, expires_at: pastGrace },
    });
    await testDb.db.stagingUnit.update({
      where: { id: graceDiscarded.id },
      data: { expires_at: withinGrace },
    });
    await testDb.db.stagingUnit.update({
      where: { id: failUnit.id },
      data: { status: StagingUnitStatus.Discarded, expires_at: pastGrace },
    });

    // 未清扫前：自然过期行在 get 抛 410，在 list(status='Ready') 不可见，在 list(status='Expired') 可见
    await expect(service.get(expiredReady.id)).rejects.toMatchObject({
      code: 'STAGING_UNIT_EXPIRED',
      status: 410,
    });
    const activeReadyList = await service.list({
      page: 1,
      limit: 50,
      status: StagingUnitStatus.Ready,
    });
    expect(activeReadyList.total).toBe(0);
    const expiredList = await service.list({
      page: 1,
      limit: 50,
      status: StagingUnitStatus.Expired,
    });
    expect(expiredList.items.map((item) => item.id).toSorted()).toEqual(
      [expiredUploading.id, expiredReady.id].toSorted(),
    );
    expect(expiredList.items.every((item) => item.status === StagingUnitStatus.Expired)).toBe(true);

    // 自然过期的 Uploading/Ready 幂等重放必须归一化返回 Expired 与 uploaded: false, url: null
    const expiredUploadingReplay = await service.create(
      {
        requestId: 'u-exp-uploading',
        contentType: ContentType.Manga,
        title: 'u-exp-uploading',
        sortHint: 0,
        files: [
          {
            fileId: 'p1',
            storageName: '000001.webp',
            originalName: '01.jpg',
            size: 64,
            kept: true,
          },
        ],
      },
      uploader.id,
    );
    expect(expiredUploadingReplay.status).toBe(StagingUnitStatus.Expired);
    expect(expiredUploadingReplay.files[0]).toMatchObject({ uploaded: false, url: null });

    const expiredReadyReplay = await service.create(
      {
        requestId: 'u-exp-ready',
        contentType: ContentType.Manga,
        title: 'u-exp-ready',
        sortHint: 0,
        files: [
          {
            fileId: 'p1',
            storageName: '000001.webp',
            originalName: '01.jpg',
            size: 64,
            kept: true,
          },
        ],
      },
      uploader.id,
    );
    expect(expiredReadyReplay.status).toBe(StagingUnitStatus.Expired);
    expect(expiredReadyReplay.files[0]).toMatchObject({ uploaded: false, url: null });

    // 模拟 failUnit 删除 COS 失败，不阻断其他两条清理
    const failPrefix = stagingPrefix(failUnit.id);
    storage.deleteObjects.mockImplementation(async (keys) => {
      if (keys.some((key) => key.startsWith(failPrefix))) {
        throw new Error('simulated cos failure');
      }
      for (const key of keys) {
        objects.delete(key);
      }
    });

    const cleanedCount = await service.cleanExpiredStagingUnits();
    expect(cleanedCount).toBe(2);
    expect(warn).toHaveBeenCalledTimes(1);

    const rows = await testDb.db.stagingUnit.findMany({
      where: {
        id: { in: [expiredUploading.id, expiredReady.id, graceDiscarded.id, failUnit.id] },
      },
    });
    const byId = new Map(rows.map((row) => [row.id, row]));
    expect(byId.get(expiredUploading.id)?.status).toBe(StagingUnitStatus.Expired);
    expect(byId.get(expiredUploading.id)?.cleaned_at).not.toBeNull();
    expect(byId.get(expiredReady.id)?.status).toBe(StagingUnitStatus.Expired);
    expect(byId.get(expiredReady.id)?.cleaned_at).not.toBeNull();
    expect(byId.get(graceDiscarded.id)?.cleaned_at).toBeNull();
    expect(byId.get(failUnit.id)?.cleaned_at).toBeNull();

    // 校验已清理目录对象已删，宽限期内目录对象仍保留
    expect(objects.has(`${stagingPrefix(expiredUploading.id)}000001.webp`)).toBe(false);
    expect(objects.has(`${stagingPrefix(expiredReady.id)}000001.webp`)).toBe(false);
    expect(objects.has(`${stagingPrefix(graceDiscarded.id)}000001.webp`)).toBe(true);
  });

  it('覆盖软删作品隐藏 workTitle、小说未保留插图不阻断 get，以及并发 seal 竞态下 get 平滑返回 Ready', async () => {
    const { service, objects } = createHarness();
    const uploader = await seedAdmin('edge_uploader', '边界测试员');
    const deletedWork = await seedWork(ContentType.Manga, '待软删作品', PublishStatus.Draft);

    const mangaUnit = await service.create(
      {
        requestId: 'req-soft-delete-work',
        contentType: ContentType.Manga,
        workId: deletedWork.id,
        title: '绑定软删作品的话',
        sortHint: 0,
        files: [
          {
            fileId: 'p1',
            storageName: '000001.webp',
            originalName: '01.jpg',
            size: 64,
            kept: true,
          },
        ],
      },
      uploader.id,
    );
    objects.set(`${stagingPrefix(mangaUnit.id)}000001.webp`, new Uint8Array(64));
    await service.seal(mangaUnit.id);

    await testDb.db.work.update({
      where: { id: deletedWork.id },
      data: { deleted_at: new Date() },
    });

    const listAfterSoftDelete = await service.list({ page: 1, limit: 50 });
    expect(
      listAfterSoftDelete.items.find((item) => item.id === mangaUnit.id)?.workTitle,
    ).toBeNull();
    const detailAfterSoftDelete = await service.get(mangaUnit.id);
    expect(detailAfterSoftDelete.workTitle).toBeNull();

    // 小说插图设为 kept: false 后仍可正常打开 Ready 详情而不 400 锁死
    const idxBytes = TEXT_ENCODER.encode(
      JSON.stringify([
        { type: 'text', content: '小说正文' },
        { type: 'img', url: 'placeholder_1' },
      ]),
    );
    const novelUnit = await service.create(
      {
        requestId: 'req-novel-unkept-img',
        contentType: ContentType.Novel,
        title: '含未保留插图的小说',
        sortHint: 0,
        files: [
          {
            fileId: 'idx',
            storageName: 'index.json',
            originalName: 'index.json',
            size: idxBytes.byteLength,
            kept: true,
          },
          {
            fileId: 'img1',
            storageName: 'placeholder_1.webp',
            originalName: '1.webp',
            size: 120,
            kept: false,
          },
        ],
      },
      uploader.id,
    );
    objects.set(`${stagingPrefix(novelUnit.id)}index.json`, idxBytes);
    objects.set(`${stagingPrefix(novelUnit.id)}placeholder_1.webp`, new Uint8Array(120));
    await service.seal(novelUnit.id);

    const novelDetail = await service.get(novelUnit.id);
    expect(novelDetail.novelBlocks).toHaveLength(2);
    expect(novelDetail.novelImageUrls).toHaveProperty('placeholder_1');

    // 并发执行 seal 与 get：无论谁先推进状态，均不应触发 410 误报，最终状态收敛为 Ready
    const racingUnit = await service.create(
      {
        requestId: 'req-concurrent-seal-get',
        contentType: ContentType.Manga,
        title: '并发封板竞态测试',
        sortHint: 0,
        files: [
          {
            fileId: 'p1',
            storageName: '000001.webp',
            originalName: '01.jpg',
            size: 64,
            kept: true,
          },
        ],
      },
      uploader.id,
    );
    objects.set(`${stagingPrefix(racingUnit.id)}000001.webp`, new Uint8Array(64));

    const [sealedResult, racedDetail] = await Promise.all([
      service.seal(racingUnit.id),
      service.get(racingUnit.id),
    ]);
    expect(sealedResult.status).toBe(StagingUnitStatus.Ready);
    expect([StagingUnitStatus.Uploading, StagingUnitStatus.Ready]).toContain(racedDetail.status);
    const settledDetail = await service.get(racingUnit.id);
    expect(settledDetail.status).toBe(StagingUnitStatus.Ready);
    expect(settledDetail.files[0]?.previewUrl).not.toBeNull();
  });

  it('支持就绪态漫画暂存单元原地补页（预签、核验、原子追加与转正重排），并拦截小说、脏版本与缺失对象', async () => {
    const { service, promoteService, objects } = createHarness();
    const uploader = await seedAdmin('append_uploader', '补页测试员');
    const mangaWork = await seedWork(ContentType.Manga, '补页漫画', PublishStatus.Draft);

    const created = await service.create(
      {
        requestId: 'req-append-manga',
        contentType: ContentType.Manga,
        title: '补页第一话',
        sortHint: 0,
        files: [
          {
            fileId: 'p1',
            storageName: '000001.webp',
            originalName: '001.jpg',
            size: 120,
            kept: true,
          },
        ],
      },
      uploader.id,
    );
    const prefix = stagingPrefix(created.id);
    objects.set(`${prefix}000001.webp`, new Uint8Array(120));
    const sealed = await service.seal(created.id);

    const presigned = await service.presignAppendFiles(created.id, {
      version: sealed.version,
      files: [
        { ext: 'webp', size: 80 },
        { ext: 'png', size: 64 },
      ],
    });
    expect(presigned.files).toHaveLength(2);
    expect(presigned.files.every((slot) => slot.url !== null && !slot.uploaded)).toBe(true);

    const firstSlot = presigned.files[0];
    const secondSlot = presigned.files[1];
    expect(firstSlot).toBeDefined();
    expect(secondSlot).toBeDefined();
    if (!firstSlot || !secondSlot) {
      return;
    }

    // 未上传对象直接 commit -> 400 UPLOAD_PRODUCT_INVALID
    await expect(
      service.commitAppendFiles(created.id, {
        version: sealed.version,
        files: [
          {
            fileId: firstSlot.fileId,
            storageName: firstSlot.storageName,
            originalName: '002.jpg',
            size: 80,
            kept: true,
          },
        ],
      }),
    ).rejects.toMatchObject({ code: 'UPLOAD_PRODUCT_INVALID' });

    objects.set(`${prefix}${firstSlot.storageName}`, new Uint8Array(80));
    objects.set(`${prefix}${secondSlot.storageName}`, new Uint8Array(64));

    const committed = await service.commitAppendFiles(created.id, {
      version: sealed.version,
      files: [
        {
          fileId: firstSlot.fileId,
          storageName: firstSlot.storageName,
          originalName: '002.jpg',
          size: 80,
          width: 1200,
          height: 1700,
          kept: true,
        },
        {
          fileId: secondSlot.fileId,
          storageName: secondSlot.storageName,
          originalName: '999-promo.png',
          size: 64,
          kept: true,
          flaggedReason: '疑似招募/推广尾页',
        },
      ],
    });
    expect(committed.version).toBe(sealed.version + 1);
    expect(committed.pageCount).toBe(3);
    expect(committed.appendedFiles).toHaveLength(2);
    expect(committed.appendedFiles[0]?.previewUrl).not.toBeNull();

    // 过期版本拦截 409
    await expect(
      service.presignAppendFiles(created.id, {
        version: sealed.version,
        files: [{ ext: 'webp', size: 32 }],
      }),
    ).rejects.toMatchObject({ code: 'UPLOAD_STATE_CONFLICT' });

    // 转正后连续编号至 ExtractManga/000001..000003
    const promoted = await promoteService.promote(created.id, {
      version: committed.version,
      workId: mangaWork.id,
      autoPublish: false,
      publishWork: false,
    });
    expect(promoted.pageCount).toBe(3);
    const chapter = await testDb.db.chapter.findUnique({
      where: { id: promoted.chapterId },
      include: { product: true },
    });
    expect(objects.has(`${chapter?.product?.key ?? ''}000001.webp`)).toBe(true);
    expect(objects.has(`${chapter?.product?.key ?? ''}000002.webp`)).toBe(true);
    expect(objects.has(`${chapter?.product?.key ?? ''}000003.png`)).toBe(true);

    // 小说单元拒绝原地补页
    const idxBytes = TEXT_ENCODER.encode(JSON.stringify([{ type: 'text', content: '正文' }]));
    const novelUnit = await service.create(
      {
        requestId: 'req-append-novel-reject',
        contentType: ContentType.Novel,
        title: '小说拒绝补页',
        sortHint: 0,
        files: [
          {
            fileId: 'idx',
            storageName: 'index.json',
            originalName: 'index.json',
            size: idxBytes.byteLength,
            kept: true,
          },
        ],
      },
      uploader.id,
    );
    objects.set(`${stagingPrefix(novelUnit.id)}index.json`, idxBytes);
    const sealedNovel = await service.seal(novelUnit.id);
    await expect(
      service.presignAppendFiles(novelUnit.id, {
        version: sealedNovel.version,
        files: [{ ext: 'webp', size: 64 }],
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });
});
