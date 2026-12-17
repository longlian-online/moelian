// @vitest-environment happy-dom
import { ORPCError } from '@orpc/client';
import { afterEach, expect, it, vi } from 'vitest';

import { useAvatarUpload } from '~/composables/useAvatarUpload';

type Api = NonNullable<Parameters<typeof useAvatarUpload>[1]>;
type Session = NonNullable<Parameters<typeof useAvatarUpload>[2]>;

const avatarUrl = 'https://cdn.example.com/Avatar/new.webp';

const fixture = () => {
  const canvas = document.createElement('canvas');
  const image = new Blob(['webp'], { type: 'image/webp' });
  vi.spyOn(canvas, 'toBlob').mockImplementation((done) => done(image));
  const put = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 200 }));
  vi.stubGlobal('fetch', put);
  const create = vi.fn<Api['createAvatarUpload']>().mockResolvedValue({
    id: 8,
    url: 'https://storage.example.com/Avatar/tmp.webp',
  });
  const update = vi.fn<Api['updateAvatar']>().mockResolvedValue({ avatarUrl });
  const remove = vi.fn<Api['removeAvatar']>().mockResolvedValue(undefined);
  const api = { createAvatarUpload: create, updateAvatar: update, removeAvatar: remove };
  const session: Session = {
    user: { id: 3, nickname: 'reader', email: 'reader@example.com' },
    refresh: vi.fn<Session['refresh']>().mockResolvedValue(null),
    setAvatar: vi.fn<Session['setAvatar']>(),
  };
  return { ...useAvatarUpload(3, api, session), session, canvas, put, create, update, remove };
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('绑定失败后重试相同裁剪只上传一次，成功后刷新头像', async () => {
  const { uploadAvatar, canvas, update, create, put, session } = fixture();
  update.mockRejectedValueOnce(new Error('网络中断'));
  await expect(uploadAvatar(canvas, 'a')).rejects.toThrow('网络中断');
  expect(session.setAvatar).not.toHaveBeenCalled();
  await expect(uploadAvatar(canvas, 'a')).resolves.toBe(true);
  expect(create).toHaveBeenCalledTimes(1);
  expect(put).toHaveBeenCalledExactlyOnceWith(
    'https://storage.example.com/Avatar/tmp.webp',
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

it('保存期间切换账号后不回填头像，也不允许旧弹窗删除新账号头像', async () => {
  const { uploadAvatar, canvas, update, session, removeAvatar, remove } = fixture();
  update.mockImplementationOnce(async () => {
    session.user = { id: 4, nickname: 'other', email: 'other@example.com' };
    return { avatarUrl };
  });
  await expect(uploadAvatar(canvas, 'a')).resolves.toBe(false);
  await expect(removeAvatar()).resolves.toBe(false);
  expect(session.setAvatar).not.toHaveBeenCalled();
  expect(remove).not.toHaveBeenCalled();
});

it('删除成功后恢复默认头像，无需上传，且遇 401 时静默刷新会话', async () => {
  const { removeAvatar, remove, session, put } = fixture();
  await expect(removeAvatar()).resolves.toBe(true);
  expect(remove).toHaveBeenCalledOnce();
  expect(put).not.toHaveBeenCalled();
  expect(session.setAvatar).toHaveBeenCalledWith(3, undefined);
  expect(session.refresh).not.toHaveBeenCalled();

  remove.mockRejectedValueOnce(new ORPCError('UNAUTHORIZED'));
  await expect(removeAvatar()).rejects.toBeInstanceOf(ORPCError);
  expect(session.refresh).toHaveBeenCalledExactlyOnceWith({ silent: true });
});
