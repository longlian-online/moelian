import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppLoggerService } from '#infra/observability/logger.service.ts';
import { CdnUrlSigner } from '#infra/storage/cdn-url-signer.ts';
import { ObjectStorageService } from '#infra/storage/object-storage.service.ts';
import {
  IMAGE_DELIVERY_STYLE_ACCESS,
  isPublicUnauthenticatedImageKey,
} from '#modules/resources/image-delivery-style.helper.ts';
import type { ImageDeliveryStyle } from '#modules/resources/image-delivery-style.helper.ts';
import { ResourceUrlService } from '#modules/resources/resource-url.service.ts';
import { ResourcesService } from '#modules/resources/resources.service.ts';
import { AdminResourceUploadType } from '@moelian/contracts/common';
import { ContentType, ResourceStatus, ResourceType } from '@moelian/db';

import { expectSignedCdnUrl } from '../../helpers/cdn-assertions.ts';
import { createFakeOrchestrator, createFakeStorage } from '../../helpers/fake-storage.ts';
import { createPgliteTestDb } from '../../helpers/pglite-db.ts';
import type { PgliteTestDb } from '../../helpers/pglite-db.ts';

const COVER_WEBP_KEY_PATTERN = /^Cover\/.+\.webp$/;

describe('ResourceUrlService & ResourcesService', () => {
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

  it('ResourceUrlService 返回可空公开 URL，并过滤 0 字节对象解析目录 URL 列表与 stem 映射', async () => {
    const storage = createFakeStorage();
    storage.listDirectoryObjects
      .mockResolvedValueOnce([
        { key: 'ExtractManga/w1/c1/000001.webp', size: 512 },
        { key: 'ExtractManga/w1/c1/empty.webp', size: 0 },
        { key: 'ExtractManga/w1/c1/000002.webp', size: 1024 },
      ])
      .mockResolvedValueOnce([
        { key: 'ExtractNovel/n1/index.json', size: 256 },
        { key: 'ExtractNovel/n1/placeholder_1.webp', size: 512 },
        { key: 'ExtractNovel/n1/empty.webp', size: 0 },
      ]);
    const urlService = new ResourceUrlService(storage);

    expect(urlService.resolveOptionalUrl(null)).toBeNull();
    expect(urlService.resolveOptionalUrl(undefined)).toBeNull();
    expect(urlService.resolveOptionalUrl({ key: 'Cover/abc.webp' })).toBe(
      'https://cdn.example.com/Cover/abc.webp',
    );

    await expect(urlService.getDirAllObjectEntries('ExtractManga/w1/c1/')).resolves.toEqual([
      {
        storageName: '000001.webp',
        url: 'https://cdn.example.com/ExtractManga/w1/c1/000001.webp',
        size: 512,
      },
      {
        storageName: '000002.webp',
        url: 'https://cdn.example.com/ExtractManga/w1/c1/000002.webp',
        size: 1024,
      },
    ]);
    await expect(urlService.getDirAllObjectUrlMap('ExtractNovel/n1/')).resolves.toEqual([
      { key: 'index', url: 'https://cdn.example.com/ExtractNovel/n1/index.json' },
      {
        key: 'placeholder_1',
        url: 'https://cdn.example.com/ExtractNovel/n1/placeholder_1.webp',
      },
    ]);
  });

  it('ResourceUrlService 在 CDN 开启时区分 Tier 1 公开封面与 Tier 2 强鉴权并跳过动图/非图片小说样式', async () => {
    const storage = createFakeStorage();
    storage.listDirectoryObjects
      .mockResolvedValueOnce([{ key: 'ExtractManga/w1/c1/000001.webp', size: 512 }])
      .mockResolvedValueOnce([
        { key: 'ExtractNovel/n1/index.json', size: 120 },
        { key: 'ExtractNovel/n1/placeholder_1.webp', size: 512 },
        { key: 'ExtractNovel/n1/placeholder_2.gif', size: 1024 },
      ]);
    const signer = new CdnUrlSigner({
      enabled: true,
      urlPrefix: 'https://storage.moelian.longlian.online',
      authKey: 'unit-test-secret',
      authTtlSeconds: 14_400,
      urlReusePercent: 50,
    });
    const urlService = new ResourceUrlService(storage, signer);

    const styleEntries = Object.entries(IMAGE_DELIVERY_STYLE_ACCESS) as Array<
      [ImageDeliveryStyle, 'public' | 'signed']
    >;
    const publicStyles = styleEntries
      .filter(([, access]) => access === 'public')
      .map(([style]) => style);
    const signedStyles = styleEntries
      .filter(([, access]) => access === 'signed')
      .map(([style]) => style);

    expect(publicStyles).toHaveLength(5);
    expect(signedStyles).toHaveLength(5);
    for (const style of publicStyles) {
      expect(urlService.resolveOptionalUrl({ key: 'Cover/a.webp' }, style)).toBe(
        `https://storage.moelian.longlian.online/Cover/a.webp!${style}`,
      );
    }
    for (const style of signedStyles) {
      expectSignedCdnUrl(
        urlService.resolveOptionalUrl({ key: 'Cover/a.webp' }, style),
        `/Cover/a.webp!${style}`,
      );
    }

    expect(urlService.resolveOptionalUrl(null, 'cover_share')).toBeNull();
    expectSignedCdnUrl(urlService.resolveOptionalUrl({ key: 'Cover/a.webp' }), '/Cover/a.webp');
    expectSignedCdnUrl(
      urlService.resolveOptionalUrl({ key: 'Avatar/u1.webp' }, 'cover_sm'),
      '/Avatar/u1.webp!cover_sm',
    );
    expectSignedCdnUrl(
      urlService.resolveOptionalUrl({ key: 'ExtractManga/w1/c1/000001.webp' }, 'cover_sm'),
      '/ExtractManga/w1/c1/000001.webp!cover_sm',
    );
    expect(isPublicUnauthenticatedImageKey('Cover/a.webp')).toBe(true);
    expect(isPublicUnauthenticatedImageKey('Cover/../ExtractManga/w1/000001.webp')).toBe(false);
    expect(isPublicUnauthenticatedImageKey('/Cover/a.webp')).toBe(false);
    expect(isPublicUnauthenticatedImageKey('Cover/a.webp?x=1')).toBe(false);
    expect(isPublicUnauthenticatedImageKey('Cover/a\\b.webp')).toBe(false);
    expect(() => urlService.resolveUrl('Cover/../ExtractManga/w1/000001.webp', 'cover_sm')).toThrow(
      '非法存储对象键',
    );

    // NestJS DI 强校验 CdnUrlSigner 必供，漏导时启动即抛错，防止静默退回裸 COS
    await expect(
      Test.createTestingModule({
        providers: [{ provide: ObjectStorageService, useValue: storage }, ResourceUrlService],
      }).compile(),
    ).rejects.toThrow('CdnUrlSigner');

    const mangaEntries = await urlService.getDirAllObjectEntries('ExtractManga/w1/c1/', {
      thumbnailStyle: 'manga_thumb',
    });
    expect(mangaEntries).toHaveLength(1);
    expectSignedCdnUrl(mangaEntries[0]?.url, '/ExtractManga/w1/c1/000001.webp');
    expectSignedCdnUrl(
      mangaEntries[0]?.thumbnailUrl,
      '/ExtractManga/w1/c1/000001.webp!manga_thumb',
    );

    const novelEntries = await urlService.getDirAllObjectUrlMap('ExtractNovel/n1/', {
      style: 'novel_img',
    });
    const byKey = new Map(novelEntries.map((entry) => [entry.key, entry.url]));
    expectSignedCdnUrl(byKey.get('placeholder_1'), '/ExtractNovel/n1/placeholder_1.webp!novel_img');
    expectSignedCdnUrl(byKey.get('placeholder_2'), '/ExtractNovel/n1/placeholder_2.gif');
    expectSignedCdnUrl(byKey.get('index'), '/ExtractNovel/n1/index.json');
  });

  it('创建资源记录落库 BigInt 大小与 Pending 状态，原子校验激活/交换/释放边界', async () => {
    const storage = createFakeStorage({
      getPresignedUploadUrl: vi
        .fn<(key: string) => Promise<string>>()
        .mockResolvedValue('https://cos.example.com/signed-put'),
    });
    const orchestrator = createFakeOrchestrator();
    const logger = {
      info: vi.fn<() => void>(),
      warn: vi.fn<() => void>(),
    };

    const service = new ResourcesService(
      testDb.db,
      storage,
      orchestrator,
      logger as unknown as AppLoggerService,
      new ResourceUrlService(storage),
    );

    const cover1 = await service.create({
      type: AdminResourceUploadType.Cover,
      ext: 'webp',
      size: 4096,
    });
    expect(cover1.url).toBe('https://cos.example.com/signed-put');
    expect(storage.getPresignedUploadUrl).toHaveBeenCalledWith(
      expect.stringMatching(COVER_WEBP_KEY_PATTERN),
    );

    const stored = await testDb.db.resource.findUnique({ where: { id: cover1.id } });
    expect(stored).toMatchObject({
      type: ResourceType.Cover,
      size: 4096n,
      status: ResourceStatus.Pending,
    });

    const avatar1 = await service.create({
      type: AdminResourceUploadType.Avatar,
      ext: 'png',
      size: 1024,
    });

    await expect(
      testDb.db.$transaction((tx) => service.activateInTx(avatar1.id, ResourceType.Cover, tx)),
    ).rejects.toMatchObject({ code: 'RESOURCE_INVALID', status: 400 });

    await testDb.db.$transaction((tx) => service.activateInTx(cover1.id, ResourceType.Cover, tx));
    expect((await testDb.db.resource.findUnique({ where: { id: cover1.id } }))?.status).toBe(
      ResourceStatus.Active,
    );

    await expect(
      testDb.db.$transaction((tx) => service.activateInTx(cover1.id, ResourceType.Cover, tx)),
    ).rejects.toMatchObject({ code: 'RESOURCE_INVALID', status: 400 });

    const cover2 = await service.create({
      type: AdminResourceUploadType.Cover,
      ext: 'jpg',
      size: 2048,
    });
    await testDb.db.$transaction((tx) =>
      service.swapResourceInTx(cover2.id, cover1.id, ResourceType.Cover, tx),
    );
    expect((await testDb.db.resource.findUnique({ where: { id: cover1.id } }))?.status).toBe(
      ResourceStatus.Pending,
    );
    expect((await testDb.db.resource.findUnique({ where: { id: cover2.id } }))?.status).toBe(
      ResourceStatus.Active,
    );

    const candidateId = await service.createProductCandidate(
      ContentType.Manga,
      'ExtractManga/b1/ch-1/',
      8192,
    );
    await testDb.db.$transaction((tx) =>
      service.validateAndActivateProductCandidateInTx(
        candidateId,
        'ExtractManga/b1/ch-1/',
        8192,
        tx,
        {
          mangaPagesMeta: { '000001.webp': { width: 1200, height: 1700 } },
        },
      ),
    );
    expect((await testDb.db.resource.findUnique({ where: { id: candidateId } }))?.status).toBe(
      ResourceStatus.Active,
    );
    await expect(service.requireActive(null)).rejects.toMatchObject({ code: 'RESOURCE_NOT_READY' });
    const loadedActive = await service.requireActiveWithMangaMeta(candidateId);
    expect(loadedActive.mangaMeta?.pages_meta).toEqual({
      '000001.webp': { width: 1200, height: 1700 },
    });

    storage.getPresignedUploadUrl.mockResolvedValueOnce('');
    await expect(
      service.create({ type: AdminResourceUploadType.Cover, ext: 'webp', size: 128 }),
    ).rejects.toThrow('获取预签名上传链接失败');
  });

  it('清理任务二次核对引用，保留重新绑定的标签封面和未过宽限期的资源', async () => {
    const { db } = testDb;
    const storage = createFakeStorage();
    const service = new ResourcesService(
      db,
      storage,
      createFakeOrchestrator(),
      { info: vi.fn<() => void>(), warn: vi.fn<() => void>() } as unknown as AppLoggerService,
      new ResourceUrlService(storage),
    );
    const start = Date.now();
    const run = (minutes: number) =>
      service.cleanExpiredResources(new Date(start + minutes * 60000));
    const create = (key: string) =>
      db.resource.create({
        data: {
          key,
          status: 'Active',
          size: 10,
          type: 'Cover',
          updated_at: new Date(start - 3600000),
        },
      });
    const referenced = await create('Cover/restored.webp');
    const unused = await create('Cover/old.webp');
    expect(await run(0)).toBe(0);
    expect(await db.resource.findUniqueOrThrow({ where: { id: unused.id } })).toMatchObject({
      status: 'Deprecated',
    });
    await db.tag.create({ data: { name: '回收测试', cover_id: referenced.id } });
    expect(await run(29)).toBe(0);
    expect(await run(31)).toBe(1);
    expect(storage.deleteObject).toHaveBeenCalledExactlyOnceWith(unused.key);
    expect(await db.resource.findUnique({ where: { id: referenced.id } })).not.toBeNull();
  });

  it('历史回收只删除独立章节目录，跳过父目录、嵌套资源和头像', async () => {
    const storage = createFakeStorage();
    const orchestrator = createFakeOrchestrator();
    const service = new ResourcesService(
      testDb.db,
      storage,
      orchestrator,
      { info: vi.fn<() => void>(), warn: vi.fn<() => void>() } as unknown as AppLoggerService,
      new ResourceUrlService(storage),
    );
    const base = {
      status: ResourceStatus.Active,
      size: 10,
      updated_at: new Date(Date.now() - 3600000),
    };
    const root = 'ExtractManga/work-1/';
    const shared = root + 'shared/';
    const unused = root + 'unused/';
    await testDb.db.resource.createMany({
      data: [
        ...[root, shared, shared + 'nested/', unused].map((key) => ({
          status: base.status,
          size: base.size,
          updated_at: base.updated_at,
          key,
          type: ResourceType.ExtractManga,
        })),
        { ...base, key: 'Avatar/user.webp', type: ResourceType.Avatar },
      ],
    });
    expect(await service.cleanExpiredResources(new Date())).toBe(0);
    expect(await service.cleanExpiredResources(new Date(Date.now() + 3600000))).toBe(1);
    expect(orchestrator.deletePrefix).toHaveBeenCalledExactlyOnceWith(unused);
    expect(storage.deleteObject).not.toHaveBeenCalled();
  });

  it('过期资源清理按类型分派单文件与编排器目录删除，单条失败不阻断后续资源且保留未过期记录', async () => {
    const expiredAt = new Date(Date.now() - 60 * 60 * 1000);
    const recentAt = new Date();

    const itemA = await testDb.db.resource.create({
      data: {
        type: ResourceType.Cover,
        key: 'Cover/a.png',
        size: 100n,
        status: ResourceStatus.Pending,
        updated_at: expiredAt,
      },
    });
    const itemRecent = await testDb.db.resource.create({
      data: {
        type: ResourceType.Cover,
        key: 'Cover/recent.png',
        size: 100n,
        status: ResourceStatus.Pending,
        updated_at: recentAt,
      },
    });
    const itemC = await testDb.db.resource.create({
      data: {
        type: ResourceType.Cover,
        key: 'Cover/c.png',
        size: 100n,
        status: ResourceStatus.Pending,
        updated_at: expiredAt,
      },
    });
    const itemExtract = await testDb.db.resource.create({
      data: {
        type: ResourceType.ExtractManga,
        key: 'ExtractManga/b1/ch-1/',
        size: 2048n,
        status: ResourceStatus.Pending,
        updated_at: expiredAt,
      },
    });

    const storage = createFakeStorage({
      deleteObject: vi.fn<(key: string) => Promise<void>>(async (key) => {
        if (key === 'Cover/a.png') {
          throw new Error('cos timeout');
        }
      }),
    });
    const orchestrator = createFakeOrchestrator();
    const logger = {
      info: vi.fn<() => void>(),
      warn: vi.fn<() => void>(),
    };

    const service = new ResourcesService(
      testDb.db,
      storage,
      orchestrator,
      logger as unknown as AppLoggerService,
      new ResourceUrlService(storage),
    );

    const runAt = new Date();
    const cleaned = await service.cleanExpiredResources(runAt);
    expect(cleaned).toBe(2);
    // 相同 runAt 重复执行幂等，不重复删除已处理项
    await expect(service.cleanExpiredResources(runAt)).resolves.toBe(0);
    expect(storage.deleteObject).toHaveBeenCalledTimes(2);
    expect(storage.deleteObject).toHaveBeenCalledWith('Cover/a.png');
    expect(storage.deleteObject).toHaveBeenCalledWith('Cover/c.png');
    expect(orchestrator.deletePrefix).toHaveBeenCalledTimes(1);
    expect(orchestrator.deletePrefix).toHaveBeenCalledWith('ExtractManga/b1/ch-1/');
    expect(logger.warn).toHaveBeenCalledTimes(1);

    const remainingA = await testDb.db.resource.findUnique({ where: { id: itemA.id } });
    const remainingRecent = await testDb.db.resource.findUnique({ where: { id: itemRecent.id } });
    const remainingC = await testDb.db.resource.findUnique({ where: { id: itemC.id } });
    const remainingExtract = await testDb.db.resource.findUnique({ where: { id: itemExtract.id } });
    expect(remainingA?.cleanup_claimed_at).not.toBeNull();
    expect(remainingRecent?.cleanup_claimed_at).toBeNull();
    expect(remainingC).toBeNull();
    expect(remainingExtract).toBeNull();
  });

  it('cleanExpiredResources 历史 runAt 仅收窄 cutoff，COS 失败抢占仍写入当前时刻以保持退避窗口', async () => {
    const veryOldAt = new Date('2026-10-01T00:00:00.000Z');
    const newerPendingAt = new Date('2026-10-02T00:00:00.000Z');
    const historicalRunAt = new Date('2026-10-01T01:00:00.000Z');

    const failItem = await testDb.db.resource.create({
      data: {
        type: ResourceType.Cover,
        key: 'Cover/fail-historical.png',
        size: 512n,
        status: ResourceStatus.Pending,
        updated_at: veryOldAt,
      },
    });
    const okItem = await testDb.db.resource.create({
      data: {
        type: ResourceType.Cover,
        key: 'Cover/ok-historical.png',
        size: 512n,
        status: ResourceStatus.Pending,
        updated_at: veryOldAt,
      },
    });
    const untouchedItem = await testDb.db.resource.create({
      data: {
        type: ResourceType.Cover,
        key: 'Cover/newer-than-cutoff.png',
        size: 512n,
        status: ResourceStatus.Pending,
        updated_at: newerPendingAt,
      },
    });

    const storage = createFakeStorage({
      deleteObject: vi.fn<(key: string) => Promise<void>>(async (key) => {
        if (key === 'Cover/fail-historical.png') {
          throw new Error('cos failed');
        }
      }),
    });
    const service = new ResourcesService(
      testDb.db,
      storage,
      createFakeOrchestrator(),
      {
        info: vi.fn<() => void>(),
        warn: vi.fn<() => void>(),
      } as unknown as AppLoggerService,
      new ResourceUrlService(storage),
    );

    const beforeCall = Date.now();
    await expect(service.cleanExpiredResources(historicalRunAt)).resolves.toBe(1);
    await expect(service.cleanExpiredResources(historicalRunAt)).resolves.toBe(0);

    expect(await testDb.db.resource.findUnique({ where: { id: okItem.id } })).toBeNull();
    expect(await testDb.db.resource.findUnique({ where: { id: untouchedItem.id } })).not.toBeNull();

    const failedRow = await testDb.db.resource.findUnique({ where: { id: failItem.id } });
    expect(failedRow?.cleanup_claimed_at?.getTime()).toBeGreaterThanOrEqual(beforeCall - 1000);
    expect(failedRow?.updated_at.getTime()).toBeGreaterThanOrEqual(beforeCall - 1000);

    // 传入未来 runAt 且 COS 失败时，抢占时间戳不早于 runAt，保证同未来 runAt 重跑幂等不立即重复删除
    const futureRunAt = new Date(Date.now() + 2 * 60 * 60 * 1000);
    const futureCallsBefore = vi.mocked(storage.deleteObject).mock.calls.length;
    await expect(service.cleanExpiredResources(futureRunAt)).resolves.toBe(1);
    const futureCallsAfterFirst = vi.mocked(storage.deleteObject).mock.calls.length;
    await expect(service.cleanExpiredResources(futureRunAt)).resolves.toBe(0);
    expect(vi.mocked(storage.deleteObject).mock.calls.length).toBe(futureCallsAfterFirst);
    expect(futureCallsAfterFirst).toBeGreaterThan(futureCallsBefore);
  });

  it('verify 核验单图存在与尺寸、续租 Pending、幂等放行 Active 并拦截清理中/缺失/目录资源', async () => {
    const oldUpdatedAt = new Date(Date.now() - 20 * 60 * 1000);
    const pendingCover = await testDb.db.resource.create({
      data: {
        type: ResourceType.Cover,
        key: 'Cover/pending.webp',
        size: 2048n,
        status: ResourceStatus.Pending,
        updated_at: oldUpdatedAt,
      },
    });
    const activeAvatar = await testDb.db.resource.create({
      data: {
        type: ResourceType.Avatar,
        key: 'Avatar/active.webp',
        size: 1024n,
        status: ResourceStatus.Active,
      },
    });
    const claimedCover = await testDb.db.resource.create({
      data: {
        type: ResourceType.Cover,
        key: 'Cover/claimed.webp',
        size: 512n,
        status: ResourceStatus.Pending,
        cleanup_claimed_at: new Date(),
      },
    });
    const mangaDir = await testDb.db.resource.create({
      data: {
        type: ResourceType.ExtractManga,
        key: 'ExtractManga/u1/v1/',
        size: 4096n,
        status: ResourceStatus.Active,
      },
    });

    const storage = createFakeStorage();
    const orchestrator = createFakeOrchestrator();
    const logger = {
      info: vi.fn<() => void>(),
      warn: vi.fn<() => void>(),
    };
    const service = new ResourcesService(
      testDb.db,
      storage,
      orchestrator,
      logger as unknown as AppLoggerService,
      new ResourceUrlService(storage),
    );

    orchestrator.verifySingleAsset.mockResolvedValueOnce({
      ok: true,
      key: pendingCover.key,
      size: 2048,
    });
    const verifiedPending = await service.verify(pendingCover.id);
    expect(verifiedPending).toEqual({
      id: pendingCover.id,
      url: 'https://cdn.example.com/Cover/pending.webp',
      verified: true,
    });
    expect(orchestrator.verifySingleAsset).toHaveBeenCalledWith('Cover/pending.webp', 2048);
    const refreshed = await testDb.db.resource.findUnique({ where: { id: pendingCover.id } });
    expect(refreshed?.updated_at.getTime()).toBeGreaterThan(oldUpdatedAt.getTime());

    orchestrator.verifySingleAsset.mockResolvedValueOnce({
      ok: true,
      key: activeAvatar.key,
      size: 1024,
    });
    await expect(service.verify(activeAvatar.id)).resolves.toEqual({
      id: activeAvatar.id,
      url: 'https://cdn.example.com/Avatar/active.webp',
      verified: true,
    });

    orchestrator.verifySingleAsset.mockResolvedValueOnce({
      ok: false,
      reason: 'missing',
      key: pendingCover.key,
      expectedSize: 2048,
      actualSize: null,
    });
    await expect(service.verify(pendingCover.id)).rejects.toMatchObject({
      code: 'RESOURCE_NOT_UPLOADED',
      status: 400,
    });

    orchestrator.verifySingleAsset.mockResolvedValueOnce({
      ok: false,
      reason: 'size_mismatch',
      key: pendingCover.key,
      expectedSize: 2048,
      actualSize: 1000,
    });
    await expect(service.verify(pendingCover.id)).rejects.toMatchObject({
      code: 'RESOURCE_NOT_UPLOADED',
      status: 400,
    });

    await expect(service.verify(claimedCover.id)).rejects.toMatchObject({
      code: 'RESOURCE_NOT_UPLOADED',
      status: 400,
    });

    await expect(service.verify(mangaDir.id)).rejects.toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
    });
    await expect(service.verify(999_999)).rejects.toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
    });

    const signedService = new ResourcesService(
      testDb.db,
      storage,
      orchestrator,
      logger as unknown as AppLoggerService,
      new ResourceUrlService(
        storage,
        new CdnUrlSigner({
          enabled: true,
          urlPrefix: 'https://storage.moelian.longlian.online',
          authKey: 'verify-secret',
          authTtlSeconds: 14_400,
          urlReusePercent: 50,
        }),
      ),
    );
    orchestrator.verifySingleAsset.mockResolvedValueOnce({
      ok: true,
      key: pendingCover.key,
      size: 2048,
    });
    const verifiedCover = await signedService.verify(pendingCover.id);
    expect(verifiedCover.url).toBe(
      'https://storage.moelian.longlian.online/Cover/pending.webp!cover_md',
    );

    orchestrator.verifySingleAsset.mockResolvedValueOnce({
      ok: true,
      key: activeAvatar.key,
      size: 1024,
    });
    const signedAvatar = await signedService.verify(activeAvatar.id);
    expectSignedCdnUrl(signedAvatar.url, '/Avatar/active.webp!avatar_lg');
  });
});
