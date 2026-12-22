import { ORPCError } from '@orpc/client';
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useAuthStore } from '@/features/auth/auth.store';
import { MEDIA_PRESETS, WORK_COVER_DIMENSIONS } from '@/features/media/media-presets';
import { useStagedMedia } from '@/features/media/useStagedMedia';
import { uploadEngine } from '@/features/upload/engine';
import { APP_ERRORS } from '@moelian/contracts/errors';

afterEach(() => {
  vi.restoreAllMocks();
  useAuthStore.setState({ authStatus: 'unknown', accessToken: null, admin: null });
});

describe('media-presets & useStagedMedia', () => {
  it('MEDIA_PRESETS 统一声明头像、标签与作品封面的几何比例与上传契约', () => {
    expect(MEDIA_PRESETS.avatar.aspect).toBe(1);
    expect(MEDIA_PRESETS.avatar.cropShape).toBe('round');
    expect(MEDIA_PRESETS.avatar.bizType).toBe('Avatar');
    expect(MEDIA_PRESETS.avatar.compressionProfile).toBe('adminAvatar');

    expect(MEDIA_PRESETS.tagCover.aspect).toBeCloseTo(4 / 3);
    expect(MEDIA_PRESETS.tagCover.cropShape).toBe('rect');
    expect(MEDIA_PRESETS.tagCover.bizType).toBe('Cover');
    expect(MEDIA_PRESETS.tagCover.compressionProfile).toBe('tagCover');

    expect(WORK_COVER_DIMENSIONS).toEqual({ width: 278, height: 400 });
    expect(MEDIA_PRESETS.workCover.aspect).toBeCloseTo(278 / 400);
    expect(MEDIA_PRESETS.workCover.bizType).toBe('Cover');
    expect(MEDIA_PRESETS.workCover.compressionProfile).toBe('workCover');
  });

  it('完整管理选图裁剪、双 ObjectURL 回收、清除/复位与嵌套弹窗开合回调', () => {
    let urlCounter = 0;
    const createSpy = vi
      .spyOn(URL, 'createObjectURL')
      .mockImplementation(() => `blob:media-${++urlCounter}`);
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const onCropOpenChange = vi.fn<(open: boolean) => void>();
    const onChange = vi.fn<() => void>();

    const { result, unmount } = renderHook(() =>
      useStagedMedia({
        preset: 'avatar',
        onCropOpenChange,
        onChange,
      }),
    );

    expect(result.current.state).toEqual({ kind: 'unchanged' });
    expect(result.current.resolvePreviewUrl('https://cdn.test/old.webp')).toBe(
      'https://cdn.test/old.webp',
    );

    const firstRawFile = new File(['raw-1'], 'avatar.png', { type: 'image/png' });
    act(() => {
      result.current.selectFile(firstRawFile);
    });
    expect(result.current.cropDialogProps.open).toBe(true);
    expect(result.current.cropDialogProps.imageSrc).toBe('blob:media-1');
    expect(result.current.cropDialogProps.sourceFile).toBe(firstRawFile);
    expect(result.current.cropDialogProps.compressionProfile).toBe('adminAvatar');
    expect(onCropOpenChange).toHaveBeenLastCalledWith(true);

    const cropped = new File(['webp-1'], 'avatar-cropped.webp', { type: 'image/webp' });
    act(() => {
      result.current.cropDialogProps.onConfirm(cropped);
    });
    expect(result.current.cropDialogProps.open).toBe(false);
    // 退场期间保留末次 cropSourceUrl 与 sourceFile 且不提前 revoke，待下次选图或卸载时统一回收。
    expect(result.current.cropDialogProps.imageSrc).toBe('blob:media-1');
    expect(result.current.cropDialogProps.sourceFile).toBe(firstRawFile);
    expect(result.current.state).toEqual({
      kind: 'staged',
      file: cropped,
      previewUrl: 'blob:media-2',
      meta: undefined,
    });
    expect(result.current.resolvePreviewUrl('https://cdn.test/old.webp')).toBe('blob:media-2');
    expect(revokeSpy).not.toHaveBeenCalledWith('blob:media-1');
    expect(onCropOpenChange).toHaveBeenLastCalledWith(false);
    expect(onChange).toHaveBeenCalledTimes(2);

    act(() => {
      result.current.selectFile(new File(['raw-2'], 'second.png', { type: 'image/png' }));
    });
    expect(revokeSpy).toHaveBeenCalledWith('blob:media-1');
    expect(result.current.cropDialogProps.imageSrc).toBe('blob:media-3');

    act(() => {
      result.current.cropDialogProps.onCancel();
    });
    expect(result.current.cropDialogProps.open).toBe(false);
    expect(result.current.cropDialogProps.imageSrc).toBe('blob:media-3');
    expect(revokeSpy).not.toHaveBeenCalledWith('blob:media-3');
    expect(result.current.state.kind).toBe('staged');

    act(() => {
      result.current.markCleared();
    });
    expect(result.current.state).toEqual({ kind: 'cleared' });
    expect(result.current.resolvePreviewUrl('https://cdn.test/old.webp')).toBeNull();
    expect(revokeSpy).toHaveBeenCalledWith('blob:media-2');

    act(() => {
      result.current.reset();
    });
    expect(result.current.state).toEqual({ kind: 'unchanged' });
    expect(result.current.resolvePreviewUrl('https://cdn.test/old.webp')).toBe(
      'https://cdn.test/old.webp',
    );

    act(() => {
      result.current.selectFile(new File(['raw-3'], 'third.png', { type: 'image/png' }));
    });
    expect(revokeSpy).toHaveBeenCalledWith('blob:media-3');
    expect(result.current.cropDialogProps.imageSrc).toBe('blob:media-4');
    expect(createSpy).toHaveBeenCalledTimes(4);

    unmount();
    expect(revokeSpy).toHaveBeenCalledWith('blob:media-4');
  });

  it('提交期解析遵守未改/清除零请求、同 File 命中缓存、换图自动失效缓存与临门同步替换', async () => {
    let urlCounter = 0;
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:staged-${++urlCounter}`);
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    const deferred = Promise.withResolvers<{ resourceId: number; url: string }>();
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
      .mockResolvedValueOnce({ resourceId: 102, url: 'https://cos.test/cover-2' })
      .mockResolvedValueOnce({ resourceId: 103, url: 'https://cos.test/cover-3' });

    type CoverMeta = { source: 'generated'; title: string } | { source: 'cropped' };

    const { result } = renderHook(() =>
      useStagedMedia<CoverMeta>({
        preset: 'workCover',
        createCroppedMeta: () => ({ source: 'cropped' }),
      }),
    );

    expect(await result.current.resolveForSubmit(55)).toEqual({ status: 'ready', resourceId: 55 });
    expect(uploadSpy).not.toHaveBeenCalled();

    act(() => {
      result.current.markCleared();
    });
    expect(await result.current.resolveForSubmit(55)).toEqual({
      status: 'ready',
      resourceId: null,
    });
    expect(uploadSpy).not.toHaveBeenCalled();

    const firstFile = new File(['webp-1'], 'cover-1.webp', { type: 'image/webp' });
    act(() => {
      result.current.stageFile(firstFile, { source: 'generated', title: '旧标题' });
    });

    let pendingPromise!: ReturnType<typeof result.current.resolveForSubmit>;
    act(() => {
      pendingPromise = result.current.resolveForSubmit(55);
    });

    expect(result.current.uploadProgress).toEqual({
      percent: 50,
      speed: '2.00 KB/s',
      loaded: 512,
      total: 1024,
    });
    expect(uploadSpy.mock.calls[0]?.[0]).toBe(firstFile);
    expect(uploadSpy.mock.calls[0]?.[1]?.kind).toBe('Cover');
    expect(uploadSpy.mock.calls[0]?.[1]?.profile).toBe('workCover');
    expect(uploadSpy.mock.calls[0]?.[1]?.encodeWebp).toBeUndefined();

    await act(async () => {
      deferred.resolve({ resourceId: 101, url: 'https://cos.test/cover-1' });
      expect(await pendingPromise).toEqual({ status: 'ready', resourceId: 101 });
    });
    expect(result.current.uploadProgress).toBeNull();

    // 同 File 重试直接复用缓存 resourceId，不重复上传。
    expect(await result.current.resolveForSubmit(55)).toEqual({ status: 'ready', resourceId: 101 });
    expect(uploadSpy).toHaveBeenCalledTimes(1);

    // 显式失效（如后端返回 RESOURCE_INVALID）后允许重新上传同 File。
    act(() => {
      result.current.invalidateUploadCache();
    });
    expect(await result.current.resolveForSubmit(55)).toEqual({ status: 'ready', resourceId: 102 });
    expect(uploadSpy).toHaveBeenCalledTimes(2);

    // 同一提交 tick 内临门替换新文件时，同步 ref 立刻生效且自动失效旧缓存。
    const refreshedFile = new File(['webp-2'], 'cover-2.webp', { type: 'image/webp' });
    let refreshedOutcome: Awaited<ReturnType<typeof result.current.resolveForSubmit>> | undefined;
    await act(async () => {
      result.current.stageFile(refreshedFile, { source: 'generated', title: '新标题' });
      refreshedOutcome = await result.current.resolveForSubmit(55);
    });
    expect(refreshedOutcome).toEqual({ status: 'ready', resourceId: 103 });
    expect(uploadSpy).toHaveBeenCalledTimes(3);
    expect(uploadSpy.mock.calls[2]?.[0]).toBe(refreshedFile);
  });

  it('支持在途 abortUpload、卸载自动中止以及契约错误与会话失效归类', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:abort-test');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    const abortSpy = vi.fn<() => void>();
    vi.spyOn(uploadEngine, 'uploadAsset')
      .mockImplementationOnce(
        (_inputFile, options) =>
          new Promise((_resolve, reject) => {
            options.signal?.addEventListener('abort', () => {
              abortSpy();
              reject(new DOMException('aborted', 'AbortError'));
            });
          }),
      )
      .mockRejectedValueOnce(new ORPCError('RESOURCE_NOT_UPLOADED'))
      .mockRejectedValueOnce(new ORPCError('ADMIN_DISABLED'))
      .mockImplementationOnce(
        (_inputFile, options) =>
          new Promise((_resolve, reject) => {
            options.signal?.addEventListener('abort', () => {
              abortSpy();
              reject(new DOMException('aborted', 'AbortError'));
            });
          }),
      );

    const { result, unmount } = renderHook(() => useStagedMedia({ preset: 'avatar' }));
    const file = new File(['avatar'], 'avatar.webp', { type: 'image/webp' });
    act(() => {
      result.current.confirmCrop(file);
    });

    let uploadPromise!: ReturnType<typeof result.current.resolveForSubmit>;
    act(() => {
      uploadPromise = result.current.resolveForSubmit(undefined);
    });
    let aborted = false;
    act(() => {
      aborted = result.current.abortUpload();
    });
    expect(aborted).toBe(true);
    await act(async () => {
      expect(await uploadPromise).toEqual({ status: 'aborted' });
    });
    expect(result.current.uploadProgress).toBeNull();

    expect(await result.current.resolveForSubmit(undefined)).toEqual({
      status: 'error',
      message: APP_ERRORS.RESOURCE_NOT_UPLOADED.message,
    });
    expect(await result.current.resolveForSubmit(undefined)).toEqual({
      status: 'session-invalidated',
    });

    act(() => {
      void result.current.resolveForSubmit(undefined);
    });
    unmount();
    expect(abortSpy).toHaveBeenCalledTimes(2);
  });
});
