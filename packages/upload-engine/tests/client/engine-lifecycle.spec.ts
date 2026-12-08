import { describe, expect, it, vi } from 'vitest';

import {
  AdminResourceUploadType,
  ContentType,
  NOVEL_INDEX_FILENAME,
  NovelIndexSchema,
} from '@moelian/contracts/common';

import { createUploadEngine } from '../../src/client/engine.ts';
import { createMemoryIdbStore } from '../../src/client/idb-store.ts';
import { createMemoryOpfsStore, createUploadOpfsStore } from '../../src/client/opfs-store.ts';
import { defaultFormatErrorMessage, UploadEngineLocalError } from '../../src/client/transport.ts';
import type {
  AssetUploadProgressDetail,
  InspectionContext,
  JobCompletedEvent,
  UnitPromotedEvent,
  UnitSealedEvent,
  UploadEngine,
  UploadJobSnapshot,
} from '../../src/client/types.ts';
import { createAbortError, isUploadAbortError, XhrUploadError } from '../../src/client/xhr-put.ts';
import { probeImageDimensions } from '../../src/core/image-dimensions.ts';
import {
  buildRawZip,
  createDualFormatConflictFixture,
  createEncryptedZipFixture,
  createFake7zAsZipFixture,
  createFakeRarAsZipFixture,
  createFileFromBytes,
  createIllustratedEpubFixture,
  createLongStripPngFixture,
  createLongTxtFixture,
  createReleaseBundleZipFixture,
  createSyntheticPng,
  createThreeLevelNestedZipFixture,
  createUtf16NovelBundleFixture,
  createZipBombFixture,
} from '../fixtures/synthetic-builders.ts';
import { createInMemoryTransport } from './in-memory-transport.ts';
import { getNodeTestProcessor } from './setup-wasm.ts';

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

describe('Gate 2: createUploadEngine end-to-end headless lifecycle', () => {
  it('Case 1 (Scenario 1): 2-level STORE Zip-in-Zip release bundle with skip, tail flags preserved, and OPFS cleanup', async () => {
    const transport = createInMemoryTransport();
    const idbStore = createMemoryIdbStore();
    const opfsStore = createMemoryOpfsStore({ available: true });
    const sealedEvents: Array<UnitSealedEvent> = [];
    const completedEvents: Array<JobCompletedEvent> = [];

    const engine = createUploadEngine({
      transport,
      idbStore,
      opfsStore,
      processorOverride: getNodeTestProcessor(),
      retryMinTimeoutMs: 5,
      onUnitSealed: (event) => sealedEvents.push(event),
      onJobCompleted: (event) => completedEvents.push(event),
    });

    try {
      const bundle = createReleaseBundleZipFixture();
      const inspection = await engine.inspect([bundle], { mode: 'inbox' });
      expect(inspection.canCommit).toBe(true);
      expect(inspection.items).toHaveLength(3);
      expect(inspection.ignoredSystemFilesCount).toBe(4);
      expect(inspection.flaggedTailPageCount).toBe(2);

      const selected = inspection.items.filter((item) => !item.title.includes('捡垃圾'));
      expect(selected).toHaveLength(2);

      const jobId = await engine.commit(inspection.inspectionId, {
        selectedItemIds: selected.map((item) => item.itemId),
      });

      const finalJob = await waitForJobState(engine, jobId, (job) => job.status === 'completed');
      expect(finalJob.completedUnits).toBe(2);
      expect(finalJob.progressPercent).toBe(100);
      expect(finalJob.batchKey).not.toBeNull();
      expect(finalJob.sourceBundleName).toBe('汉化工房九九组261202发布.zip');
      expect(Object.is(engine.getSnapshot(), engine.getSnapshot())).toBe(true);

      const storedUnits = transport.getAllUnits();
      expect(storedUnits).toHaveLength(2);
      expect(storedUnits.some((unit) => unit.input.title.includes('捡垃圾'))).toBe(false);

      const workAUnit = storedUnits.find((unit) => unit.input.title.includes('作品A'));
      expect(workAUnit).toBeDefined();
      expect(workAUnit?.input.files).toHaveLength(4);
      const flaggedFiles = workAUnit?.input.files.filter(
        (file) => file.flaggedReason !== undefined,
      );
      expect(flaggedFiles).toHaveLength(2);
      expect(flaggedFiles?.map((file) => file.originalName)).toEqual([
        '999-Amor_.png',
        '999P-胡桃.jpg',
      ]);
      expect(workAUnit?.objects.size).toBe(4);

      for (const unit of finalJob.units) {
        expect(await opfsStore.readFile('default', unit.unitClientId, '000001.webp')).toBeNull();
      }

      expect(sealedEvents).toHaveLength(2);
      expect(completedEvents).toHaveLength(1);
      expect(completedEvents[0]?.status).toBe('completed');
      expect(completedEvents[0]?.completedUnits).toBe(2);
    } finally {
      await engine.dispose();
    }
  });

  it('Case 2 (Scenario 2): UTF-16 LE Chinese-numeral novel bundle with autoPromote, autoPublish, and publishWork only on last chapter', async () => {
    const transport = createInMemoryTransport();
    const idbStore = createMemoryIdbStore();
    const opfsStore = createMemoryOpfsStore({ available: true });
    const promotedEvents: Array<UnitPromotedEvent> = [];

    const engine = createUploadEngine({
      transport,
      idbStore,
      opfsStore,
      processorOverride: getNodeTestProcessor(),
      retryMinTimeoutMs: 5,
      onUnitPromoted: (event) => promotedEvents.push(event),
    });

    try {
      const bundle = createUtf16NovelBundleFixture();
      const inspection = await engine.inspect([bundle], {
        mode: 'work',
        workId: 77,
        contentType: ContentType.Novel,
      });

      const jobId = await engine.commit(inspection.inspectionId, {
        selectedItemIds: inspection.items.map((item) => item.itemId),
        autoPromote: true,
        autoPublish: true,
        publishWork: true,
      });

      const finalJob = await waitForJobState(engine, jobId, (job) => job.status === 'completed');
      expect(finalJob.completedUnits).toBe(5);
      expect(promotedEvents).toHaveLength(5);

      const promoteCalls = transport.getPromoteCalls();
      expect(promoteCalls).toHaveLength(5);
      expect(promoteCalls.map((call) => call.input.title)).toEqual([
        '第一章',
        '第二章',
        '第十章',
        '第二十二章',
        '（番外）-第一卷-第一章',
      ]);
      expect(promoteCalls.every((call) => call.input.version === 2)).toBe(true);
      expect(promoteCalls.every((call) => call.input.autoPublish === true)).toBe(true);
      expect(promoteCalls.map((call) => call.input.publishWork)).toEqual([
        false,
        false,
        false,
        false,
        true,
      ]);

      for (const unit of transport.getAllUnits()) {
        const rawIndex = unit.objects.get(NOVEL_INDEX_FILENAME);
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

  it('Case 3: dual-format conflict rejection & docx choice, illustrated EPUB, and long TXT regex split commit', async () => {
    const transport = createInMemoryTransport();
    const engine = createUploadEngine({
      transport,
      idbStore: createMemoryIdbStore(),
      opfsStore: createMemoryOpfsStore({ available: true }),
      processorOverride: getNodeTestProcessor(),
      retryMinTimeoutMs: 5,
    });

    try {
      const conflictInspection = await engine.inspect(createDualFormatConflictFixture(), {
        mode: 'work',
        workId: 5,
        contentType: ContentType.Novel,
      });
      expect(conflictInspection.conflicts).toHaveLength(1);

      await expect(
        engine.commit(conflictInspection.inspectionId, {
          selectedItemIds: conflictInspection.items.map((item) => item.itemId),
        }),
      ).rejects.toThrow('同时存在 .txt 与 .docx');

      const conflictJobId = await engine.commit(conflictInspection.inspectionId, {
        selectedItemIds: conflictInspection.items.map((item) => item.itemId),
        conflictResolution: { global: 'docx' },
      });
      await waitForJobState(engine, conflictJobId, (job) => job.status === 'completed');

      const docxUnit = transport.getAllUnits().find((u) => u.input.title === '第一章');
      expect(docxUnit?.objects.has(NOVEL_INDEX_FILENAME)).toBe(true);
      expect(docxUnit?.objects.has('placeholder_1.png')).toBe(true);
      expect(docxUnit?.objects.has('placeholder_2.png')).toBe(true);

      const epubInspection = await engine.inspect([createIllustratedEpubFixture()], {
        mode: 'work',
        workId: 5,
        contentType: ContentType.Novel,
      });
      const epubJobId = await engine.commit(epubInspection.inspectionId, {
        selectedItemIds: epubInspection.items.map((item) => item.itemId),
      });
      await waitForJobState(engine, epubJobId, (job) => job.status === 'completed');
      const epubUnit = transport.getAllUnits().find((u) => u.input.title.includes('轻小说合集'));
      expect(epubUnit?.objects.has('placeholder_1.png')).toBe(true);

      const longTxtInspection = await engine.inspect([createLongTxtFixture()], {
        mode: 'work',
        workId: 5,
        contentType: ContentType.Novel,
      });
      const customPreview = await engine.previewTxtSplit(
        longTxtInspection.inspectionId,
        '^### .+$',
      );
      expect(customPreview.isValidPattern).toBe(true);
      expect(customPreview.chapters).toHaveLength(2);

      const splitJobId = await engine.commit(longTxtInspection.inspectionId, {
        selectedItemIds: [longTxtInspection.items[0]?.itemId ?? ''],
      });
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
    const engine = createUploadEngine({
      transport,
      idbStore: createMemoryIdbStore(),
      opfsStore: createMemoryOpfsStore({ available: true }),
      processorOverride: getNodeTestProcessor(),
      retryMinTimeoutMs: 5,
    });

    try {
      const longStrip = createLongStripPngFixture();
      const inspection = await engine.inspect([longStrip], {
        mode: 'work',
        workId: 9,
        contentType: ContentType.Manga,
      });
      const jobId = await engine.commit(inspection.inspectionId, {
        selectedItemIds: [inspection.items[0]?.itemId ?? ''],
      });

      const finalJob = await waitForJobState(engine, jobId, (job) => job.status === 'completed');
      expect(finalJob.units[0]?.pageCount).toBe(5);

      const unit = transport.getAllUnits()[0];
      expect(unit).toBeDefined();
      const expectedNames = [
        '000001.webp',
        '000002.webp',
        '000003.webp',
        '000004.webp',
        '000005.webp',
      ];
      expect([...(unit?.objects.keys() ?? [])]).toEqual(expectedNames);
      for (const name of expectedNames) {
        const bytes = unit?.objects.get(name);
        expect(bytes).toBeDefined();
        expect(bytes ? probeImageDimensions(bytes) : null).toEqual({ width: 1000, height: 4000 });
      }
    } finally {
      await engine.dispose();
    }
  });

  it('Case 5: single-chapter failure isolation, selective retry, pause/resume, cancel+discard, and dismiss', async () => {
    const transport = createInMemoryTransport();
    const opfsStore = createMemoryOpfsStore({ available: true });
    const completedEvents: Array<JobCompletedEvent> = [];
    const engine = createUploadEngine({
      transport,
      idbStore: createMemoryIdbStore(),
      opfsStore,
      processorOverride: getNodeTestProcessor(),
      retryMinTimeoutMs: 5,
      onJobCompleted: (event) => completedEvents.push(event),
    });

    try {
      const png = createSyntheticPng(32, 32);
      const makeZip = (title: string): File =>
        createFileFromBytes(buildRawZip([{ name: '001.png', data: png }]), `${title}.zip`);

      transport.setPutInterceptor((ctx) => {
        if (ctx.unitId === 'unit-2') {
          throw new XhrUploadError('模拟第 2 章失败', { kind: 'http', status: 400 });
        }
      });

      const inspection = await engine.inspect(
        [makeZip('第1话'), makeZip('第2话'), makeZip('第3话')],
        {
          mode: 'work',
          workId: 12,
          contentType: ContentType.Manga,
        },
      );

      const jobId = await engine.commit(inspection.inspectionId, {
        selectedItemIds: inspection.items.map((item) => item.itemId),
      });

      const partialJob = await waitForJobState(
        engine,
        jobId,
        (job) => job.status === 'partial-failed',
      );
      expect(partialJob.completedUnits).toBe(2);
      expect(partialJob.failedUnits).toBe(1);
      expect(partialJob.capabilities.canRetry).toBe(true);
      expect(partialJob.units.map((u) => u.status)).toEqual(['ready', 'failed', 'ready']);

      const unit1PutsBeforeRetry = transport.getPutCallCount('unit-1');
      const unit3PutsBeforeRetry = transport.getPutCallCount('unit-3');

      transport.setPutInterceptor(undefined);
      await engine.control(jobId, 'retry');
      const retriedJob = await waitForJobState(engine, jobId, (job) => job.status === 'completed');
      expect(retriedJob.completedUnits).toBe(3);
      expect(transport.getPutCallCount('unit-1')).toBe(unit1PutsBeforeRetry);
      expect(transport.getPutCallCount('unit-3')).toBe(unit3PutsBeforeRetry);

      // 已完成作业重复调用 cancel 严格幂等（不篡改状态也不二次触发 onJobCompleted）
      const completedCountBefore = completedEvents.length;
      await engine.control(jobId, 'cancel');
      expect(engine.getSnapshot().jobs.find((j) => j.jobId === jobId)?.status).toBe('completed');
      expect(completedEvents).toHaveLength(completedCountBefore);

      await engine.control(jobId, 'dismiss');
      expect(engine.getSnapshot().jobs.find((j) => j.jobId === jobId)).toBeUndefined();

      const pauseGate = Promise.withResolvers<void>();
      let pausedOnce = false;
      transport.setPutInterceptor(async (ctx) => {
        if (!pausedOnce && ctx.storageName === '000001.webp') {
          pausedOnce = true;
          pauseGate.resolve();
          await new Promise<void>((_res, rej) => {
            ctx.signal?.addEventListener('abort', () => {
              rej(createAbortError('paused'));
            });
          });
        }
      });

      const insp2 = await engine.inspect([makeZip('暂停测试话')], {
        mode: 'work',
        workId: 12,
        contentType: ContentType.Manga,
      });
      const job2Id = await engine.commit(insp2.inspectionId, {
        selectedItemIds: [insp2.items[0]?.itemId ?? ''],
      });
      await pauseGate.promise;
      await engine.control(job2Id, 'pause');
      expect(engine.getSnapshot().jobs.find((j) => j.jobId === job2Id)?.status).toBe('paused');

      const eventsBeforeCancel = completedEvents.length;
      await Promise.all([engine.control(job2Id, 'cancel'), engine.control(job2Id, 'cancel')]);
      const cancelledJob = engine.getSnapshot().jobs.find((j) => j.jobId === job2Id);
      expect(cancelledJob?.status).toBe('cancelled');
      expect(completedEvents).toHaveLength(eventsBeforeCancel + 1);
      expect(transport.getDiscardedUnitIds()).toHaveLength(1);
      const cancelledUnitId = cancelledJob?.units[0]?.unitClientId ?? '';
      expect(await opfsStore.readFile('default', cancelledUnitId, '000001.webp')).toBeNull();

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
      const insp3 = await engine.inspect([makeZip('恢复测试话')], {
        mode: 'work',
        workId: 12,
        contentType: ContentType.Manga,
      });
      const job3Id = await engine.commit(insp3.inspectionId, {
        selectedItemIds: [insp3.items[0]?.itemId ?? ''],
      });
      await resumeGate.promise;
      transport.setPutInterceptor(undefined);
      await Promise.all([engine.control(job3Id, 'pause'), engine.control(job3Id, 'resume')]);
      const resumedJob = await waitForJobState(engine, job3Id, (job) => job.status === 'completed');
      expect(resumedJob.completedUnits).toBe(1);
    } finally {
      await engine.dispose();
    }
  });

  it('Case 6: coalesces 3 concurrent 60s+ presigned refreshes into a single getStagingUnit call (single-flight)', async () => {
    let virtualNow = 1_000_000;
    const transport = createInMemoryTransport({ now: () => virtualNow });
    const engine = createUploadEngine({
      transport,
      idbStore: createMemoryIdbStore(),
      opfsStore: createMemoryOpfsStore({ available: true }),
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

      const origGet = transport.getStagingUnit.bind(transport);
      vi.spyOn(transport, 'getStagingUnit').mockImplementation(async (unitId, signal) => {
        await new Promise((resolve) => {
          setTimeout(resolve, 20);
        });
        return origGet(unitId, signal);
      });

      const inspection = await engine.inspect(files, {
        mode: 'work',
        workId: 20,
        contentType: ContentType.Manga,
      });
      const jobId = await engine.commit(inspection.inspectionId, {
        selectedItemIds: [inspection.items[0]?.itemId ?? ''],
      });

      const finalJob = await waitForJobState(engine, jobId, (job) => job.status === 'completed');
      expect(finalJob.completedUnits).toBe(1);
      expect(transport.getStagingUnitCallCount()).toBe(1);
    } finally {
      await engine.dispose();
    }
  });

  it('Case 7: OPFS + IDB crash/refresh zero-reselect resume skips already uploaded pages and clears OPFS on seal', async () => {
    const transport = createInMemoryTransport();
    const sharedIdb = createMemoryIdbStore();
    const sharedOpfs = createMemoryOpfsStore({ available: true });
    const png = createSyntheticPng(32, 32);
    const fivePages = [1, 2, 3, 4, 5].map((idx) => createFileFromBytes(png, `00${idx}.png`));

    let completedPuts = 0;
    const twoUploaded = Promise.withResolvers<void>();
    const holdRemaining = Promise.withResolvers<void>();

    transport.setPutInterceptor(async (ctx) => {
      if (ctx.storageName !== '000001.webp' && ctx.storageName !== '000002.webp') {
        await new Promise<void>((resolve, reject) => {
          ctx.signal?.addEventListener('abort', () => {
            reject(createAbortError('tab crashed'));
          });
          void holdRemaining.promise.then(resolve);
        });
      }
    });
    transport.setAfterPutHook(() => {
      completedPuts += 1;
      if (completedPuts === 2) {
        twoUploaded.resolve();
      }
    });

    const engine1 = createUploadEngine({
      transport,
      idbStore: sharedIdb,
      opfsStore: sharedOpfs,
      processorOverride: getNodeTestProcessor(),
      retryMinTimeoutMs: 5,
    });

    const inspection = await engine1.inspect(fivePages, {
      mode: 'work',
      workId: 33,
      contentType: ContentType.Manga,
    });
    const jobId = await engine1.commit(inspection.inspectionId, {
      selectedItemIds: [inspection.items[0]?.itemId ?? ''],
    });

    await twoUploaded.promise;
    await waitForJobState(engine1, jobId, (job) => (job.units[0]?.uploadedFiles ?? 0) === 2);
    const unitClientId = engine1.getSnapshot().jobs[0]?.units[0]?.unitClientId ?? '';
    await engine1.dispose();

    expect(transport.getPutCallCount('unit-1')).toBe(2);
    expect(await sharedOpfs.readFile('default', unitClientId, '000003.webp')).not.toBeNull();

    transport.setPutInterceptor(undefined);
    transport.setAfterPutHook(undefined);
    holdRemaining.resolve();

    const engine2 = createUploadEngine({
      transport,
      idbStore: sharedIdb,
      opfsStore: sharedOpfs,
      processorOverride: getNodeTestProcessor(),
      retryMinTimeoutMs: 5,
    });

    try {
      await engine2.restorePendingJobs({ autoResume: false });
      expect(engine2.getSnapshot().restoredPendingCount).toBe(1);
      expect(engine2.getSnapshot().jobs[0]?.status).toBe('paused');
      expect(engine2.getSnapshot().jobs[0]?.capabilities.canResume).toBe(true);

      await engine2.control(jobId, 'resume');
      expect(engine2.getSnapshot().restoredPendingCount).toBe(0);

      const finalJob = await waitForJobState(engine2, jobId, (job) => job.status === 'completed');
      expect(finalJob.completedUnits).toBe(1);
      expect(finalJob.units[0]?.pageCount).toBe(5);
      expect(transport.getPutCallCount('unit-1')).toBe(5);
      expect(transport.getPutCallCount('unit-1', '000001.webp')).toBe(1);
      expect(transport.getPutCallCount('unit-1', '000002.webp')).toBe(1);
      expect(await sharedOpfs.readFile('default', unitClientId, '000003.webp')).toBeNull();
    } finally {
      await engine2.dispose();
    }
  });

  it('Case 8: smoothly degrades when OPFS throws SecurityError while completing upload and seal', async () => {
    const transport = createInMemoryTransport();
    const unavailableOpfs = createUploadOpfsStore({
      getRootDirectory: async () => {
        throw new DOMException('Private browsing OPFS blocked', 'SecurityError');
      },
    });

    const engine = createUploadEngine({
      transport,
      idbStore: createMemoryIdbStore(),
      opfsStore: unavailableOpfs,
      processorOverride: getNodeTestProcessor(),
      retryMinTimeoutMs: 5,
    });

    try {
      const pngFile = createFileFromBytes(createSyntheticPng(32, 32), '001.png');
      const inspection = await engine.inspect([pngFile], {
        mode: 'work',
        workId: 40,
        contentType: ContentType.Manga,
      });
      const jobId = await engine.commit(inspection.inspectionId, {
        selectedItemIds: [inspection.items[0]?.itemId ?? ''],
      });

      const finalJob = await waitForJobState(engine, jobId, (job) => job.status === 'completed');
      expect(engine.getSnapshot().opfsAvailable).toBe(false);
      expect(finalJob.completedUnits).toBe(1);
      expect(transport.getAllUnits()[0]?.status).toBe('Ready');
    } finally {
      await engine.dispose();
    }
  });

  it('Case 9: uploadAsset magic anti-spoof, WebP encode, progress/speed, verify, abort, hasActiveUploads, and namespace isolation', async () => {
    let clock = 10_000;
    const transport = createInMemoryTransport({ now: () => clock });
    const sharedIdb = createMemoryIdbStore();
    const sharedOpfs = createMemoryOpfsStore({ available: true });
    let currentNamespace = 'admin-1';

    const engine = createUploadEngine({
      transport,
      idbStore: sharedIdb,
      opfsStore: sharedOpfs,
      processorOverride: getNodeTestProcessor(),
      getSessionNamespace: () => currentNamespace,
      retryMinTimeoutMs: 5,
      now: () => clock,
    });

    try {
      const spoofed = createFileFromBytes(new TextEncoder().encode('not-an-image'), 'fake.png');
      await expect(
        engine.uploadAsset(spoofed, { kind: AdminResourceUploadType.Cover }),
      ).rejects.toThrow('魔数校验未通过');

      const coverPng = createFileFromBytes(createSyntheticPng(120, 120), 'cover.png', {
        type: 'image/png',
      });
      const progressPoints: Array<{
        readonly pct: number;
        readonly detail: AssetUploadProgressDetail;
      }> = [];
      let sawActiveDuringAsset = false;

      transport.setPutInterceptor(() => {
        sawActiveDuringAsset = engine.getSnapshot().hasActiveUploads;
        clock += 500;
      });

      const assetRes = await engine.uploadAsset(coverPng, {
        kind: AdminResourceUploadType.Cover,
        encodeWebp: true,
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
      });
      await inFlightStarted.promise;
      expect(engine.getSnapshot().hasActiveUploads).toBe(true);
      await engine.resetSession();
      const resetErr = await sessionAssetPromise.catch((error: unknown) => error);
      expect(isUploadAbortError(resetErr)).toBe(true);
      expect(engine.getSnapshot().hasActiveUploads).toBe(false);

      await sharedIdb.putJob({
        jobId: 'admin-1-pending',
        namespace: 'admin-1',
        mode: 'inbox',
        batchKey: 'b1',
        sourceBundleName: 'bundle.zip',
        workId: null,
        replaceChapterId: null,
        autoPromote: false,
        autoPublish: false,
        publishWork: false,
        createdAt: clock,
        status: 'paused',
        error: null,
        units: [
          {
            unitClientId: 'u-admin-1',
            requestId: 'r-admin-1',
            stagingUnitId: null,
            version: null,
            title: '第1话',
            contentType: ContentType.Manga,
            sortHint: 0,
            sealed: false,
            opfsStaged: true,
            files: [],
            uploadedFileNames: [],
            status: 'queued',
            chapterId: null,
            pageCount: null,
            wordCount: null,
            published: false,
            needsReselect: false,
            error: null,
          },
        ],
      });

      currentNamespace = 'admin-2';
      await engine.restorePendingJobs({ autoResume: false });
      expect(engine.getSnapshot().jobs).toHaveLength(0);
    } finally {
      await engine.dispose();
    }
  });

  it('Case 10: rejects all 7 malformed/malicious inputs at inspect() with canCommit=false and zero network calls', async () => {
    const transport = createInMemoryTransport();
    const engine = createUploadEngine({
      transport,
      idbStore: createMemoryIdbStore(),
      opfsStore: createMemoryOpfsStore({ available: true }),
      processorOverride: getNodeTestProcessor(),
    });

    try {
      const png = createSyntheticPng(16, 16);
      const cases: ReadonlyArray<{
        readonly files: ReadonlyArray<File>;
        readonly context: InspectionContext;
      }> = [
        { files: [createThreeLevelNestedZipFixture()], context: { mode: 'inbox' } },
        { files: [createFakeRarAsZipFixture()], context: { mode: 'inbox' } },
        { files: [createFake7zAsZipFixture()], context: { mode: 'inbox' } },
        {
          files: [createZipBombFixture()],
          context: { mode: 'work', workId: 1, contentType: ContentType.Manga },
        },
        {
          files: [createEncryptedZipFixture()],
          context: { mode: 'work', workId: 1, contentType: ContentType.Manga },
        },
        {
          files: [
            createFileFromBytes(png, '01.png', { relativePath: '根/01.png' }),
            createFileFromBytes(png, '02.png', { relativePath: '根/第1话/02.png' }),
          ],
          context: { mode: 'work', workId: 1, contentType: ContentType.Manga },
        },
        {
          files: [
            createFileFromBytes(buildRawZip([{ name: '01.png', data: png }]), '第1话.zip'),
            createFileFromBytes(buildRawZip([{ name: '01.png', data: png }]), '第2话.zip'),
          ],
          context: {
            mode: 'work',
            workId: 1,
            contentType: ContentType.Manga,
            replaceChapterId: 88,
          },
        },
      ];

      for (const testCase of cases) {
        const res = await engine.inspect(testCase.files, testCase.context);
        expect(res.canCommit).toBe(false);
        expect(res.errors.length).toBeGreaterThan(0);
        await expect(
          engine.commit(res.inspectionId, { selectedItemIds: ['item_1'] }),
        ).rejects.toThrow('阻断错误');
      }

      expect(transport.getTotalNetworkCalls()).toBe(0);
    } finally {
      await engine.dispose();
    }
  });

  it('Regression: sealed autoPromote units survive promote failure retry, mid-promote pause/resume/cancel, and crash restore without needsReselect', async () => {
    const transport = createInMemoryTransport();
    const sharedIdb = createMemoryIdbStore();
    const sharedOpfs = createMemoryOpfsStore({ available: true });
    const png = createSyntheticPng(32, 32);

    const engine = createUploadEngine({
      transport,
      idbStore: sharedIdb,
      opfsStore: sharedOpfs,
      processorOverride: getNodeTestProcessor(),
      retryMinTimeoutMs: 5,
    });

    try {
      // A: promote 失败 -> retry 直接转正且不触发 needsReselect
      let failPromoteOnce = true;
      transport.setPromoteInterceptor(() => {
        if (failPromoteOnce) {
          failPromoteOnce = false;
          throw new XhrUploadError('模拟转正冲突', { kind: 'http', status: 409 });
        }
      });

      const inspA = await engine.inspect([createFileFromBytes(png, '001.png')], {
        mode: 'work',
        workId: 50,
        contentType: ContentType.Manga,
      });
      const jobA = await engine.commit(inspA.inspectionId, {
        selectedItemIds: [inspA.items[0]?.itemId ?? ''],
        autoPromote: true,
      });

      const failedA = await waitForJobState(engine, jobA, (job) => job.status === 'failed');
      expect(failedA.units[0]?.needsReselect).toBe(false);
      expect(failedA.capabilities.canRetry).toBe(true);

      await engine.control(jobA, 'retry');
      const completedA = await waitForJobState(engine, jobA, (job) => job.status === 'completed');
      expect(completedA.units[0]?.status).toBe('promoted');
      expect(transport.getPutCallCount('unit-1')).toBe(1);

      // B: promoting 中途 pause -> cancel 绝不 discard 服务端已 Ready 的暂存单元
      const promoteStarted = Promise.withResolvers<void>();
      transport.setPromoteInterceptor(async (_unitId, _input, signal) => {
        promoteStarted.resolve();
        await new Promise<void>((_res, rej) => {
          signal?.addEventListener('abort', () => {
            rej(createAbortError('paused during promote'));
          });
        });
      });

      const inspB = await engine.inspect([createFileFromBytes(png, '001.png')], {
        mode: 'work',
        workId: 50,
        contentType: ContentType.Manga,
      });
      const jobB = await engine.commit(inspB.inspectionId, {
        selectedItemIds: [inspB.items[0]?.itemId ?? ''],
        autoPromote: true,
      });
      await promoteStarted.promise;
      await engine.control(jobB, 'pause');
      expect(engine.getSnapshot().jobs.find((j) => j.jobId === jobB)?.units[0]?.status).toBe(
        'ready',
      );
      await engine.control(jobB, 'cancel');
      expect(transport.getDiscardedUnitIds()).toEqual([]);

      // C: seal 后（OPFS 已删）崩溃恢复 -> autoPromote 直接续跑 promote 成功
      const crashInPromote = Promise.withResolvers<void>();
      transport.setPromoteInterceptor(async (_unitId, _input, signal) => {
        crashInPromote.resolve();
        await new Promise<void>((_res, rej) => {
          signal?.addEventListener('abort', () => {
            rej(createAbortError('tab crashed during promote'));
          });
        });
      });

      const inspC = await engine.inspect([createFileFromBytes(png, '001.png')], {
        mode: 'work',
        workId: 50,
        contentType: ContentType.Manga,
      });
      const jobC = await engine.commit(inspC.inspectionId, {
        selectedItemIds: [inspC.items[0]?.itemId ?? ''],
        autoPromote: true,
      });
      await crashInPromote.promise;
      await engine.dispose();

      transport.setPromoteInterceptor(undefined);
      const engine2 = createUploadEngine({
        transport,
        idbStore: sharedIdb,
        opfsStore: sharedOpfs,
        processorOverride: getNodeTestProcessor(),
        retryMinTimeoutMs: 5,
      });
      try {
        await engine2.restorePendingJobs({ autoResume: true });
        const restoredC = await waitForJobState(engine2, jobC, (job) => job.status === 'completed');
        expect(restoredC.units[0]?.status).toBe('promoted');
      } finally {
        await engine2.dispose();
      }
    } finally {
      await engine.dispose();
    }
  });

  it('Regression: local diagnostic messages are preserved, URL/token secrets redacted, fatalAuthError halts job, and restorePendingJobs handles all-done / partial-failed / terminal-failed accurately', async () => {
    expect(
      defaultFormatErrorMessage(
        new UploadEngineLocalError('本地断点文件缺失，请重新选择原文件上传'),
      ),
    ).toBe('本地断点文件缺失，请重新选择原文件上传');
    expect(
      defaultFormatErrorMessage(
        new Error('PUT //cos.example.com/a.webp?q-signature=abc123&x-cos-security-token=secret'),
      ),
    ).not.toContain('abc123');
    expect(
      defaultFormatErrorMessage(new Error('failed q-signature=secret123 x-cos-security-token=tok')),
    ).not.toContain('secret123');

    const transport = createInMemoryTransport();
    const sharedIdb = createMemoryIdbStore();
    const sharedOpfs = createMemoryOpfsStore({ available: true });
    const completedEvents: Array<JobCompletedEvent> = [];

    // 1. fatalAuthError 熔断整作业（第 2 章不再执行）
    const authEngine = createUploadEngine({
      transport,
      idbStore: sharedIdb,
      opfsStore: sharedOpfs,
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

      const insp = await authEngine.inspect([makeZip('第1话'), makeZip('第2话')], {
        mode: 'work',
        workId: 66,
        contentType: ContentType.Manga,
      });
      const authJobId = await authEngine.commit(insp.inspectionId, {
        selectedItemIds: insp.items.map((item) => item.itemId),
      });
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

    // 2. restorePendingJobs 三种边界记录：全完成陈旧记录 / 部分完成缺缓存 / 已终态失败不自动重跑
    const restoreIdb = createMemoryIdbStore();
    const restoreOpfs = createMemoryOpfsStore({ available: true });

    await restoreIdb.putJob({
      jobId: 'stale-all-done',
      namespace: 'default',
      mode: 'inbox',
      batchKey: null,
      sourceBundleName: null,
      workId: null,
      replaceChapterId: null,
      autoPromote: false,
      autoPublish: false,
      publishWork: false,
      createdAt: 1,
      status: 'running',
      error: null,
      units: [
        {
          unitClientId: 'u-done',
          requestId: 'r-done',
          stagingUnitId: 's-done',
          version: 2,
          title: '已完成章节',
          contentType: ContentType.Manga,
          sortHint: 0,
          sealed: true,
          opfsStaged: false,
          files: [],
          uploadedFileNames: [],
          status: 'ready',
          chapterId: null,
          pageCount: 1,
          wordCount: null,
          published: false,
          needsReselect: false,
          error: null,
        },
      ],
    });

    await restoreIdb.putJob({
      jobId: 'partial-lost-opfs',
      namespace: 'default',
      mode: 'inbox',
      batchKey: null,
      sourceBundleName: null,
      workId: null,
      replaceChapterId: null,
      autoPromote: false,
      autoPublish: false,
      publishWork: false,
      createdAt: 2,
      status: 'running',
      error: null,
      units: [
        {
          unitClientId: 'u-ok',
          requestId: 'r-ok',
          stagingUnitId: 's-ok',
          version: 2,
          title: '第1话',
          contentType: ContentType.Manga,
          sortHint: 0,
          sealed: true,
          opfsStaged: false,
          files: [],
          uploadedFileNames: [],
          status: 'ready',
          chapterId: null,
          pageCount: 1,
          wordCount: null,
          published: false,
          needsReselect: false,
          error: null,
        },
        {
          unitClientId: 'u-missing',
          requestId: 'r-missing',
          stagingUnitId: null,
          version: null,
          title: '第2话',
          contentType: ContentType.Manga,
          sortHint: 1,
          sealed: false,
          opfsStaged: false,
          files: [],
          uploadedFileNames: [],
          status: 'queued',
          chapterId: null,
          pageCount: null,
          wordCount: null,
          published: false,
          needsReselect: false,
          error: null,
        },
      ],
    });

    await restoreOpfs.writeFile('default', 'u-term-fail', '000001.webp', new Blob(['x']));
    await restoreIdb.putJob({
      jobId: 'terminal-failed-job',
      namespace: 'default',
      mode: 'inbox',
      batchKey: null,
      sourceBundleName: null,
      workId: null,
      replaceChapterId: null,
      autoPromote: false,
      autoPublish: false,
      publishWork: false,
      createdAt: 3,
      status: 'failed',
      error: '章节标题与已有章节冲突',
      units: [
        {
          unitClientId: 'u-term-fail',
          requestId: 'r-term-fail',
          stagingUnitId: null,
          version: null,
          title: '冲突话',
          contentType: ContentType.Manga,
          sortHint: 0,
          sealed: false,
          opfsStaged: true,
          files: [
            {
              fileId: 'f1',
              storageName: '000001.webp',
              originalName: '001.png',
              size: 1,
              kept: true,
            },
          ],
          uploadedFileNames: [],
          status: 'failed',
          chapterId: null,
          pageCount: null,
          wordCount: null,
          published: false,
          needsReselect: false,
          error: '章节标题与已有章节冲突',
        },
      ],
    });

    const restoreTransport = createInMemoryTransport();
    const restoreEngine = createUploadEngine({
      transport: restoreTransport,
      idbStore: restoreIdb,
      opfsStore: restoreOpfs,
      processorOverride: getNodeTestProcessor(),
    });
    try {
      await restoreEngine.restorePendingJobs({ autoResume: true });
      expect(await restoreIdb.getJob('stale-all-done')).toBeUndefined();
      expect(
        restoreEngine.getSnapshot().jobs.find((j) => j.jobId === 'stale-all-done'),
      ).toBeUndefined();

      const partial = restoreEngine.getSnapshot().jobs.find((j) => j.jobId === 'partial-lost-opfs');
      expect(partial?.status).toBe('partial-failed');

      const termFailed = restoreEngine
        .getSnapshot()
        .jobs.find((j) => j.jobId === 'terminal-failed-job');
      expect(termFailed?.status).toBe('failed');
      expect(termFailed?.units[0]?.error).toBe('章节标题与已有章节冲突');
      expect(restoreTransport.getTotalNetworkCalls()).toBe(0);
    } finally {
      await restoreEngine.dispose();
    }
  });

  it('Regression: replaceChapterId autoPromote omits title so concurrent chapter renames are preserved', async () => {
    const transport = createInMemoryTransport();
    const engine = createUploadEngine({
      transport,
      idbStore: createMemoryIdbStore(),
      opfsStore: createMemoryOpfsStore({ available: true }),
      processorOverride: getNodeTestProcessor(),
      retryMinTimeoutMs: 5,
    });

    try {
      const png = createSyntheticPng(32, 32);
      const inspection = await engine.inspect([createFileFromBytes(png, '001.png')], {
        mode: 'work',
        workId: 77,
        contentType: ContentType.Manga,
        replaceChapterId: 404,
        replaceChapterTitle: '替换前旧快照标题',
      });
      const jobId = await engine.commit(inspection.inspectionId, {
        selectedItemIds: [inspection.items[0]?.itemId ?? ''],
        autoPromote: true,
        autoPublish: false,
        publishWork: false,
      });

      const finalJob = await waitForJobState(engine, jobId, (job) => job.status === 'completed');
      expect(finalJob.units[0]?.chapterId).toBe(404);

      const promoteCalls = transport.getPromoteCalls();
      expect(promoteCalls).toHaveLength(1);
      expect(promoteCalls[0]?.input).toEqual({
        version: 2,
        workId: 77,
        targetChapterId: 404,
        autoPublish: false,
        publishWork: false,
      });
      expect('title' in (promoteCalls[0]?.input ?? {})).toBe(false);
    } finally {
      await engine.dispose();
    }
  });

  it('appendStagingPages encodes, sorts, flags tails, runs beforePresign after validation, and rejects non-image inputs before touching state', async () => {
    const transport = createInMemoryTransport();
    const engine = createUploadEngine({
      transport,
      idbStore: createMemoryIdbStore(),
      opfsStore: createMemoryOpfsStore({ available: true }),
      processorOverride: getNodeTestProcessor(),
      retryMinTimeoutMs: 5,
    });

    try {
      const png = createSyntheticPng(32, 32);
      const inspection = await engine.inspect(
        [createFileFromBytes(png, '001.png', { relativePath: '补页测试话/001.png' })],
        { mode: 'inbox' },
      );
      const jobId = await engine.commit(inspection.inspectionId, {
        selectedItemIds: [inspection.items[0]?.itemId ?? ''],
      });
      const doneJob = await waitForJobState(engine, jobId, (job) => job.status === 'completed');
      const unitId = doneJob.units[0]?.stagingUnitId ?? '';
      expect(unitId.length).toBeGreaterThan(0);

      const beforePresignOnInvalid = vi.fn<() => Promise<number | null>>(async () => 2);
      const zipInput = createFileFromBytes(buildRawZip([{ name: '001.png', data: png }]), 'a.zip');
      await expect(
        engine.appendStagingPages(unitId, [zipInput], {
          version: 2,
          beforePresign: beforePresignOnInvalid,
        }),
      ).rejects.toThrow('原地补页仅支持图片文件');
      expect(beforePresignOnInvalid).not.toHaveBeenCalled();

      const folderInput = createFileFromBytes(png, '002.png', { relativePath: '某目录/002.png' });
      await expect(
        engine.appendStagingPages(unitId, [folderInput], {
          version: 2,
          beforePresign: beforePresignOnInvalid,
        }),
      ).rejects.toThrow('导入文件夹请拖入左侧收稿队列');
      expect(beforePresignOnInvalid).not.toHaveBeenCalled();

      const phases: Array<string> = [];
      const beforePresign = vi.fn<() => Promise<number | null>>(async () => 2);
      const result = await engine.appendStagingPages(
        unitId,
        [
          createFileFromBytes(png, '999-promo.png'),
          createFileFromBytes(png, '10.png'),
          createFileFromBytes(png, '2.png'),
        ],
        {
          version: 1,
          existingFileCount: 1,
          beforePresign,
          onProgress: (progress) => {
            phases.push(progress.phase);
          },
        },
      );

      expect(beforePresign).toHaveBeenCalledTimes(1);
      expect(result.unitId).toBe(unitId);
      expect(result.version).toBe(3);
      expect(result.pageCount).toBe(4);
      expect(result.appendedCount).toBe(3);
      expect(result.flaggedCount).toBe(1);
      expect(result.appendedFileIds).toHaveLength(3);
      expect(phases).toContain('processing');
      expect(phases).toContain('uploading');
      expect(phases).toContain('committing');

      const stored = transport.getUnit(unitId);
      expect(stored?.files.map((file) => file.originalName)).toEqual([
        '001.png',
        '2.png',
        '10.png',
        '999-promo.png',
      ]);
      expect(stored?.files.at(-1)?.flaggedReason).toBeDefined();
    } finally {
      await engine.dispose();
    }
  });
});
