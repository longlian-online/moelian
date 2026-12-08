import { ORPCError } from '@orpc/client';
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useAuthStore } from '@/features/auth/auth.store';
import { useDeferredResourceUpload } from '@/features/media/useDeferredResourceUpload';
import { uploadEngine } from '@/features/upload/engine';
import { APP_ERRORS } from '@moelian/contracts/errors';

afterEach(() => {
  vi.restoreAllMocks();
  useAuthStore.setState({ authStatus: 'unknown', accessToken: null, admin: null });
});

describe('useDeferredResourceUpload', () => {
  it('经 uploadEngine.uploadAsset 实时格式化速率、缓存同 File 重试，并支持 invalidateCache 重新上传', async () => {
    const file = new File(['webp-data'], 'cover.webp', { type: 'image/webp' });
    const deferred = Promise.withResolvers<{ readonly resourceId: number; readonly url: string }>();

    const uploadSpy = vi
      .spyOn(uploadEngine, 'uploadAsset')
      .mockImplementationOnce((_inputFile, options) => {
        options.onProgress?.(50, {
          percent: 50,
          loaded: 512,
          total: 1024,
          bytesPerSecond: 2048,
        });
        return deferred.promise;
      })
      .mockResolvedValueOnce({ resourceId: 102, url: 'https://cos.test/cover-2' });

    const { result } = renderHook(() => useDeferredResourceUpload('Cover'));

    let pendingPromise!: ReturnType<typeof result.current.uploadIfNeeded>;
    act(() => {
      pendingPromise = result.current.uploadIfNeeded(file, '封面上传失败');
    });

    expect(result.current.uploadProgress).toEqual({
      percent: 50,
      speed: '2.00 KB/s',
      loaded: 512,
      total: 1024,
    });
    expect(uploadSpy.mock.calls[0]?.[0]).toBe(file);
    expect(uploadSpy.mock.calls[0]?.[1]?.kind).toBe('Cover');
    expect(uploadSpy.mock.calls[0]?.[1]?.encodeWebp).toBe(false);

    await act(async () => {
      deferred.resolve({ resourceId: 101, url: 'https://cos.test/cover-1' });
      const firstResult = await pendingPromise;
      expect(firstResult).toEqual({ status: 'uploaded', resourceId: 101 });
    });
    expect(result.current.uploadProgress).toBeNull();

    const cachedResult = await result.current.uploadIfNeeded(file, '封面上传失败');
    expect(cachedResult).toEqual({ status: 'uploaded', resourceId: 101 });
    expect(uploadSpy).toHaveBeenCalledTimes(1);

    act(() => {
      result.current.invalidateCache();
    });
    const reuploaded = await result.current.uploadIfNeeded(file, '封面上传失败');
    expect(reuploaded).toEqual({ status: 'uploaded', resourceId: 102 });
    expect(uploadSpy).toHaveBeenCalledTimes(2);
  });

  it('abortUpload 中止在途上传返回 aborted', async () => {
    const file = new File(['avatar'], 'avatar.webp', { type: 'image/webp' });
    vi.spyOn(uploadEngine, 'uploadAsset').mockImplementationOnce(
      (_inputFile, options) =>
        new Promise((_resolve, reject) => {
          options.signal?.addEventListener('abort', () => {
            reject(new DOMException('aborted', 'AbortError'));
          });
        }),
    );

    const { result } = renderHook(() => useDeferredResourceUpload('Avatar'));
    let uploadPromise!: ReturnType<typeof result.current.uploadIfNeeded>;
    act(() => {
      uploadPromise = result.current.uploadIfNeeded(file, '头像上传失败');
    });

    let aborted = false;
    act(() => {
      aborted = result.current.abortUpload();
    });
    expect(aborted).toBe(true);

    let outcome: Awaited<ReturnType<typeof result.current.uploadIfNeeded>> | undefined;
    await act(async () => {
      outcome = await uploadPromise;
    });
    expect(outcome).toEqual({ status: 'aborted' });
    expect(result.current.uploadProgress).toBeNull();
  });

  it('RESOURCE_NOT_UPLOADED 翻译为契约中文错误，会话失效返回 session-invalidated', async () => {
    const file = new File(['avatar'], 'avatar.webp', { type: 'image/webp' });
    vi.spyOn(uploadEngine, 'uploadAsset')
      .mockRejectedValueOnce(new ORPCError('RESOURCE_NOT_UPLOADED'))
      .mockRejectedValueOnce(new ORPCError('ADMIN_DISABLED'));

    const { result } = renderHook(() => useDeferredResourceUpload('Avatar'));

    const verifyFailed = await result.current.uploadIfNeeded(file, '头像上传失败');
    expect(verifyFailed).toEqual({
      status: 'error',
      message: APP_ERRORS.RESOURCE_NOT_UPLOADED.message,
    });

    const invalidated = await result.current.uploadIfNeeded(file, '头像上传失败');
    expect(invalidated).toEqual({ status: 'session-invalidated' });
  });
});
