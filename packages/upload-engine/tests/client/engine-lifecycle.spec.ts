import { describe, expect, it, vi } from 'vitest';

import {
  AdminResourceUploadType,
  ContentType,
  NOVEL_INDEX_FILENAME,
  NovelIndexSchema,
} from '@moelian/contracts/common';

import { createUploadEngine } from '../../src/client/engine.ts';
import { createChapterImporter } from '../../src/client/importer/chapter-importer.ts';
import type { InspectionContext } from '../../src/client/importer/types.ts';
import { defaultFormatErrorMessage, UploadEngineLocalError } from '../../src/client/transport.ts';
import type {
  AssetUploadProgressDetail,
  JobCompletedEvent,
  UnitCompletedEvent,
  UploadEngine,
  UploadJobSnapshot,
} from '../../src/client/types.ts';
import type { ProcessorWorkerApi } from '../../src/client/worker-types.ts';
import { createAbortError, isUploadAbortError, XhrUploadError } from '../../src/client/xhr-put.ts';
import { probeImageDimensions } from '../../src/core/image-dimensions.ts';
import {
  buildRawZip,
  createAnimatedWebpFixture,
  createDualFormatConflictFixture,
  createEncryptedZipFixture,
  createFake7zAsZipFixture,
  createFakeRarAsZipFixture,
  createFileFromBytes,
  createFlatMultiChapterMangaZipFixture,
  createLongStripPngFixture,
  createLongTxtFixture,
  createNestedZipFixture,
  createSyntheticPng,
  createUtf16NovelBundleFixture,
  createZipBombFixture,
} from '../fixtures/synthetic-builders.ts';
import { createInMemoryTransport, InMemoryDomainError } from './in-memory-transport.ts';
import { encodeNodeTestWebp, getNodeTestProcessor } from './setup-wasm.ts';

const waitForJobState = (
  engine: UploadEngine,
  jobId: string,
  predicate: (job: UploadJobSnapshot) => boolean,
  timeoutMs = 15_000,
): Promise<UploadJobSnapshot> =>
  new Promise((resolve, reject) => {
    const check = (): boolean => {
      const job = engine.getSnapshot().jobs.find((item) => item.jobId === jobId);
      if (job !== undefined && predicate(job)) {
        clearTimeout(timer);
        unsubscribe();
        resolve(job);
        return true;
      }
      return false;
    };

    const timer = setTimeout(() => {
      unsubscribe();
      const job = engine.getSnapshot().jobs.find((item) => item.jobId === jobId);
      reject(new Error(`Timed out waiting for job ${jobId} (status=${job?.status ?? 'missing'})`));
    }, timeoutMs);

    const unsubscribe = engine.subscribe(() => {
      check();
    });

    check();
  });

describe('createUploadEngine direct-upload headless lifecycle', () => {
  it('Case 1: flat multi-chapter manga ZIP in work mode with chapter skip and direct commit', async () => {
    const transport = createInMemoryTransport();
    const importer = createChapterImporter();
    const unitEvents: Array<UnitCompletedEvent> = [];
    const completedEvents: Array<JobCompletedEvent> = [];

    const engine = createUploadEngine({
      transport,
      processorOverride: getNodeTestProcessor(),
      retryMinTimeoutMs: 5,
      onUnitCompleted: (event) => unitEvents.push(event),
      onJobCompleted: (event) => completedEvents.push(event),
    });

    try {
      const bundle = createFlatMultiChapterMangaZipFixture();
      const inspection = await importer.inspect([bundle], {
        mode: 'work',
        workId: 42,
        contentType: ContentType.Manga,
      });
      expect(inspection.canCommit).toBe(true);
      expect(inspection.items).toHaveLength(3);
      expect(inspection.ignoredSystemFilesCount).toBe(4);

      const selected = inspection.items.filter((item) => item.title !== '第10话');
      expect(selected).toHaveLength(2);

      const plan = importer.buildUploadPlan(inspection.inspectionId, {
        selectedItemIds: selected.map((item) => item.itemId),
      });
      const jobId = await engine.enqueueChapters(plan);

      const finalJob = await waitForJobState(engine, jobId, (job) => job.status === 'completed');
      expect(finalJob.workId).toBe(42);
      expect(finalJob.completedUnits).toBe(2);
      expect(finalJob.progressPercent).toBe(100);
      expect(finalJob.sourceBundleName).toBe('漫画多话包.zip');
      expect(Object.is(engine.getSnapshot(), engine.getSnapshot())).toBe(true);

      const sessions = transport.getAllSessions();
      expect(sessions).toHaveLength(2);
      expect(sessions.some((s) => s.title === '第10话')).toBe(false);

      const ch1Session = sessions.find((s) => s.title === '第1话');
      expect(ch1Session).toBeDefined();
      expect(ch1Session?.files).toHaveLength(4);
      expect(
        ch1Session?.files.every(
          (file) =>
            typeof file.width === 'number' &&
            file.width > 0 &&
            typeof file.height === 'number' &&
            file.height > 0,
        ),
      ).toBe(true);
      expect(ch1Session?.objects.size).toBe(4);
      expect(ch1Session?.status).toBe('Active');

      expect(unitEvents).toHaveLength(2);
      expect(unitEvents.every((event) => event.workId === 42)).toBe(true);
      expect(completedEvents).toHaveLength(1);
      expect(completedEvents[0]?.status).toBe('completed');
      expect(completedEvents[0]?.completedUnits).toBe(2);
    } finally {
      await engine.dispose();
    }
  });

  it('Case 2: UTF-16 LE novel bundle with autoPublish and publishWork only on last chapter', async () => {
    const transport = createInMemoryTransport();
    const importer = createChapterImporter();
    const completedUnits: Array<UnitCompletedEvent> = [];

    const engine = createUploadEngine({
      transport,
      processorOverride: getNodeTestProcessor(),
      retryMinTimeoutMs: 5,
      onUnitCompleted: (event) => completedUnits.push(event),
    });

    try {
      const bundle = createUtf16NovelBundleFixture();
      const inspection = await importer.inspect([bundle], {
        mode: 'work',
        workId: 77,
        contentType: ContentType.Novel,
      });

      const plan = importer.buildUploadPlan(inspection.inspectionId, {
        selectedItemIds: inspection.items.map((item) => item.itemId),
        autoPublish: true,
        publishWork: true,
      });
      const jobId = await engine.enqueueChapters(plan);

      const finalJob = await waitForJobState(engine, jobId, (job) => job.status === 'completed');
      expect(finalJob.completedUnits).toBe(4);
      expect(completedUnits).toHaveLength(4);

      const commitCalls = transport.getCommitCalls();
      expect(commitCalls).toHaveLength(4);
      expect(commitCalls.map((call) => call.input.title)).toEqual([
        '第1章',
        '第2章',
        '第10章',
        '第22章',
      ]);
      expect(commitCalls.every((call) => call.input.autoPublish === true)).toBe(true);
      expect(commitCalls.map((call) => call.input.publishWork)).toEqual([
        false,
        false,
        false,
        true,
      ]);

      for (const session of transport.getAllSessions()) {
        const rawIndex = session.objects.get(NOVEL_INDEX_FILENAME);
        expect(rawIndex).toBeDefined();
        const text = new TextDecoder().decode(rawIndex);
        expect(text).not.toContain('\r');
        expect(text).not.toContain('\u3000');
        const blocks = NovelIndexSchema.parse(JSON.parse(text));
        expect(blocks.length).toBeGreaterThan(0);
      }
    } finally {
      await engine.dispose();
    }
  });

  it('Case 3: dual-format conflict rejection & docx choice and long TXT regex split commit', async () => {
    const transport = createInMemoryTransport();
    const importer = createChapterImporter();
    const engine = createUploadEngine({
      transport,
      processorOverride: getNodeTestProcessor(),
      retryMinTimeoutMs: 5,
    });

    try {
      const conflictInspection = await importer.inspect(createDualFormatConflictFixture(), {
        mode: 'work',
        workId: 5,
        contentType: ContentType.Novel,
      });
      expect(conflictInspection.conflicts).toHaveLength(1);

      expect(() =>
        importer.buildUploadPlan(conflictInspection.inspectionId, {
          selectedItemIds: conflictInspection.items.map((item) => item.itemId),
        }),
      ).toThrow('同时存在 .txt 与 .docx');

      const conflictPlan = importer.buildUploadPlan(conflictInspection.inspectionId, {
        selectedItemIds: conflictInspection.items.map((item) => item.itemId),
        conflictResolution: { global: 'docx' },
      });
      const conflictJobId = await engine.enqueueChapters(conflictPlan);
      await waitForJobState(engine, conflictJobId, (job) => job.status === 'completed');

      const docxSession = transport.getAllSessions().find((s) => s.title === '第一章');
      expect(docxSession?.objects.has(NOVEL_INDEX_FILENAME)).toBe(true);
      expect(docxSession?.objects.has('placeholder_1.webp')).toBe(true);
      expect(docxSession?.objects.has('placeholder_2.webp')).toBe(true);

      const longTxtInspection = await importer.inspect([createLongTxtFixture()], {
        mode: 'work',
        workId: 5,
        contentType: ContentType.Novel,
      });
      const customPreview = await importer.previewTxtSplit(
        longTxtInspection.inspectionId,
        '^### .+$',
      );
      expect(customPreview.isValidPattern).toBe(true);
      expect(customPreview.chapters).toHaveLength(2);

      const splitPlan = importer.buildUploadPlan(longTxtInspection.inspectionId, {
        selectedItemIds: [longTxtInspection.items[0]?.itemId ?? ''],
      });
      const splitJobId = await engine.enqueueChapters(splitPlan);
      const splitJob = await waitForJobState(
        engine,
        splitJobId,
        (job) => job.status === 'completed',
      );
      expect(splitJob.units).toHaveLength(2);
      expect(splitJob.units.map((u) => u.title)).toEqual(['序章', '### 自定义分割第三节']);
    } finally {
      await engine.dispose();
    }
  });

  it('Case 4: 1000x20000 ultra-long strip PNG end-to-end slicing into 000001.webp..000005.webp', async () => {
    const transport = createInMemoryTransport();
    const importer = createChapterImporter();
    const engine = createUploadEngine({
      transport,
      processorOverride: getNodeTestProcessor(),
      retryMinTimeoutMs: 5,
    });

    try {
      const longStrip = createLongStripPngFixture();
      const inspection = await importer.inspect([longStrip], {
        mode: 'work',
        workId: 9,
        contentType: ContentType.Manga,
      });
      const jobId = await engine.enqueueChapters(
        importer.buildUploadPlan(inspection.inspectionId, {
          selectedItemIds: [inspection.items[0]?.itemId ?? ''],
        }),
      );

      const finalJob = await waitForJobState(engine, jobId, (job) => job.status === 'completed');
      expect(finalJob.units[0]?.pageCount).toBe(5);

      const session = transport.getAllSessions()[0];
      expect(session).toBeDefined();
      const expectedNames = [
        '000001.webp',
        '000002.webp',
        '000003.webp',
        '000004.webp',
        '000005.webp',
      ];
      expect([...(session?.objects.keys() ?? [])]).toEqual(expectedNames);
      for (const name of expectedNames) {
        const bytes = session?.objects.get(name);
        expect(bytes).toBeDefined();
        expect(bytes ? probeImageDimensions(bytes) : null).toEqual({ width: 1000, height: 4000 });
      }
    } finally {
      await engine.dispose();
    }
  });

  it('Case 5: single-chapter failure isolation, in-session retry/pause/resume skipping uploaded files, cancel idempotency, and dismiss', async () => {
    const transport = createInMemoryTransport();
    const importer = createChapterImporter();
    const completedEvents: Array<JobCompletedEvent> = [];
    const engine = createUploadEngine({
      transport,
      processorOverride: getNodeTestProcessor(),
      retryMinTimeoutMs: 5,
      onJobCompleted: (event) => completedEvents.push(event),
    });

    try {
      const png = createSyntheticPng(32, 32);
      const makeZip = (title: string): File =>
        createFileFromBytes(buildRawZip([{ name: '001.png', data: png }]), `${title}.zip`);

      transport.setPutInterceptor((ctx) => {
        if (ctx.resourceId === 2) {
          throw new XhrUploadError('模拟第 2 章失败', { kind: 'http', status: 400 });
        }
      });

      const inspection = await importer.inspect(
        [makeZip('第1话'), makeZip('第2话'), makeZip('第3话')],
        {
          mode: 'work',
          workId: 12,
          contentType: ContentType.Manga,
        },
      );

      const jobId = await engine.enqueueChapters(
        importer.buildUploadPlan(inspection.inspectionId, {
          selectedItemIds: inspection.items.map((item) => item.itemId),
        }),
      );

      const partialJob = await waitForJobState(
        engine,
        jobId,
        (job) => job.status === 'partial-failed',
      );
      expect(partialJob.completedUnits).toBe(2);
      expect(partialJob.failedUnits).toBe(1);
      expect(partialJob.capabilities.canRetry).toBe(true);
      expect(partialJob.units.map((u) => u.status)).toEqual(['completed', 'failed', 'completed']);

      const res1PutsBeforeRetry = transport.getPutCallCount(1);
      const res3PutsBeforeRetry = transport.getPutCallCount(3);

      transport.setPutInterceptor(undefined);
      await engine.control(jobId, 'retry');
      const retriedJob = await waitForJobState(engine, jobId, (job) => job.status === 'completed');
      expect(retriedJob.completedUnits).toBe(3);
      expect(transport.getPutCallCount(1)).toBe(res1PutsBeforeRetry);
      expect(transport.getPutCallCount(3)).toBe(res3PutsBeforeRetry);
      // 重试第 2 章时复用 resourceId=2，通过 presign 续签而非重新 init
      expect(transport.getPresignCalls(2)).toHaveLength(1);
      expect(transport.getPresignCalls(2)[0]?.input.storageNames).toEqual(['000001.webp']);

      // 已完成作业重复调用 cancel 严格幂等
      const completedCountBefore = completedEvents.length;
      await engine.control(jobId, 'cancel');
      expect(engine.getSnapshot().jobs.find((j) => j.jobId === jobId)?.status).toBe('completed');
      expect(completedEvents).toHaveLength(completedCountBefore);

      await engine.control(jobId, 'dismiss');
      expect(engine.getSnapshot().jobs.find((j) => j.jobId === jobId)).toBeUndefined();

      // 同会话暂停再恢复：跳过已上传的前两页，仅对剩余 3 页 presign + PUT
      const fivePages = [1, 2, 3, 4, 5].map((idx) => createFileFromBytes(png, `00${idx}.png`));
      let uploadedTwoCount = 0;
      const twoUploaded = Promise.withResolvers<void>();
      transport.setPutInterceptor(async (ctx) => {
        if (ctx.storageName !== '000001.webp' && ctx.storageName !== '000002.webp') {
          await new Promise<void>((_res, rej) => {
            ctx.signal?.addEventListener('abort', () => {
              rej(createAbortError('paused'));
            });
          });
        }
      });
      transport.setAfterPutHook(() => {
        uploadedTwoCount += 1;
        if (uploadedTwoCount === 2) {
          twoUploaded.resolve();
        }
      });

      const inspPause = await importer.inspect(fivePages, {
        mode: 'work',
        workId: 12,
        contentType: ContentType.Manga,
      });
      const pauseJobId = await engine.enqueueChapters(
        importer.buildUploadPlan(inspPause.inspectionId, {
          selectedItemIds: [inspPause.items[0]?.itemId ?? ''],
        }),
      );
      await twoUploaded.promise;
      await waitForJobState(engine, pauseJobId, (job) => (job.units[0]?.uploadedFiles ?? 0) === 2);
      await engine.control(pauseJobId, 'pause');
      const pausedSnapshot = engine.getSnapshot().jobs.find((j) => j.jobId === pauseJobId);
      expect(pausedSnapshot?.status).toBe('paused');
      const pausedResourceId = pausedSnapshot?.units[0]?.resourceId ?? 0;
      expect(pausedResourceId).toBeGreaterThan(0);

      transport.setPutInterceptor(undefined);
      transport.setAfterPutHook(undefined);
      await engine.control(pauseJobId, 'resume');
      const resumedDone = await waitForJobState(
        engine,
        pauseJobId,
        (job) => job.status === 'completed',
      );
      expect(resumedDone.units[0]?.pageCount).toBe(5);
      expect(transport.getPutCallCount(pausedResourceId, '000001.webp')).toBe(1);
      expect(transport.getPutCallCount(pausedResourceId, '000002.webp')).toBe(1);
      expect(transport.getPresignCalls(pausedResourceId)[0]?.input.storageNames).toEqual([
        '000003.webp',
        '000004.webp',
        '000005.webp',
      ]);

      // 暂停后取消：并发双 cancel 幂等且不发 discard 请求
      const cancelGate = Promise.withResolvers<void>();
      transport.setPutInterceptor(async (ctx) => {
        cancelGate.resolve();
        await new Promise<void>((_res, rej) => {
          ctx.signal?.addEventListener('abort', () => {
            rej(createAbortError('cancelled'));
          });
        });
      });
      const inspCancel = await importer.inspect([makeZip('取消测试话')], {
        mode: 'work',
        workId: 12,
        contentType: ContentType.Manga,
      });
      const cancelJobId = await engine.enqueueChapters(
        importer.buildUploadPlan(inspCancel.inspectionId, {
          selectedItemIds: [inspCancel.items[0]?.itemId ?? ''],
        }),
      );
      await cancelGate.promise;
      const eventsBeforeCancel = completedEvents.length;
      await Promise.all([
        engine.control(cancelJobId, 'cancel'),
        engine.control(cancelJobId, 'cancel'),
      ]);
      expect(engine.getSnapshot().jobs.find((j) => j.jobId === cancelJobId)?.status).toBe(
        'cancelled',
      );
      expect(completedEvents).toHaveLength(eventsBeforeCancel + 1);

      // pause 后不 await 立即紧跟 resume 必须串行化，禁止双 runJob 竞态
      const resumeGate = Promise.withResolvers<void>();
      let blockedForResume = false;
      transport.setPutInterceptor(async (ctx) => {
        if (!blockedForResume) {
          blockedForResume = true;
          resumeGate.resolve();
          await new Promise<void>((_res, rej) => {
            ctx.signal?.addEventListener('abort', () => {
              setTimeout(() => {
                rej(createAbortError('paused'));
              }, 20);
            });
          });
        }
      });
      const inspRace = await importer.inspect([makeZip('恢复测试话')], {
        mode: 'work',
        workId: 12,
        contentType: ContentType.Manga,
      });
      const raceJobId = await engine.enqueueChapters(
        importer.buildUploadPlan(inspRace.inspectionId, {
          selectedItemIds: [inspRace.items[0]?.itemId ?? ''],
        }),
      );
      await resumeGate.promise;
      transport.setPutInterceptor(undefined);
      await Promise.all([engine.control(raceJobId, 'pause'), engine.control(raceJobId, 'resume')]);
      const racedDone = await waitForJobState(
        engine,
        raceJobId,
        (job) => job.status === 'completed',
      );
      expect(racedDone.completedUnits).toBe(1);
    } finally {
      await engine.dispose();
    }
  });

  it('Case 6: coalesces 3 concurrent 60s+ presigned refreshes into a single presignChapterUpload call for remaining files only', async () => {
    let virtualNow = 1_000_000;
    const transport = createInMemoryTransport({ now: () => virtualNow });
    const importer = createChapterImporter();
    const engine = createUploadEngine({
      transport,
      processorOverride: getNodeTestProcessor(),
      retryMinTimeoutMs: 5,
      signatureRefreshIntervalMs: 60_000,
      now: () => virtualNow,
    });

    try {
      const png = createSyntheticPng(32, 32);
      const files = [1, 2, 3, 4].map((idx) => createFileFromBytes(png, `00${idx}.png`));

      let advanced = false;
      const firstPutStarted = Promise.withResolvers<void>();
      const releaseInitialThree = Promise.withResolvers<void>();
      let initialStarted = 0;

      transport.setPutInterceptor(async (ctx) => {
        if (!advanced && initialStarted < 3) {
          initialStarted += 1;
          if (ctx.storageName === '000001.webp') {
            firstPutStarted.resolve();
            return;
          }
          await firstPutStarted.promise;
          await releaseInitialThree.promise;
          throw new XhrUploadError('transient', { kind: 'http', status: 503 });
        }
      });

      transport.setAfterPutHook((ctx) => {
        if (!advanced && ctx.storageName === '000001.webp') {
          advanced = true;
          virtualNow += 65_000;
          releaseInitialThree.resolve();
        }
      });

      const origPresign = transport.presignChapterUpload.bind(transport);
      vi.spyOn(transport, 'presignChapterUpload').mockImplementation(async (input, signal) => {
        await new Promise((resolve) => {
          setTimeout(resolve, 20);
        });
        return origPresign(input, signal);
      });

      const inspection = await importer.inspect(files, {
        mode: 'work',
        workId: 20,
        contentType: ContentType.Manga,
      });
      const jobId = await engine.enqueueChapters(
        importer.buildUploadPlan(inspection.inspectionId, {
          selectedItemIds: [inspection.items[0]?.itemId ?? ''],
        }),
      );

      const finalJob = await waitForJobState(engine, jobId, (job) => job.status === 'completed');
      expect(finalJob.completedUnits).toBe(1);
      const presignCalls = transport.getPresignCalls();
      expect(presignCalls).toHaveLength(1);
      expect(presignCalls[0]?.input.storageNames).not.toContain('000001.webp');
      expect(presignCalls[0]?.input.storageNames).toEqual([
        '000002.webp',
        '000003.webp',
        '000004.webp',
      ]);
    } finally {
      await engine.dispose();
    }
  });

  it('Case 7: auto re-initializes once when presign returns UPLOAD_STATE_CONFLICT after GC expiry, without swallowing commit UPLOAD_STATE_CONFLICT', async () => {
    const transport = createInMemoryTransport();
    const importer = createChapterImporter();
    const engine = createUploadEngine({
      transport,
      processorOverride: getNodeTestProcessor(),
      retryMinTimeoutMs: 5,
    });

    try {
      const png = createSyntheticPng(32, 32);
      const twoPages = [createFileFromBytes(png, '001.png'), createFileFromBytes(png, '002.png')];

      // A. 暂停后模拟后端 30 分钟 GC 清理 Pending Resource -> 恢复时 presign 返 409，自动回退重新 init 并成功完成
      const firstUploaded = Promise.withResolvers<void>();
      transport.setPutInterceptor(async (ctx) => {
        if (ctx.storageName === '000002.webp') {
          await new Promise<void>((_res, rej) => {
            ctx.signal?.addEventListener('abort', () => {
              rej(createAbortError('paused'));
            });
          });
        }
      });
      transport.setAfterPutHook((ctx) => {
        if (ctx.storageName === '000001.webp') {
          firstUploaded.resolve();
        }
      });

      const inspA = await importer.inspect(twoPages, {
        mode: 'work',
        workId: 33,
        contentType: ContentType.Manga,
      });
      const jobA = await engine.enqueueChapters(
        importer.buildUploadPlan(inspA.inspectionId, {
          selectedItemIds: [inspA.items[0]?.itemId ?? ''],
        }),
      );
      await firstUploaded.promise;
      await waitForJobState(engine, jobA, (job) => (job.units[0]?.uploadedFiles ?? 0) === 1);
      await engine.control(jobA, 'pause');

      const expiredResourceId = engine.getSnapshot().jobs[0]?.units[0]?.resourceId ?? 0;
      expect(expiredResourceId).toBe(1);
      transport.expireSession(expiredResourceId);
      transport.setPutInterceptor(undefined);
      transport.setAfterPutHook(undefined);

      await engine.control(jobA, 'resume');
      const doneA = await waitForJobState(engine, jobA, (job) => job.status === 'completed');
      expect(doneA.units[0]?.resourceId).toBe(2);
      expect(doneA.units[0]?.pageCount).toBe(2);
      expect(transport.getInitCalls()).toHaveLength(2);
      expect(transport.getSession(2)?.status).toBe('Active');

      // B. 单章替换 commit 返回 UPLOAD_STATE_CONFLICT（并发覆盖冲突）绝不静默重跑，必须暴露给用户
      transport.setCommitInterceptor(() => {
        throw new InMemoryDomainError(
          'UPLOAD_STATE_CONFLICT',
          '目标章节内容已被其他操作更新，请刷新后重试',
          409,
        );
      });
      const inspB = await importer.inspect([createFileFromBytes(png, '001.png')], {
        mode: 'work',
        workId: 33,
        contentType: ContentType.Manga,
        replaceChapterId: 88,
        replaceChapterTitle: '第一话',
      });
      const jobB = await engine.enqueueChapters(
        importer.buildUploadPlan(inspB.inspectionId, {
          selectedItemIds: [inspB.items[0]?.itemId ?? ''],
        }),
      );
      const failedB = await waitForJobState(engine, jobB, (job) => job.status === 'failed');
      expect(failedB.units[0]?.status).toBe('failed');
      expect(transport.getInitCalls()).toHaveLength(3);
    } finally {
      await engine.dispose();
    }
  });

  it('Case 8: uploadAsset magic anti-spoof, WebP encode, progress/speed, verify, abort, hasActiveUploads, and resetSession', async () => {
    let clock = 10_000;
    const transport = createInMemoryTransport({ now: () => clock });
    const engine = createUploadEngine({
      transport,
      processorOverride: getNodeTestProcessor(),
      retryMinTimeoutMs: 5,
      now: () => clock,
    });

    try {
      const spoofed = createFileFromBytes(new TextEncoder().encode('not-an-image'), 'fake.png');
      await expect(
        engine.uploadAsset(spoofed, {
          kind: AdminResourceUploadType.Cover,
          profile: 'workCover',
        }),
      ).rejects.toThrow('魔数校验未通过');

      const coverPng = createFileFromBytes(createSyntheticPng(120, 120), 'cover.png', {
        type: 'image/png',
      });
      const progressPoints: Array<{
        pct: number;
        detail: AssetUploadProgressDetail;
      }> = [];
      let sawActiveDuringAsset = false;

      transport.setPutInterceptor(() => {
        sawActiveDuringAsset = engine.getSnapshot().hasActiveUploads;
        clock += 500;
      });

      const assetRes = await engine.uploadAsset(coverPng, {
        kind: AdminResourceUploadType.Cover,
        profile: 'workCover',
        onProgress: (pct, detail) => {
          progressPoints.push({ pct, detail });
        },
      });

      expect(sawActiveDuringAsset).toBe(true);
      expect(engine.getSnapshot().hasActiveUploads).toBe(false);
      expect(assetRes.resourceId).toBe(1);
      expect(assetRes.url).toBe('https://cdn.example.com/Cover/asset-1.webp');
      expect(progressPoints.at(-1)?.pct).toBe(100);
      expect(
        progressPoints.every((p, idx) => idx === 0 || p.pct >= (progressPoints[idx - 1]?.pct ?? 0)),
      ).toBe(true);

      const abortController = new AbortController();
      transport.setPutInterceptor(
        (ctx) =>
          new Promise<void>((_res, rej) => {
            ctx.signal?.addEventListener('abort', () => {
              rej(createAbortError('aborted'));
            });
          }),
      );
      const abortedPromise = engine.uploadAsset(coverPng, {
        kind: AdminResourceUploadType.Avatar,
        profile: 'adminAvatar',
        signal: abortController.signal,
      });
      abortController.abort();
      const abortErr = await abortedPromise.catch((error: unknown) => error);
      expect(isUploadAbortError(abortErr, abortController.signal)).toBe(true);

      const inFlightStarted = Promise.withResolvers<void>();
      transport.setPutInterceptor(
        (ctx) =>
          new Promise<void>((_res, rej) => {
            inFlightStarted.resolve();
            ctx.signal?.addEventListener('abort', () => {
              rej(createAbortError('session reset'));
            });
          }),
      );
      const sessionAssetPromise = engine.uploadAsset(coverPng, {
        kind: AdminResourceUploadType.Avatar,
        profile: 'adminAvatar',
      });
      await inFlightStarted.promise;
      expect(engine.getSnapshot().hasActiveUploads).toBe(true);
      await engine.resetSession();
      const resetErr = await sessionAssetPromise.catch((error: unknown) => error);
      expect(isUploadAbortError(resetErr)).toBe(true);
      expect(engine.getSnapshot().hasActiveUploads).toBe(false);
    } finally {
      await engine.dispose();
    }
  });

  it('Case 9: rejects all 7 malformed/malicious inputs at inspect() with canCommit=false and zero network calls', async () => {
    const transport = createInMemoryTransport();
    const importer = createChapterImporter();
    const engine = createUploadEngine({
      transport,
      processorOverride: getNodeTestProcessor(),
    });

    try {
      const png = createSyntheticPng(16, 16);
      const mangaCtx: InspectionContext = {
        mode: 'work',
        workId: 1,
        contentType: ContentType.Manga,
      };
      const cases: Array<{
        files: Array<File>;
        context: InspectionContext;
      }> = [
        { files: [createNestedZipFixture()], context: mangaCtx },
        { files: [createFakeRarAsZipFixture()], context: mangaCtx },
        { files: [createFake7zAsZipFixture()], context: mangaCtx },
        { files: [createZipBombFixture()], context: mangaCtx },
        { files: [createEncryptedZipFixture()], context: mangaCtx },
        {
          files: [
            createFileFromBytes(png, '01.png', { relativePath: '根/01.png' }),
            createFileFromBytes(png, '02.png', { relativePath: '根/第1话/02.png' }),
          ],
          context: mangaCtx,
        },
        {
          files: [
            createFileFromBytes(buildRawZip([{ name: '01.png', data: png }]), '第1话.zip'),
            createFileFromBytes(buildRawZip([{ name: '01.png', data: png }]), '第2话.zip'),
          ],
          context: { ...mangaCtx, replaceChapterId: 88 },
        },
      ];

      for (const testCase of cases) {
        const res = await importer.inspect(testCase.files, testCase.context);
        expect(res.canCommit).toBe(false);
        expect(res.errors.length).toBeGreaterThan(0);
        expect(() =>
          importer.buildUploadPlan(res.inspectionId, { selectedItemIds: ['item_1'] }),
        ).toThrow('阻断错误');
      }

      expect(transport.getTotalNetworkCalls()).toBe(0);
    } finally {
      await engine.dispose();
    }
  });

  it('Case 10: preserves local error messages, redacts secrets, halts on fatalAuthError, and omits title with originalProductId on chapter replace', async () => {
    expect(
      defaultFormatErrorMessage(new UploadEngineLocalError('缺少原始文件来源，请重新选择文件上传')),
    ).toBe('缺少原始文件来源，请重新选择文件上传');
    expect(
      defaultFormatErrorMessage(
        new Error('PUT //cos.example.com/a.webp?q-signature=abc123&x-cos-security-token=secret'),
      ),
    ).not.toContain('abc123');
    expect(
      defaultFormatErrorMessage(new Error('failed q-signature=secret123 x-cos-security-token=tok')),
    ).not.toContain('secret123');

    const transport = createInMemoryTransport();
    const importer = createChapterImporter();
    const completedEvents: Array<JobCompletedEvent> = [];
    const authEngine = createUploadEngine({
      transport,
      processorOverride: getNodeTestProcessor(),
      retryMinTimeoutMs: 5,
      isFatalAuthError: (err) => err instanceof XhrUploadError && err.status === 401,
      onJobCompleted: (event) => completedEvents.push(event),
    });

    try {
      const png = createSyntheticPng(24, 24);
      const makeZip = (title: string): File =>
        createFileFromBytes(buildRawZip([{ name: '001.png', data: png }]), `${title}.zip`);

      transport.setPutInterceptor(() => {
        throw new XhrUploadError('未授权', { kind: 'http', status: 401 });
      });

      const insp = await importer.inspect([makeZip('第1话'), makeZip('第2话')], {
        mode: 'work',
        workId: 66,
        contentType: ContentType.Manga,
      });
      const authJobId = await authEngine.enqueueChapters(
        importer.buildUploadPlan(insp.inspectionId, {
          selectedItemIds: insp.items.map((item) => item.itemId),
        }),
      );
      const failedAuthJob = await waitForJobState(
        authEngine,
        authJobId,
        (job) => job.status === 'failed',
      );
      expect(failedAuthJob.units[0]?.status).toBe('failed');
      expect(failedAuthJob.units[1]?.status).toBe('queued');
      expect(completedEvents.at(-1)?.fatalAuthError).toBe(true);
    } finally {
      await authEngine.dispose();
    }

    const replaceTransport = createInMemoryTransport();
    const replaceEngine = createUploadEngine({
      transport: replaceTransport,
      processorOverride: getNodeTestProcessor(),
      retryMinTimeoutMs: 5,
    });

    try {
      const png = createSyntheticPng(32, 32);
      const inspection = await importer.inspect([createFileFromBytes(png, '001.png')], {
        mode: 'work',
        workId: 77,
        contentType: ContentType.Manga,
        replaceChapterId: 404,
        replaceChapterTitle: '替换前旧快照标题',
      });
      const jobId = await replaceEngine.enqueueChapters(
        importer.buildUploadPlan(inspection.inspectionId, {
          selectedItemIds: [inspection.items[0]?.itemId ?? ''],
          autoPublish: false,
          publishWork: false,
        }),
      );

      const finalJob = await waitForJobState(
        replaceEngine,
        jobId,
        (job) => job.status === 'completed',
      );
      expect(finalJob.units[0]?.chapterId).toBe(404);
      expect(finalJob.units[0]?.originalProductId).toBe(4040);

      const initCalls = replaceTransport.getInitCalls();
      expect(initCalls).toHaveLength(1);
      expect('title' in (initCalls[0] ?? {})).toBe(false);
      expect(initCalls[0]?.targetChapterId).toBe(404);

      const commitCalls = replaceTransport.getCommitCalls();
      expect(commitCalls).toHaveLength(1);
      expect('title' in (commitCalls[0]?.input ?? {})).toBe(false);
      expect(commitCalls[0]?.input).toMatchObject({
        workId: 77,
        resourceId: 1,
        targetChapterId: 404,
        originalProductId: 4040,
        autoPublish: false,
        publishWork: false,
      });
    } finally {
      await replaceEngine.dispose();
    }
  });

  it('Case 11: prepareAsset preserves master resolution in Worker and uploadAsset({ profile }) skips compliant WebP while compressing oversized WebP & raw PNG', async () => {
    const transport = createInMemoryTransport();
    const baseProcessor = getNodeTestProcessor();
    const processImageSpy = vi.fn<ProcessorWorkerApi['processImage']>((request) =>
      baseProcessor.processImage(request),
    );
    const engine = createUploadEngine({
      transport,
      processorOverride: {
        processImage: processImageSpy,
        processNovelDocument: baseProcessor.processNovelDocument,
      },
      retryMinTimeoutMs: 5,
    });

    try {
      // 1. prepareAsset 一步裁切并保留母版分辨率（<=4096px 不缩），且纯本地预处理不触发 hasActiveUploads
      const rawCover = createFileFromBytes(
        createSyntheticPng(1200, 1200, { pattern: 'gradient' }),
        'cover.png',
        { type: 'image/png' },
      );
      let sawActiveDuringPrepare = false;
      processImageSpy.mockImplementationOnce(async (request) => {
        sawActiveDuringPrepare = engine.getSnapshot().hasActiveUploads;
        return baseProcessor.processImage(request);
      });
      const prepared = await engine.prepareAsset(rawCover, {
        profile: 'workCover',
        crop: { x: 100, y: 0, width: 834, height: 1200 },
        rotation: 0,
      });
      expect(sawActiveDuringPrepare).toBe(false);
      expect(prepared.ext).toBe('webp');
      expect(prepared.mimeType).toBe('image/webp');
      expect(prepared.width).toBe(834);
      expect(prepared.height).toBe(1200);
      expect(prepared.file.name).toBe('cover-cropped.webp');
      expect(prepared.size).toBe(prepared.file.size);
      expect(engine.getSnapshot().hasActiveUploads).toBe(false);

      // 2. 将已合规 WebP 交给 uploadAsset({ profile: 'workCover' }) 必须零重编直传（不调用 Worker）
      processImageSpy.mockClear();
      const uploadedPrepared = await engine.uploadAsset(prepared.file, {
        kind: AdminResourceUploadType.Cover,
        profile: 'workCover',
      });
      expect(uploadedPrepared.resourceId).toBe(1);
      expect(processImageSpy).not.toHaveBeenCalled();

      // 3. 超 4096px 静态 WebP（4200x3150）传 tagCover 必须经 Worker 兜底缩入 4096x3072 再直传
      const bigTagRgba = new Uint8ClampedArray(4200 * 3150 * 4);
      bigTagRgba.fill(180);
      const oversizedTagWebp = createFileFromBytes(
        await encodeNodeTestWebp(new ImageData(bigTagRgba, 4200, 3150), 90),
        'tag.webp',
        { type: 'image/webp' },
      );
      const uploadedTag = await engine.uploadAsset(oversizedTagWebp, {
        kind: AdminResourceUploadType.Cover,
        profile: 'tagCover',
      });
      expect(uploadedTag.resourceId).toBe(2);
      expect(processImageSpy).toHaveBeenCalledTimes(1);
      expect(processImageSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({ scope: 'single-asset', profile: 'tagCover' }),
      );

      // 4. 原始 PNG（1024x1024）传 adminAvatar 经 Worker 编为 1024x1024 高质母版 WebP
      const rawAvatar = createFileFromBytes(
        createSyntheticPng(1024, 1024, { pattern: 'gradient' }),
        'avatar.png',
        { type: 'image/png' },
      );
      const uploadedAvatar = await engine.uploadAsset(rawAvatar, {
        kind: AdminResourceUploadType.Avatar,
        profile: 'adminAvatar',
      });
      expect(uploadedAvatar.resourceId).toBe(3);
      expect(processImageSpy).toHaveBeenCalledTimes(2);
      expect(processImageSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({ scope: 'single-asset', profile: 'adminAvatar' }),
      );

      // 5. 纯色默认封面 PNG（1112x1600）必须始终产出 WebP，后续提交直传零二次进入 Worker；标题含小数点不误截断
      const solidDefaultCoverPng = createFileFromBytes(
        createSyntheticPng(1112, 1600, { pattern: 'solid' }),
        'default.png',
        { type: 'image/png' },
      );
      const preparedDefault = await engine.prepareAsset(solidDefaultCoverPng, {
        profile: 'workDefaultCover',
        outputFileName: 'Dr.STONE',
      });
      expect(preparedDefault.ext).toBe('webp');
      expect(preparedDefault.mimeType).toBe('image/webp');
      expect(preparedDefault.file.name).toBe('Dr.STONE.webp');
      expect(preparedDefault.width).toBe(1112);
      expect(preparedDefault.height).toBe(1600);

      processImageSpy.mockClear();
      const uploadedDefault = await engine.uploadAsset(preparedDefault.file, {
        kind: AdminResourceUploadType.Cover,
        profile: 'workCover',
      });
      expect(uploadedDefault.resourceId).toBe(4);
      expect(processImageSpy).not.toHaveBeenCalled();

      // 6. 单图资产（封面/头像）前置显式拒绝动图 WebP，零 Worker 派发
      const animWebp = createFileFromBytes(createAnimatedWebpFixture(800, 800), 'anim.webp', {
        type: 'image/webp',
      });
      await expect(
        engine.uploadAsset(animWebp, {
          kind: AdminResourceUploadType.Cover,
          profile: 'workCover',
        }),
      ).rejects.toThrow('动图 WebP');
      await expect(
        engine.prepareAsset(animWebp, {
          profile: 'workCover',
        }),
      ).rejects.toThrow('动图 WebP');
      expect(processImageSpy).not.toHaveBeenCalled();
    } finally {
      await engine.dispose();
    }
  }, 30_000);
});
