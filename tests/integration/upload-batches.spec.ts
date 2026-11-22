import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { chapterUpdate, create as createLegacyChapter } from '~/server/repository/chapter';
import { claimExpiredResource } from '~/server/repository/resource';
import {
  cancelBatch,
  completeChapter,
  createBatch,
  createProductCandidate,
  expireBatches,
  getBatch,
} from '~/server/repository/upload';
import { UploadBatchCreateReq } from '~/shared/dto/admin/upload';
import { PrismaClient } from '~~/generated/prisma/client';

// 只允许显式配置的独立本机测试库，绝不使用 DATABASE_URL。
const url = process.env.UPLOAD_TEST_DATABASE_URL;
const safe = url && /^postgresql:\/\/[^@]*@127\.0\.0\.1:\d+\/moelian_upload_test(?:\?|$)/.test(url);
describe.skipIf(!safe)('上传批次 PostgreSQL 事务', () => {
  const connectionString = safe ? url : 'postgresql://invalid@127.0.0.1:1/moelian_upload_test';
  const db = new PrismaClient({
    adapter: new PrismaPg({ connectionString }),
  });
  let workId: number, ownerId: number;
  beforeAll(async () => {
    vi.stubGlobal('useDB', () => db);
    await db.$connect();
  });
  afterAll(async () => {
    await db.$disconnect();
    vi.unstubAllGlobals();
  });
  beforeEach(async () => {
    await db.uploadBatchChapter.deleteMany();
    await db.uploadBatch.deleteMany();
    await db.chapter.deleteMany();
    await db.work.deleteMany();
    await db.resource.deleteMany();
    await db.user.deleteMany();
    const owner = await db.user.create({
      data: {
        username: 'upload-test',
        nickname: '测试',
        password: 'unused',
        role: 'SuperAdmin',
        status: 'Enable',
      },
    });
    ownerId = owner.id;
    const work = await db.work.create({
      data: {
        biz_no: crypto.randomUUID(),
        title: '测试作品',
        author: '测试',
        description: '测试',
        content_type: 'Manga',
        length_type: 'Short',
      },
    });
    workId = work.id;
  });
  const request = (requestId: string, titles = ['第一话', '第二话']) =>
    UploadBatchCreateReq.parse({
      requestId,
      workId,
      contentType: 'Manga',
      chapters: titles.map((title, i) => ({
        clientId: `c${i}`,
        title,
        files: [{ name: '000001.webp', size: 123 }],
      })),
    });
  it.each([0, 19])('删除尾部章节后两个创建入口都从剩余最大编号 %i 继续', async (remainingNo) => {
    await db.chapter.createMany({
      data: [
        { no: 20, deleted_at: new Date() },
        ...(remainingNo ? [{ no: remainingNo, deleted_at: null }] : []),
      ].map((chapter) => ({
        no: chapter.no,
        deleted_at: chapter.deleted_at,
        work_id: workId,
        content_type: 'Manga',
        biz_no: crypto.randomUUID(),
        title: `旧章节${chapter.no}`,
      })),
    });
    const legacy = await createLegacyChapter({
      work_id: workId,
      content_type: 'Manga',
      title: '重新上传',
      biz_no: crypto.randomUUID(),
    });
    expect(legacy.no).toBe(remainingNo + 1);
    await db.chapter.update({ where: { id: legacy.id }, data: { deleted_at: new Date() } });
    const batch = await createBatch(request('reupload'), ownerId);
    expect((await getBatch(batch.id))?.chapters.map((chapter) => chapter.no)).toEqual([
      remainingNo + 1,
      remainingNo + 2,
    ]);
  });
  it('重传时按自定义目录顺序追加，批次内顺序与完成先后无关', async () => {
    await db.chapter.createMany({
      data: [
        { no: 3, priority: 42, deleted_at: null },
        { no: 4, priority: 45, deleted_at: new Date() },
      ].map((chapter) => ({
        no: chapter.no,
        priority: chapter.priority,
        deleted_at: chapter.deleted_at,
        work_id: workId,
        content_type: 'Manga',
        biz_no: crypto.randomUUID(),
        title: `旧章节${chapter.no}`,
      })),
    });
    const batch = await createBatch(request('reupload-order'), ownerId);
    const createdBatch = await getBatch(batch.id);
    if (!createdBatch) throw new Error('expected created batch');
    const entries = createdBatch.chapters;
    const legacy = await createLegacyChapter({
      work_id: workId,
      content_type: 'Manga',
      title: '旧入口',
      biz_no: crypto.randomUUID(),
    });
    expect(legacy.no).toBe(6);
    for (const entry of entries.toReversed()) {
      const candidate = await createProductCandidate(
        'Manga',
        `ExtractManga/${batch.id}/${entry.client_id}-final/`,
        123,
      );
      await completeChapter(batch.id, entry.client_id, ownerId, candidate);
    }
    const chapters = await db.chapter.findMany({
      where: { work_id: workId, deleted_at: null },
      orderBy: { priority: 'asc' },
    });
    expect(chapters.map(({ no }) => no)).toEqual([3, 4, 5, 6]);
  });
  it('重复创建返回同一批次且保留原章节顺序', async () => {
    const input = request('same');
    const first = await createBatch(input, ownerId);
    expect(await createBatch(input, ownerId)).toEqual(first);
    const batch = await getBatch(first.id);
    expect(batch?.chapters.map((c) => [c.title, c.no])).toEqual([
      ['第一话', 1],
      ['第二话', 2],
    ]);
    expect(await db.uploadBatch.count()).toBe(1);
  });
  it('两个并发批次及旧创建入口不抢占预留章节号', async () => {
    const [a, b] = await Promise.all([
      createBatch(request('a', ['A']), ownerId),
      createBatch(request('b', ['B']), ownerId),
    ]);
    const batchA = await getBatch(a.id);
    const batchB = await getBatch(b.id);
    const nos = [batchA?.chapters[0]?.no, batchB?.chapters[0]?.no].toSorted(
      (left, right) => (left ?? -1) - (right ?? -1),
    );
    expect(nos).toEqual([1, 2]);
    const legacy = await createLegacyChapter({
      work_id: workId,
      content_type: 'Manga',
      title: '旧入口',
      biz_no: crypto.randomUUID(),
    });
    expect(legacy.no).toBe(3);
  });
  it('章节改名不能占用上传批次预留的标题，取消后可以改名', async () => {
    const chapter = await createLegacyChapter({
      work_id: workId,
      content_type: 'Manga',
      title: '旧标题',
      biz_no: crypto.randomUUID(),
    });
    await createBatch(request('rename', ['预留标题']), ownerId);
    const change = { id: chapter.id, priority: 20, title: '预留标题' };
    await expect(chapterUpdate(change)).rejects.toMatchObject({
      reason: 'UPLOADING',
    });
    await expect(chapterUpdate({ ...change, title: chapter.title })).resolves.toMatchObject({
      priority: 20,
    });
    await cancelBatch(workId, 'rename', ownerId);
    await expect(chapterUpdate(change)).resolves.toMatchObject({
      title: '预留标题',
    });
  });
  it('同一章节并发重复确认只创建一个正式资源', async () => {
    const batch = await createBatch(request('complete', ['一']), ownerId);
    const candidate = await createProductCandidate(
      'Manga',
      `ExtractManga/${batch.id}/c0-final/`,
      123,
    );
    const ids = await Promise.all([
      completeChapter(batch.id, 'c0', ownerId, candidate),
      completeChapter(batch.id, 'c0', ownerId, candidate),
    ]);
    expect(ids[0]).toBe(ids[1]);
    expect(await db.chapter.count()).toBe(1);
    expect(await db.resource.count()).toBe(1);
    expect((await getBatch(batch.id))?.status).toBe('Completed');
  });
  it('替换时发现内容已变更则回滚，不创建孤立资源', async () => {
    const first = await createBatch(request('first', ['一']), ownerId);
    const initialCandidate = await createProductCandidate(
      'Manga',
      `ExtractManga/${first.id}/c0-initial/`,
      123,
    );
    const chapterId = await completeChapter(first.id, 'c0', ownerId, initialCandidate);
    const next = request('replace', ['一']);
    const nextChapter = next.chapters[0];
    if (!nextChapter) throw new Error('expected chapter payload');
    nextChapter.chapterId = chapterId;
    const replacing = await createBatch(next, ownerId);
    const candidate = await createProductCandidate(
      'Manga',
      `ExtractManga/${replacing.id}/c0-next/`,
      123,
    );
    const newer = await db.resource.create({
      data: {
        type: 'ExtractManga',
        name: 'new',
        key: 'ExtractManga/new/',
        ext: '',
        size: 1,
        status: 'Enable',
      },
    });
    await db.chapter.update({
      where: { id: chapterId },
      data: { product_id: newer.id },
    });
    await expect(completeChapter(replacing.id, 'c0', ownerId, candidate)).rejects.toThrow(
      'CONTENT_CHANGED',
    );
    expect((await db.chapter.findUnique({ where: { id: chapterId } }))?.product_id).toBe(newer.id);
    expect(await db.resource.count()).toBe(3);
    expect(await db.resource.count({ where: { status: 'Enable' } })).toBe(2);
  });
  it('完成部分章节后过期，仅未完成章节仍属于清理范围', async () => {
    const batch = await createBatch(request('expire'), ownerId);
    const candidate = await createProductCandidate(
      'Manga',
      `ExtractManga/${batch.id}/c0-initial/`,
      123,
    );
    await completeChapter(batch.id, 'c0', ownerId, candidate);
    await db.uploadBatch.update({
      where: { id: batch.id },
      data: { expires_at: new Date(0) },
    });
    const expired = await expireBatches();
    expect(expired).toHaveLength(1);
    expect(
      expired[0]?.Chapters.filter((c) => c.chapter_id === null).map((c) => c.client_id),
    ).toEqual(['c1']);
    await expect(completeChapter(batch.id, 'c1', ownerId, 0)).rejects.toThrow('EXPIRED');
    expect(await db.chapter.count()).toBe(1);
  });
  it('放弃批次后立即释放标题预留，已经确认的章节保留', async () => {
    const first = await createBatch(request('cancel', ['一']), ownerId);
    await cancelBatch(workId, 'cancel', ownerId);
    expect((await getBatch(first.id))?.status).toBe('Expired');
    const second = await createBatch(request('again', ['一']), ownerId);
    expect(second.id).not.toBe(first.id);
  });
  it('清理抢占与候选产物启用原子互斥', async () => {
    const batch = await createBatch(request('cleanup-race', ['一']), ownerId);
    const candidate = await createProductCandidate(
      'Manga',
      `ExtractManga/${batch.id}/c0-candidate/`,
      123,
    );
    await db.resource.update({
      where: { id: candidate },
      data: { updated_at: new Date(0) },
    });
    const [claimed, completed] = await Promise.allSettled([
      claimExpiredResource(candidate),
      completeChapter(batch.id, 'c0', ownerId, candidate),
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
  it('替换内容保留并发更新后的章节标题', async () => {
    const first = await createBatch(request('meta-first', ['原标题']), ownerId);
    const old = await createProductCandidate('Manga', `ExtractManga/${first.id}/c0-old/`, 123);
    const id = await completeChapter(first.id, 'c0', ownerId, old);
    const payload = request('meta-next', ['原标题']);
    const firstPayloadChapter = payload.chapters[0];
    if (!firstPayloadChapter) throw new Error('expected chapter payload');
    firstPayloadChapter.chapterId = id;
    const next = await createBatch(payload, ownerId);
    const candidate = await createProductCandidate(
      'Manga',
      `ExtractManga/${next.id}/c0-next/`,
      123,
    );
    await db.chapter.update({
      where: { id },
      data: { title: '新的元信息标题' },
    });
    await db.chapter.create({
      data: {
        biz_no: crypto.randomUUID(),
        work_id: workId,
        content_type: 'Manga',
        no: 2,
        title: '原标题',
      },
    });
    await completeChapter(next.id, 'c0', ownerId, candidate);
    expect((await db.chapter.findUnique({ where: { id } }))?.title).toBe('新的元信息标题');
    expect((await db.resource.findUnique({ where: { id: old } }))?.status).toBe('Disable');
  });
});
