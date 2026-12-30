import { toast } from '@heroui/react';
import { createORPCErrorFromJson, ORPCError } from '@orpc/client';
import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { invalidateSession, resetAuthRefreshRuntimeForTests } from '@/features/auth/auth-refresh';
import { deriveUploadCapsuleSnapshot } from '@/features/upload/capsule';
import {
  formatAdminUploadError,
  handleUploadUnitCompleted,
  notifyUploadJobCompleted,
  uploadEngine,
} from '@/features/upload/engine';
import { createOrpcUploadTransport } from '@/features/upload/transport';
import type { OrpcUploadClient } from '@/features/upload/transport';
import { useUploadDialogStore } from '@/features/upload/upload-dialog.store';
import type { WorkUploadDialogContext } from '@/features/upload/upload-dialog.store';
import { useUploadSnapshot } from '@/features/upload/useUploadSnapshot';
import { orpc } from '@/lib/orpc/client';
import { queryClient } from '@/lib/query-client';
import { ContentType, PublishStatus } from '@moelian/contracts/common';
import { APP_ERRORS } from '@moelian/contracts/errors';
import type { JobCompletedEvent } from '@moelian/upload-engine/client';

const createMockOrpcClient = () => {
  const initUpload = vi.fn<OrpcUploadClient['admin']['chapters']['initUpload']>();
  const presignUpload = vi.fn<OrpcUploadClient['admin']['chapters']['presignUpload']>();
  const commitUpload = vi.fn<OrpcUploadClient['admin']['chapters']['commitUpload']>();
  const createResource = vi.fn<OrpcUploadClient['admin']['resources']['create']>();
  const verifyResource = vi.fn<OrpcUploadClient['admin']['resources']['verify']>();

  const client: OrpcUploadClient = {
    admin: {
      chapters: {
        initUpload,
        presignUpload,
        commitUpload,
      },
      resources: {
        create: createResource,
        verify: verifyResource,
      },
    },
  };

  return {
    client,
    initUpload,
    presignUpload,
    commitUpload,
    createResource,
    verifyResource,
  };
};

const createCompletedEvent = (overrides: Partial<JobCompletedEvent> = {}): JobCompletedEvent => ({
  jobId: 'job-1',
  status: 'completed',
  workId: 12,
  replaceChapterId: null,
  autoPublish: false,
  completedUnits: 2,
  failedUnits: 0,
  totalUnits: 2,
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
  it('完整映射 5 个直传与资源方法，并透传 AbortSignal 与发布布尔位', async () => {
    const mocks = createMockOrpcClient();
    const transport = createOrpcUploadTransport(mocks.client);
    const controller = new AbortController();

    mocks.initUpload.mockResolvedValueOnce({
      resourceId: 41,
      originalProductId: 19,
      files: [
        {
          storageName: '000001.webp',
          size: 1024,
          url: 'https://cos.example.test/put-1',
        },
      ],
    });

    const initialized = await transport.initChapterUpload(
      {
        workId: 12,
        targetChapterId: 34,
        files: [{ storageName: '000001.webp', size: 1024 }],
      },
      controller.signal,
    );
    expect(initialized).toEqual({
      resourceId: 41,
      originalProductId: 19,
      files: [{ storageName: '000001.webp', size: 1024, url: 'https://cos.example.test/put-1' }],
    });
    expect(mocks.initUpload).toHaveBeenCalledWith(
      {
        params: { workId: 12 },
        body: {
          targetChapterId: 34,
          title: undefined,
          files: [{ storageName: '000001.webp', size: 1024 }],
        },
      },
      { signal: controller.signal },
    );

    mocks.presignUpload.mockResolvedValueOnce({
      resourceId: 41,
      files: [{ storageName: '000001.webp', url: 'https://cos.example.test/put-refreshed' }],
    });

    const presigned = await transport.presignChapterUpload(
      {
        workId: 12,
        resourceId: 41,
        storageNames: ['000001.webp'],
      },
      controller.signal,
    );
    expect(presigned).toEqual({
      resourceId: 41,
      files: [{ storageName: '000001.webp', url: 'https://cos.example.test/put-refreshed' }],
    });
    expect(mocks.presignUpload).toHaveBeenCalledWith(
      {
        params: { workId: 12, resourceId: 41 },
        body: { storageNames: ['000001.webp'] },
      },
      { signal: controller.signal },
    );

    mocks.commitUpload.mockResolvedValueOnce({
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

    const committed = await transport.commitChapterUpload(
      {
        workId: 12,
        resourceId: 41,
        title: '第一话',
        files: [{ storageName: '000001.webp', size: 1024 }],
        autoPublish: true,
        publishWork: false,
      },
      controller.signal,
    );
    expect(committed).toEqual({
      chapterId: 88,
      workId: 12,
      title: '第一话',
      pageCount: 1,
      wordCount: null,
      published: true,
      workPublished: false,
    });
    expect(mocks.commitUpload).toHaveBeenCalledWith(
      {
        params: { workId: 12, resourceId: 41 },
        body: {
          title: '第一话',
          targetChapterId: undefined,
          originalProductId: undefined,
          files: [{ storageName: '000001.webp', size: 1024 }],
          autoPublish: true,
          publishWork: false,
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
    expect(formatAdminUploadError(new ORPCError('UPLOAD_STATE_CONFLICT'))).toBe(
      APP_ERRORS.UPLOAD_STATE_CONFLICT.message,
    );
    expect(formatAdminUploadError(new ORPCError('RESOURCE_NOT_UPLOADED'))).toBe(
      APP_ERRORS.RESOURCE_NOT_UPLOADED.message,
    );
    expect(
      formatAdminUploadError(
        createORPCErrorFromJson({
          defined: true,
          code: 'UPLOAD_STATE_CONFLICT',
          message: '目标章节内容已被其他操作更新，请刷新后重试',
          data: undefined,
        }),
      ),
    ).toBe('目标章节内容已被其他操作更新，请刷新后重试');
    expect(
      formatAdminUploadError(
        new ORPCError('INTERNAL_SERVER_ERROR', { message: 'raw postgres detail' }),
      ),
    ).toBe('上传操作失败，请稍后重试');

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

  it('onUnitCompleted 精准失效作品章节与预览缓存', () => {
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue();

    handleUploadUnitCompleted({ workId: 12, chapterId: 88 });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: orpc.admin.chapters.list.key({ input: { params: { workId: 12 } } }),
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: orpc.admin.works.get.key({ input: { params: { id: 12 } } }),
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: orpc.admin.chapters.preview.key({ input: { params: { id: 88 } } }),
    });
  });

  it('notifyUploadJobCompleted 严格区分直传替换、发布、部分失败与静默退出', () => {
    const successSpy = vi.spyOn(toast, 'success');
    const warningSpy = vi.spyOn(toast, 'warning');
    const dangerSpy = vi.spyOn(toast, 'danger');

    notifyUploadJobCompleted(createCompletedEvent({ replaceChapterId: 55, completedUnits: 1 }));
    expect(successSpy).toHaveBeenLastCalledWith('章节内容已替换并入库');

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

  it('useUploadSnapshot 返回稳定快照，登出关闭弹窗并重置引擎会话', async () => {
    const { result } = renderHook(() => useUploadSnapshot());
    expect(deriveUploadCapsuleSnapshot(result.current).mode).toBe('idle');
    expect(result.current.jobs).toEqual([]);
    expect(result.current.hasActiveUploads).toBe(false);

    await import('@/app/router');
    useUploadDialogStore.getState().openForWork({
      id: 7,
      title: '月夜物语',
      contentType: ContentType.Manga,
      status: PublishStatus.Draft,
    });
    const resetSpy = vi.spyOn(uploadEngine, 'resetSession').mockResolvedValueOnce();
    const clearCacheSpy = vi.spyOn(queryClient, 'clear');

    invalidateSession({ reason: 'manual', broadcast: false });

    expect(useUploadDialogStore.getState().isOpen).toBe(false);
    expect(useUploadDialogStore.getState().context).toBeNull();
    expect(resetSpy).toHaveBeenCalledWith();
    expect(clearCacheSpy).toHaveBeenCalled();
  });
});

describe('useUploadDialogStore', () => {
  it('支持单作品（含替换）开关切换、递增 sessionId，close 保留上下文保活退场、reset 彻底清空', () => {
    const expectedWorkContext: WorkUploadDialogContext = {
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

    const initialSession = useUploadDialogStore.getState().sessionId;
    useUploadDialogStore.getState().openForWork(
      {
        id: 7,
        title: '月夜物语',
        contentType: ContentType.Manga,
        status: PublishStatus.Draft,
      },
      {
        id: 21,
        title: '第一话',
        status: PublishStatus.Published,
      },
    );
    expect(useUploadDialogStore.getState().isOpen).toBe(true);
    expect(useUploadDialogStore.getState().sessionId).toBe(initialSession + 1);
    expect(useUploadDialogStore.getState().context).toEqual(expectedWorkContext);

    useUploadDialogStore.getState().close();
    expect(useUploadDialogStore.getState().isOpen).toBe(false);
    expect(useUploadDialogStore.getState().context).toEqual(expectedWorkContext);

    useUploadDialogStore.getState().reset();
    expect(useUploadDialogStore.getState().isOpen).toBe(false);
    expect(useUploadDialogStore.getState().context).toBeNull();
  });
});
