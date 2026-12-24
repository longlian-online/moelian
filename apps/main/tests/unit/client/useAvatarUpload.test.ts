// @vitest-environment happy-dom
import { ORPCError } from '@orpc/client';
import { afterEach, expect, it, vi } from 'vitest';

import { useAvatarUpload } from '~/composables/useAvatarUpload';

type Api = NonNullable<Parameters<typeof useAvatarUpload>[1]>;
type Session = NonNullable<Parameters<typeof useAvatarUpload>[2]>;
type CaptureException = NonNullable<NonNullable<Window['umami']>['captureException']>;

const avatarUrl = 'https://cdn.example.com/Avatar/new.webp';

const fixture = (image: Blob | null = new Blob(['png'], { type: 'image/png' })) => {
  const canvas = document.createElement('canvas');
  const toBlob = vi.spyOn(canvas, 'toBlob').mockImplementation((done) => done(image));
  const put = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 200 }));
  vi.stubGlobal('fetch', put);
  const create = vi.fn<Api['createAvatarUpload']>().mockResolvedValue({
    id: 8,
    url: 'https://storage.example.com/Avatar/tmp.png',
  });
  const update = vi.fn<Api['updateAvatar']>().mockResolvedValue({ avatarUrl });
  const api = { createAvatarUpload: create, updateAvatar: update };
  const session: Session = {
    user: { id: 3, nickname: 'reader', email: 'reader@example.com' },
    refresh: vi.fn<Session['refresh']>().mockResolvedValue(null),
    setAvatar: vi.fn<Session['setAvatar']>(),
  };
  return { ...useAvatarUpload(3, api, session), session, canvas, toBlob, put, create, update };
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('前端画布统一导出无损 PNG 并申请 png 签名直传', async () => {
  const image = new Blob(['cropped-png'], { type: 'image/png' });
  const { uploadAvatar, canvas, toBlob, create, put, session } = fixture(image);
  await expect(uploadAvatar(canvas, 'a')).resolves.toBe(true);
  expect(toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/png');
  expect(create).toHaveBeenCalledWith({ body: { size: image.size, ext: 'png' } });
  expect(put.mock.calls[0]?.[1]?.body).toBe(image);
  expect(session.setAvatar).toHaveBeenCalledWith(3, avatarUrl);
});

it.each([
  null,
  new Blob([], { type: 'image/png' }),
  new Blob(['lossy-webp'], { type: 'image/webp' }),
  new Blob(['unexpected'], { type: 'image/jpeg' }),
  new Blob([new Uint8Array(2 * 1024 * 1024)], { type: 'image/png' }),
])('画布输出无效时报告头像处理错误，跳过上传申请', async (image) => {
  const { uploadAvatar, canvas, create } = fixture(image);
  await expect(uploadAvatar(canvas, 'a')).rejects.toThrow('头像处理失败');
  expect(create).not.toHaveBeenCalled();
});

it('头像编码失败时在申请上传地址前上报一次', async () => {
  const { uploadAvatar, canvas, create, toBlob } = fixture();
  const captureException = vi.fn<CaptureException>();
  vi.stubGlobal('umami', { captureException });
  toBlob.mockImplementationOnce((done) => done(null));
  await expect(uploadAvatar(canvas, 'private-crop')).rejects.toThrow('头像');
  expect(create).not.toHaveBeenCalled();
  expect(captureException).toHaveBeenCalledExactlyOnceWith(
    expect.any(Error),
    expect.objectContaining({ tags: { feature: 'avatar', stage: 'encode', reason: 'Error' } }),
  );
});

it('直传失败只上报阶段和状态，统计脚本故障不影响原有提示', async () => {
  const { uploadAvatar, canvas, put } = fixture();
  const captureException = vi.fn<CaptureException>().mockRejectedValue(new Error('统计不可用'));
  vi.stubGlobal('umami', { captureException });
  put.mockResolvedValueOnce(new Response(null, { status: 403 }));
  await expect(uploadAvatar(canvas, 'private-crop')).rejects.toThrow('头像上传失败');
  expect(captureException).toHaveBeenCalledExactlyOnceWith(
    expect.any(Error),
    expect.objectContaining({
      tags: { feature: 'avatar', stage: 'upload', reason: 'Error', status: 403 },
    }),
  );
});

it('区分签名与绑定失败，过滤会话过期和原始错误中的隐私数据', async () => {
  const { uploadAvatar, canvas, create, update } = fixture();
  const captureException = vi.fn<CaptureException>();
  vi.stubGlobal('umami', { captureException });
  const failure = new TypeError('https://example.com/file?sign=private');
  failure.name = 'private';
  create.mockRejectedValueOnce(failure);
  await expect(uploadAvatar(canvas, 'a')).rejects.toBe(failure);
  update.mockRejectedValueOnce(failure).mockRejectedValueOnce(new ORPCError('UNAUTHORIZED'));
  await expect(uploadAvatar(canvas, 'a')).rejects.toBe(failure);
  await expect(uploadAvatar(canvas, 'a')).rejects.toBeInstanceOf(ORPCError);
  expect(captureException.mock.calls.map(([, options]) => options.tags.stage)).toEqual([
    'sign',
    'bind',
  ]);
  for (const [error, options] of captureException.mock.calls) {
    expect(error.message).not.toContain('private');
    expect(JSON.stringify(options)).not.toContain('private');
  }
});

it('取消上传时跳过错误上报，超时则记录失败阶段', async () => {
  const { uploadAvatar, canvas, put } = fixture();
  const captureException = vi.fn<CaptureException>();
  vi.stubGlobal('umami', { captureException });
  const abort = new DOMException('取消', 'AbortError');
  const timeout = new DOMException('超时', 'TimeoutError');
  put.mockRejectedValueOnce(abort).mockRejectedValueOnce(timeout);
  await expect(uploadAvatar(canvas, 'a')).rejects.toBe(abort);
  await expect(uploadAvatar(canvas, 'a')).rejects.toBe(timeout);
  expect(captureException).toHaveBeenCalledExactlyOnceWith(
    expect.any(Error),
    expect.objectContaining({
      tags: { feature: 'avatar', stage: 'upload', reason: 'TimeoutError' },
    }),
  );
});

it('绑定失败后重试相同裁剪只上传一次，成功后刷新头像', async () => {
  const { uploadAvatar, canvas, update, create, put, session } = fixture();
  update.mockRejectedValueOnce(new Error('网络中断'));
  await expect(uploadAvatar(canvas, 'a')).rejects.toThrow('网络中断');
  expect(session.setAvatar).not.toHaveBeenCalled();
  await expect(uploadAvatar(canvas, 'a')).resolves.toBe(true);
  expect(create).toHaveBeenCalledTimes(1);
  expect(put).toHaveBeenCalledExactlyOnceWith(
    'https://storage.example.com/Avatar/tmp.png',
    expect.objectContaining({ method: 'PUT', credentials: 'omit' }),
  );
  expect(update).toHaveBeenLastCalledWith({ body: { resourceId: 8 } });
  expect(session.setAvatar).toHaveBeenCalledWith(3, avatarUrl);
  expect(session.refresh).not.toHaveBeenCalled();
});

it('重选图片后重新申请上传，即使上一张图片已经直传成功', async () => {
  const { uploadAvatar, canvas, update, put } = fixture();
  update.mockRejectedValueOnce(new Error('网络中断'));
  await expect(uploadAvatar(canvas, 'a')).rejects.toThrow('网络中断');
  await uploadAvatar(canvas, 'b');
  expect(put).toHaveBeenCalledTimes(2);
});

it('保存期间切换账号后不回填头像，且遇 401 时静默刷新会话', async () => {
  const { uploadAvatar, canvas, update, session } = fixture();
  update.mockImplementationOnce(async () => {
    session.user = { id: 4, nickname: 'other', email: 'other@example.com' };
    return { avatarUrl };
  });
  await expect(uploadAvatar(canvas, 'a')).resolves.toBe(false);
  expect(session.setAvatar).not.toHaveBeenCalled();

  session.user = { id: 3, nickname: 'reader', email: 'reader@example.com' };
  update.mockRejectedValueOnce(new ORPCError('UNAUTHORIZED'));
  await expect(uploadAvatar(canvas, 'b')).rejects.toBeInstanceOf(ORPCError);
  expect(session.refresh).toHaveBeenCalledExactlyOnceWith({ silent: true });
});
