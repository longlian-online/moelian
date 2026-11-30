import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { AdminUploadBatchCreateBodySchema } from '@moelian/contracts/admin';
import { createPrismaClient, Role, Status } from '@moelian/db';
import type { DbClient } from '@moelian/db';

import { ChaptersRepository } from '../../src/modules/chapters/chapters.repository.ts';
import { ResourcesRepository } from '../../src/modules/resources/resources.repository.ts';
import { UploadsRepository } from '../../src/modules/uploads/uploads.repository.ts';

const TEST_DB_URL = process.env.API_TEST_DATABASE_URL?.trim();
const ALLOWED_TEST_DB_NAME = 'moelian_api_test';

const assertIsolatedTestDb = (connectionString: string): void => {
  const parsed = new URL(connectionString);
  const dbName = parsed.pathname.startsWith('/') ? parsed.pathname.slice(1) : parsed.pathname;
  if (dbName !== ALLOWED_TEST_DB_NAME) {
    throw new Error(
      `拒绝连接非隔离测试库 ${dbName}，API_TEST_DATABASE_URL 必须指向 ${ALLOWED_TEST_DB_NAME}`,
    );
  }
};

describe.runIf(Boolean(TEST_DB_URL))('PostgreSQL 17 集成测试：上传批次并发锁与事务', () => {
  let db: DbClient;
  let uploadsRepo: UploadsRepository;
  let chaptersRepo: ChaptersRepository;
  let resourcesRepo: ResourcesRepository;
  let workId: number;
  let ownerId: number;

  beforeAll(async () => {
    const dbUrl = TEST_DB_URL ?? '';
    assertIsolatedTestDb(dbUrl);
    db = createPrismaClient({ connectionString: dbUrl });
    await db.$connect();
    uploadsRepo = new UploadsRepository(db);
    chaptersRepo = new ChaptersRepository(db);
    resourcesRepo = new ResourcesRepository(db);
  });

  afterAll(async () => {
    await db.$disconnect();
  });

  beforeEach(async () => {
    await db.uploadBatchChapter.deleteMany();
    await db.uploadBatch.deleteMany();
    await db.chapter.deleteMany();
    await db.work.deleteMany();
    await db.resource.deleteMany();
    await db.refreshSession.deleteMany();
    await db.user.deleteMany();

    const owner = await db.user.create({
      data: {
        username: 'upload_super_admin',
        nickname: '测试超管',
        password: 'unused-hash-placeholder',
        role: Role.SuperAdmin,
        status: Status.Enable,
      },
    });
    ownerId = owner.id;

    const work = await db.work.create({
      data: {
        biz_no: randomUUID(),
        title: '上传并发测试作品',
        author: '测试作者',
        description: '测试简介',
        content_type: 'Manga',
        length_type: 'Short',
      },
    });
    workId = work.id;
  });

  const buildRequest = (requestId: string, titles: ReadonlyArray<string> = ['第一话', '第二话']) =>
    AdminUploadBatchCreateBodySchema.parse({
      requestId,
      workId,
      contentType: 'Manga',
      chapters: titles.map((title, index) => ({
        clientId: `c${index}`,
        title,
        files: [{ name: '000001.webp', size: 123 }],
      })),
    });

  it('同一 requestId 幂等复用批次，不同清单抛 REQUEST_ID_CONFLICT', async () => {
    const payload = buildRequest('req-idem');
    const first = await uploadsRepo.createBatch(payload, ownerId);
    const second = await uploadsRepo.createBatch(payload, ownerId);
    expect(second).toEqual(first);
    expect(await db.uploadBatch.count()).toBe(1);

    await expect(
      uploadsRepo.createBatch(buildRequest('req-idem', ['不同标题']), ownerId),
    ).rejects.toMatchObject({ code: 'REQUEST_ID_CONFLICT' });
  });

  it('两个并发批次通过 Work FOR UPDATE 互不抢占预留章节号与排序', async () => {
    const [batchA, batchB] = await Promise.all([
      uploadsRepo.createBatch(buildRequest('req-a', ['A']), ownerId),
      uploadsRepo.createBatch(buildRequest('req-b', ['B']), ownerId),
    ]);

    const recordA = await uploadsRepo.getBatch(batchA.id);
    const recordB = await uploadsRepo.getBatch(batchB.id);
    const nos = [recordA?.chapters[0]?.no, recordB?.chapters[0]?.no].toSorted(
      (left, right) => (left ?? -1) - (right ?? -1),
    );
    expect(nos).toEqual([1, 2]);
  });

  it('章节改名不能占用上传批次预留标题，取消批次后立即释放', async () => {
    const existing = await db.chapter.create({
      data: {
        biz_no: randomUUID(),
        work_id: workId,
        content_type: 'Manga',
        no: 1,
        priority: 10,
        title: '旧标题',
      },
    });

    await uploadsRepo.createBatch(buildRequest('req-rename', ['预留标题']), ownerId);

    await expect(
      chaptersRepo.updateWithWorkLock({ id: existing.id, priority: 20, title: '预留标题' }),
    ).rejects.toMatchObject({ code: 'CHAPTER_UPLOADING' });

    await uploadsRepo.cancelBatch(workId, 'req-rename', ownerId);

    await chaptersRepo.updateWithWorkLock({ id: existing.id, priority: 20, title: '预留标题' });
    const updated = await db.chapter.findUnique({ where: { id: existing.id } });
    expect(updated?.title).toBe('预留标题');
    expect(updated?.priority).toBe(20);
  });

  it('同一章节并发重复确认只创建一个正式章节与一条启用资源并完结批次', async () => {
    const batch = await uploadsRepo.createBatch(buildRequest('req-complete', ['一']), ownerId);
    const candidate = await uploadsRepo.createProductCandidate(
      'Manga',
      `ExtractManga/${batch.id}/c0-final/`,
      123,
    );

    const [id1, id2] = await Promise.all([
      uploadsRepo.completeChapter(batch.id, 'c0', ownerId, candidate),
      uploadsRepo.completeChapter(batch.id, 'c0', ownerId, candidate),
    ]);

    expect(id1).toBe(id2);
    expect(await db.chapter.count()).toBe(1);
    expect(await db.resource.count({ where: { status: 'Enable' } })).toBe(1);
    expect((await uploadsRepo.getBatch(batch.id))?.status).toBe('Completed');
  });

  it('替换章节时若目标内容已并发变更则回滚，合法替换时保留最新章节标题并禁用旧资源', async () => {
    const first = await uploadsRepo.createBatch(buildRequest('req-first', ['原标题']), ownerId);
    const oldCandidate = await uploadsRepo.createProductCandidate(
      'Manga',
      `ExtractManga/${first.id}/c0-old/`,
      123,
    );
    const chapterId = await uploadsRepo.completeChapter(first.id, 'c0', ownerId, oldCandidate);

    // 1. 替换期间目标 product_id 变更 -> UPLOAD_STATE_CONFLICT
    const stalePayload = buildRequest('req-replace-stale', ['原标题']);
    const staleChapter = stalePayload.chapters[0];
    if (!staleChapter) throw new Error('missing chapter');
    staleChapter.chapterId = chapterId;
    const staleBatch = await uploadsRepo.createBatch(stalePayload, ownerId);
    const staleCandidate = await uploadsRepo.createProductCandidate(
      'Manga',
      `ExtractManga/${staleBatch.id}/c0-stale/`,
      123,
    );

    const concurrentResource = await db.resource.create({
      data: {
        type: 'ExtractManga',
        name: 'newer',
        key: 'ExtractManga/newer/',
        ext: '',
        size: 1,
        status: 'Enable',
      },
    });
    await db.chapter.update({
      where: { id: chapterId },
      data: { product_id: concurrentResource.id },
    });

    await expect(
      uploadsRepo.completeChapter(staleBatch.id, 'c0', ownerId, staleCandidate),
    ).rejects.toMatchObject({ code: 'UPLOAD_STATE_CONFLICT' });
    await uploadsRepo.cancelBatch(workId, 'req-replace-stale', ownerId);

    // 2. 合法替换：即使替换期间章节标题被修改，也保留新标题并禁用旧资源
    const validPayload = buildRequest('req-replace-valid', ['原标题']);
    const validChapter = validPayload.chapters[0];
    if (!validChapter) throw new Error('missing chapter');
    validChapter.chapterId = chapterId;
    const validBatch = await uploadsRepo.createBatch(validPayload, ownerId);
    const validCandidate = await uploadsRepo.createProductCandidate(
      'Manga',
      `ExtractManga/${validBatch.id}/c0-valid/`,
      123,
    );
    await db.chapter.update({
      where: { id: chapterId },
      data: { title: '更新后的元信息标题' },
    });

    await uploadsRepo.completeChapter(validBatch.id, 'c0', ownerId, validCandidate);
    expect((await db.chapter.findUnique({ where: { id: chapterId } }))?.title).toBe(
      '更新后的元信息标题',
    );
    expect((await db.resource.findUnique({ where: { id: concurrentResource.id } }))?.status).toBe(
      'Disable',
    );
  });

  it('部分完成后过期批次进入待清理列表且后续确认返回 UPLOAD_BATCH_EXPIRED', async () => {
    const batch = await uploadsRepo.createBatch(buildRequest('req-expire'), ownerId);
    const candidate = await uploadsRepo.createProductCandidate(
      'Manga',
      `ExtractManga/${batch.id}/c0-init/`,
      123,
    );
    await uploadsRepo.completeChapter(batch.id, 'c0', ownerId, candidate);

    await db.uploadBatch.update({
      where: { id: batch.id },
      data: { expires_at: new Date(0) },
    });

    const expired = await uploadsRepo.expireBatches();
    expect(expired).toHaveLength(1);
    expect(
      expired[0]?.Chapters.filter((chapter) => chapter.chapter_id === null).map(
        (chapter) => chapter.client_id,
      ),
    ).toEqual(['c1']);

    await expect(uploadsRepo.completeChapter(batch.id, 'c1', ownerId, 0)).rejects.toMatchObject({
      code: 'UPLOAD_BATCH_EXPIRED',
    });
  });

  it('过期资源清理抢占与候选产物启用原子互斥', async () => {
    const batch = await uploadsRepo.createBatch(buildRequest('req-race', ['一']), ownerId);
    const candidate = await uploadsRepo.createProductCandidate(
      'Manga',
      `ExtractManga/${batch.id}/c0-candidate/`,
      123,
    );
    await db.resource.update({
      where: { id: candidate },
      data: { updated_at: new Date(0) },
    });

    const cutoff = new Date(Date.now() - 30 * 60 * 1000);
    const [claimed, completed] = await Promise.allSettled([
      resourcesRepo.claimExpired(candidate, cutoff, new Date()),
      uploadsRepo.completeChapter(batch.id, 'c0', ownerId, candidate),
    ]);

    expect(claimed.status).toBe('fulfilled');
    const wasClaimed = claimed.status === 'fulfilled' && claimed.value;
    const chapterCount = await db.chapter.count();
    const resourceStatus = (await db.resource.findUnique({ where: { id: candidate } }))?.status;

    expect({
      completedStatus: completed.status,
      outcome: wasClaimed ? chapterCount : resourceStatus,
    }).toEqual(
      wasClaimed
        ? { completedStatus: 'rejected', outcome: 0 }
        : { completedStatus: 'fulfilled', outcome: 'Enable' },
    );
  });
});
