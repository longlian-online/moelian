import { toast } from '@heroui/react';
import { ORPCError } from '@orpc/client';
import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { invalidateSession, resetAuthRefreshRuntimeForTests } from '@/features/auth/auth-refresh';
import {
  formatAdminUploadError,
  handleUploadUnitPromoted,
  handleUploadUnitSealed,
  notifyUploadJobCompleted,
  restoreAdminPendingUploads,
  uploadEngine,
  useUploadSnapshot,
} from '@/features/upload/engine';
import { createOrpcUploadTransport } from '@/features/upload/transport';
import type { OrpcUploadClient } from '@/features/upload/transport';
import { useUploadDialogStore } from '@/features/upload/upload-dialog.store';
import type {
  InboxUploadDialogContext,
  WorkUploadDialogContext,
} from '@/features/upload/upload-dialog.store';
import { orpc } from '@/lib/orpc';
import { queryClient } from '@/lib/query-client';
import { ContentType, PublishStatus, StagingUnitStatus } from '@moelian/contracts/common';
import { APP_ERRORS } from '@moelian/contracts/errors';
import type { JobCompletedEvent } from '@moelian/upload-engine/client';

const UNIT_ID = '01950000-0000-7000-8000-000000000001';
const BATCH_KEY = '01950000-0000-7000-8000-000000000002';

const createMockOrpcClient = () => {
  const createStaging = vi.fn<OrpcUploadClient['admin']['stagingUnits']['create']>();
  const getStaging = vi.fn<OrpcUploadClient['admin']['stagingUnits']['get']>();
  const sealStaging = vi.fn<OrpcUploadClient['admin']['stagingUnits']['seal']>();
  const promoteStaging = vi.fn<OrpcUploadClient['admin']['stagingUnits']['promote']>();
  const discardStaging = vi.fn<OrpcUploadClient['admin']['stagingUnits']['discard']>();
  const presignAppendFiles =
    vi.fn<OrpcUploadClient['admin']['stagingUnits']['presignAppendFiles']>();
  const commitAppendFiles = vi.fn<OrpcUploadClient['admin']['stagingUnits']['commitAppendFiles']>();
  const createResource = vi.fn<OrpcUploadClient['admin']['resources']['create']>();
  const verifyResource = vi.fn<OrpcUploadClient['admin']['resources']['verify']>();

  const client: OrpcUploadClient = {
    admin: {
      stagingUnits: {
        create: createStaging,
        get: getStaging,
        seal: sealStaging,
        promote: promoteStaging,
        discard: discardStaging,
        presignAppendFiles,
        commitAppendFiles,
      },
      resources: {
        create: createResource,
        verify: verifyResource,
      },
    },
  };

  return {
    client,
    createStaging,
    getStaging,
    sealStaging,
    promoteStaging,
    discardStaging,
    presignAppendFiles,
    commitAppendFiles,
    createResource,
    verifyResource,
  };
};

const createCompletedEvent = (overrides: Partial<JobCompletedEvent> = {}): JobCompletedEvent => ({
  jobId: 'job-1',
  mode: 'work',
  status: 'completed',
  workId: 12,
  replaceChapterId: null,
  autoPromote: true,
  autoPublish: false,
  completedUnits: 2,
  failedUnits: 0,
  totalUnits: 2,
  promotedCount: 2,
  publishedCount: 0,
  fatalAuthError: false,
  error: null,
  ...overrides,
});

afterEach(() => {
  vi.restoreAllMocks();
  useUploadDialogStore.getState().close();
  resetAuthRefreshRuntimeForTests();
});

describe('createOrpcUploadTransport', () => {
  it('完整映射 9 个控制面方法，并透传 AbortSignal、uploadUrl -> url 与发布布尔位', async () => {
    const mocks = createMockOrpcClient();
    const transport = createOrpcUploadTransport(mocks.client);
    const controller = new AbortController();

    mocks.createStaging.mockResolvedValueOnce({
      id: UNIT_ID,
      status: StagingUnitStatus.Uploading,
      version: 1,
      expiresAt: '2026-12-09T00:00:00.000Z',
      files: [
        {
          fileId: 'file-1',
          storageName: '000001.webp',
          size: 1024,
          uploaded: false,
          url: 'https://cos.example.test/put-1',
        },
      ],
    });

    const created = await transport.createStagingUnit(
      {
        requestId: 'req-1',
        batchKey: BATCH_KEY,
        sourceBundleName: 'bundle.zip',
        contentType: ContentType.Manga,
        workId: 12,
        targetChapterId: 34,
        title: '第一话',
        sortHint: 1,
        files: [
          {
            fileId: 'file-1',
            storageName: '000001.webp',
            originalName: '01.png',
            size: 1024,
            width: 800,
            height: 1200,
            kept: true,
          },
        ],
      },
      controller.signal,
    );
    expect(created.id).toBe(UNIT_ID);
    expect(mocks.createStaging).toHaveBeenCalledWith(
      {
        body: {
          requestId: 'req-1',
          batchKey: BATCH_KEY,
          sourceBundleName: 'bundle.zip',
          contentType: ContentType.Manga,
          workId: 12,
          targetChapterId: 34,
          title: '第一话',
          sortHint: 1,
          suggestedMeta: undefined,
          files: [
            {
              fileId: 'file-1',
              storageName: '000001.webp',
              originalName: '01.png',
              size: 1024,
              width: 800,
              height: 1200,
              kept: true,
            },
          ],
        },
      },
      { signal: controller.signal },
    );

    mocks.getStaging.mockResolvedValueOnce({
      id: UNIT_ID,
      requestId: 'req-1',
      batchKey: BATCH_KEY,
      sourceBundleName: 'bundle.zip',
      uploaderId: 1,
      uploaderName: '站务',
      contentType: ContentType.Manga,
      status: StagingUnitStatus.Uploading,
      workId: 12,
      workTitle: '测试作品',
      targetChapterId: null,
      promotedChapterId: null,
      title: '第一话',
      sortHint: 1,
      suggestedMeta: null,
      fileCount: 1,
      keptCount: 1,
      flaggedCount: 0,
      totalSize: 1024,
      pageCount: null,
      wordCount: null,
      version: 2,
      expiresAt: '2026-12-09T00:00:00.000Z',
      createdAt: '2026-12-08T00:00:00.000Z',
      updatedAt: '2026-12-08T00:00:00.000Z',
      files: [
        {
          fileId: 'file-1',
          storageName: '000001.webp',
          originalName: '01.png',
          size: 1024,
          kept: true,
          uploaded: false,
          uploadUrl: 'https://cos.example.test/put-refreshed',
          previewUrl: 'https://cos.example.test/preview-1',
        },
      ],
      novelBlocks: null,
      novelImageUrls: null,
    });

    const fetched = await transport.getStagingUnit(UNIT_ID, controller.signal);
    expect(fetched).toEqual({
      id: UNIT_ID,
      status: StagingUnitStatus.Uploading,
      version: 2,
      expiresAt: '2026-12-09T00:00:00.000Z',
      files: [
        {
          fileId: 'file-1',
          storageName: '000001.webp',
          size: 1024,
          uploaded: false,
          url: 'https://cos.example.test/put-refreshed',
        },
      ],
    });
    expect(mocks.getStaging).toHaveBeenCalledWith(
      { params: { id: UNIT_ID } },
      { signal: controller.signal },
    );

    mocks.sealStaging.mockResolvedValueOnce({
      id: UNIT_ID,
      status: StagingUnitStatus.Ready,
      version: 3,
      pageCount: 1,
      wordCount: null,
      expiresAt: '2026-12-22T00:00:00.000Z',
    });
    const sealed = await transport.sealStagingUnit(UNIT_ID);
    expect(sealed.status).toBe(StagingUnitStatus.Ready);
    expect(mocks.sealStaging).toHaveBeenCalledWith({ params: { id: UNIT_ID } }, undefined);

    mocks.promoteStaging.mockResolvedValueOnce({
      unitId: UNIT_ID,
      chapterId: 88,
      workId: 12,
      title: '第一话',
      pageCount: 1,
      wordCount: null,
      chapterStatus: PublishStatus.Published,
      workStatus: PublishStatus.Draft,
      workAutoUnpublished: false,
      lastChapterPublishedAt: '2026-12-08T01:00:00.000Z',
    });
    const promoted = await transport.promoteStagingUnit(
      UNIT_ID,
      {
        version: 3,
        workId: 12,
        title: '第一话',
        autoPublish: true,
        publishWork: false,
      },
      controller.signal,
    );
    expect(promoted).toEqual({
      unitId: UNIT_ID,
      chapterId: 88,
      pageCount: 1,
      wordCount: null,
      published: true,
      workPublished: false,
    });
    expect(mocks.promoteStaging).toHaveBeenCalledWith(
      {
        params: { id: UNIT_ID },
        body: {
          version: 3,
          workId: 12,
          title: '第一话',
          targetChapterId: undefined,
          autoPublish: true,
          publishWork: false,
        },
      },
      { signal: controller.signal },
    );

    mocks.discardStaging.mockResolvedValueOnce({ id: UNIT_ID, discarded: true });
    await expect(transport.discardStagingUnit(UNIT_ID)).resolves.toEqual({
      id: UNIT_ID,
      discarded: true,
    });

    mocks.presignAppendFiles.mockResolvedValueOnce({
      id: UNIT_ID,
      version: 3,
      files: [
        {
          fileId: 'append_1',
          storageName: 'append_1.webp',
          size: 512,
          uploaded: false,
          url: 'https://cos.example.test/append-put',
        },
      ],
    });
    await expect(
      transport.presignAppendStagingFiles(
        UNIT_ID,
        { version: 3, files: [{ ext: 'webp', size: 512 }] },
        controller.signal,
      ),
    ).resolves.toEqual({
      id: UNIT_ID,
      version: 3,
      files: [
        {
          fileId: 'append_1',
          storageName: 'append_1.webp',
          size: 512,
          uploaded: false,
          url: 'https://cos.example.test/append-put',
        },
      ],
    });
    expect(mocks.presignAppendFiles).toHaveBeenCalledWith(
      {
        params: { id: UNIT_ID },
        body: { version: 3, files: [{ ext: 'webp', size: 512 }] },
      },
      { signal: controller.signal },
    );

    mocks.commitAppendFiles.mockResolvedValueOnce({
      id: UNIT_ID,
      status: StagingUnitStatus.Ready,
      version: 4,
      pageCount: 2,
      appendedFiles: [
        {
          fileId: 'append_1',
          storageName: 'append_1.webp',
          originalName: '002.png',
          size: 512,
          kept: true,
          uploaded: true,
          uploadUrl: null,
          previewUrl: 'https://cos.example.test/append-read',
        },
      ],
      updatedAt: '2026-12-08T01:10:00.000Z',
    });
    const appended = await transport.commitAppendStagingFiles(
      UNIT_ID,
      {
        version: 3,
        files: [
          {
            fileId: 'append_1',
            storageName: 'append_1.webp',
            originalName: '002.png',
            size: 512,
            kept: true,
          },
        ],
      },
      controller.signal,
    );
    expect(appended.version).toBe(4);
    expect(appended.pageCount).toBe(2);
    expect(mocks.commitAppendFiles).toHaveBeenCalledWith(
      {
        params: { id: UNIT_ID },
        body: {
          version: 3,
          files: [
            {
              fileId: 'append_1',
              storageName: 'append_1.webp',
              originalName: '002.png',
              size: 512,
              kept: true,
            },
          ],
        },
      },
      { signal: controller.signal },
    );

    mocks.createResource.mockResolvedValueOnce({
      id: 99,
      url: 'https://cos.example.test/asset-put',
    });
    await expect(
      transport.createAssetResource({ type: 'Cover', ext: 'webp', size: 2048 }, controller.signal),
    ).resolves.toEqual({ id: 99, url: 'https://cos.example.test/asset-put' });
    expect(mocks.createResource).toHaveBeenCalledWith(
      { body: { type: 'Cover', ext: 'webp', size: 2048 } },
      { signal: controller.signal },
    );

    mocks.verifyResource.mockResolvedValueOnce({
      id: 99,
      url: 'https://cos.example.test/asset-read',
      verified: true,
    });
    await expect(transport.verifyAssetResource(99, controller.signal)).resolves.toEqual({
      id: 99,
      url: 'https://cos.example.test/asset-read',
      verified: true,
    });
    expect(mocks.verifyResource).toHaveBeenCalledWith(
      { params: { id: 99 } },
      { signal: controller.signal },
    );
  });
});

describe('formatAdminUploadError、缓存失效、通知与登出清理', () => {
  it('优先保留服务端精确中文错误，回落 APP_ERRORS 真源并对预签名 URL/COS 密钥脱敏', () => {
    expect(formatAdminUploadError(new ORPCError('STAGING_UNIT_EXPIRED'))).toBe(
      APP_ERRORS.STAGING_UNIT_EXPIRED.message,
    );
    expect(formatAdminUploadError(new ORPCError('RESOURCE_NOT_UPLOADED'))).toBe(
      APP_ERRORS.RESOURCE_NOT_UPLOADED.message,
    );
    expect(
      formatAdminUploadError(
        new ORPCError('UPLOAD_STATE_CONFLICT', {
          message: '目标章节内容已被其他操作更新，请刷新后重试',
        }),
      ),
    ).toBe('目标章节内容已被其他操作更新，请刷新后重试');

    const leakedMessage = formatAdminUploadError(
      new Error(
        'PUT https://bucket.cos.ap-shanghai.myqcloud.com/a.webp?q-signature=sig123&x-cos-security-token=tok999 failed',
      ),
    );
    expect(leakedMessage).not.toContain('sig123');
    expect(leakedMessage).not.toContain('tok999');
    expect(leakedMessage).not.toContain('https://');
    expect(leakedMessage).toContain('[已脱敏链接]');

    expect(formatAdminUploadError(new DOMException('aborted', 'AbortError'))).toBe('上传已取消');
    expect(formatAdminUploadError(new Error('图片不能超过 10MB'))).toBe('图片不能超过 10MB');
    expect(formatAdminUploadError('unknown')).toBe('上传操作失败，请稍后重试');
  });

  it('onUnitSealed / onUnitPromoted 精准失效暂存列表、作品章节与预览缓存', () => {
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue();

    handleUploadUnitSealed();
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: orpc.admin.stagingUnits.list.key(),
    });

    invalidateSpy.mockClear();
    handleUploadUnitPromoted({ workId: 12, chapterId: 88 });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: orpc.admin.chapters.list.key({ input: { params: { workId: 12 } } }),
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: orpc.admin.works.get.key({ input: { params: { id: 12 } } }),
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: orpc.admin.chapters.preview.key({ input: { params: { id: 88 } } }),
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: orpc.admin.stagingUnits.list.key(),
    });
  });

  it('notifyUploadJobCompleted 严格区分直传替换、暂存封板、发布、部分失败与静默退出', () => {
    const successSpy = vi.spyOn(toast, 'success');
    const warningSpy = vi.spyOn(toast, 'warning');
    const dangerSpy = vi.spyOn(toast, 'danger');

    notifyUploadJobCompleted(
      createCompletedEvent({ replaceChapterId: 55, autoPromote: true, completedUnits: 1 }),
    );
    expect(successSpy).toHaveBeenLastCalledWith('章节内容已替换并入库');

    // 单章替换选择先传暂存时，绝不能误报「已替换并入库」
    notifyUploadJobCompleted(
      createCompletedEvent({
        replaceChapterId: 55,
        autoPromote: false,
        completedUnits: 1,
        promotedCount: 0,
      }),
    );
    expect(successSpy).toHaveBeenLastCalledWith('已完成 1 话上传，已进入云端暂存区');

    notifyUploadJobCompleted(createCompletedEvent({ publishedCount: 2 }));
    expect(successSpy).toHaveBeenLastCalledWith('已完成 2 话上传并发布');

    notifyUploadJobCompleted(createCompletedEvent({ publishedCount: 0 }));
    expect(successSpy).toHaveBeenLastCalledWith('已完成 2 话上传入库');

    notifyUploadJobCompleted(
      createCompletedEvent({ status: 'partial-failed', completedUnits: 1, failedUnits: 1 }),
    );
    expect(warningSpy).toHaveBeenCalledTimes(1);

    notifyUploadJobCompleted(
      createCompletedEvent({ status: 'failed', fatalAuthError: false, error: '上传失败原因' }),
    );
    expect(dangerSpy).toHaveBeenCalledWith('上传失败原因');

    dangerSpy.mockClear();
    notifyUploadJobCompleted(createCompletedEvent({ status: 'failed', fatalAuthError: true }));
    notifyUploadJobCompleted(createCompletedEvent({ status: 'cancelled' }));
    expect(dangerSpy).not.toHaveBeenCalled();
  });

  it('useUploadSnapshot 返回稳定快照，restoreAdminPendingUploads 传 autoResume: false，登出关闭弹窗并重置引擎会话', async () => {
    const { result } = renderHook(() => useUploadSnapshot());
    expect(result.current.capsule.mode).toBe('idle');
    expect(result.current.hasActiveUploads).toBe(false);

    const restoreSpy = vi.spyOn(uploadEngine, 'restorePendingJobs').mockResolvedValueOnce();
    await restoreAdminPendingUploads();
    expect(restoreSpy).toHaveBeenCalledWith({ autoResume: false });

    await import('@/app/router');
    useUploadDialogStore.getState().openForInbox();
    const resetSpy = vi.spyOn(uploadEngine, 'resetSession').mockResolvedValueOnce();
    const clearCacheSpy = vi.spyOn(queryClient, 'clear');

    invalidateSession({ reason: 'manual', broadcast: false });

    expect(useUploadDialogStore.getState().isOpen).toBe(false);
    expect(useUploadDialogStore.getState().context).toBeNull();
    expect(resetSpy).toHaveBeenCalledWith({ purgeStorage: false });
    expect(clearCacheSpy).toHaveBeenCalled();
  });
});

describe('useUploadDialogStore', () => {
  it('支持单作品（含替换）与收件箱双模式开关切换、递增 sessionId 并在 close 时清空上下文', () => {
    const expectedWorkContext: WorkUploadDialogContext = {
      mode: 'work',
      workId: 7,
      workTitle: '月夜物语',
      contentType: ContentType.Manga,
      workStatus: PublishStatus.Draft,
      replaceChapter: {
        id: 21,
        title: '第一话',
        status: PublishStatus.Published,
      },
    };
    const expectedInboxContext: InboxUploadDialogContext = { mode: 'inbox' };

    const initialSession = useUploadDialogStore.getState().sessionId;
    useUploadDialogStore.getState().openForWork({
      workId: 7,
      workTitle: '月夜物语',
      contentType: ContentType.Manga,
      workStatus: PublishStatus.Draft,
      replaceChapter: {
        id: 21,
        title: '第一话',
        status: PublishStatus.Published,
      },
    });
    expect(useUploadDialogStore.getState().isOpen).toBe(true);
    expect(useUploadDialogStore.getState().sessionId).toBe(initialSession + 1);
    expect(useUploadDialogStore.getState().context).toEqual(expectedWorkContext);

    useUploadDialogStore.getState().openForInbox();
    expect(useUploadDialogStore.getState().isOpen).toBe(true);
    expect(useUploadDialogStore.getState().sessionId).toBe(initialSession + 2);
    expect(useUploadDialogStore.getState().context).toEqual(expectedInboxContext);

    useUploadDialogStore.getState().close();
    expect(useUploadDialogStore.getState().isOpen).toBe(false);
    expect(useUploadDialogStore.getState().context).toBeNull();
  });
});
