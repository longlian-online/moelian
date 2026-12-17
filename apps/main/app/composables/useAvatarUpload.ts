import type { UserApiClient } from '~/composables/useUserApi';
import { encodeAvatar } from '~/utils/userAvatar';

type AvatarApi = Pick<UserApiClient, 'createAvatarUpload' | 'updateAvatar' | 'removeAvatar'>;
type AvatarSession = Pick<ReturnType<typeof useUserAuthStore>, 'user' | 'refresh' | 'setAvatar'>;

export const useAvatarUpload = (
  userId: number,
  api: AvatarApi = useUserApi(),
  session: AvatarSession = useUserAuthStore(),
) => {
  // 直传成功但绑定失败时，同一张图的同一裁剪区域可以复用资源。
  let pending: { cropKey: string; resourceId: number } | undefined;

  const uploadCrop = async (canvas: HTMLCanvasElement, cropKey: string) => {
    if (pending?.cropKey === cropKey) return pending.resourceId;
    const image = await encodeAvatar(canvas);
    const { id: resourceId, url } = await api.createAvatarUpload({ body: { size: image.size } });
    const response = await fetch(url, {
      method: 'PUT',
      body: image,
      credentials: 'omit',
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error('头像上传失败');
    pending = { resourceId, cropKey };
    return resourceId;
  };

  const isCurrentUser = () => session.user?.id === userId;

  const save = async (change: () => Promise<string | undefined>) => {
    await session.refresh({ silent: true });
    if (!isCurrentUser()) return false;
    try {
      const avatarUrl = await change();
      pending = undefined;
      if (!isCurrentUser()) return false;
      session.setAvatar(userId, avatarUrl);
      return true;
    } catch (cause) {
      const code = extractOrpcErrorCode(cause);
      if (code === 'RESOURCE_INVALID' || code === 'RESOURCE_NOT_UPLOADED') pending = undefined;
      if (code === 'UNAUTHORIZED') await session.refresh({ silent: true });
      throw cause;
    }
  };

  const uploadAvatar = (canvas: HTMLCanvasElement, cropKey: string) =>
    save(async () => {
      const resourceId = await uploadCrop(canvas, cropKey);
      const result = await api.updateAvatar({ body: { resourceId } });
      return result.avatarUrl;
    });

  const removeAvatar = () =>
    save(async () => {
      await api.removeAvatar();
      return undefined;
    });

  return { uploadAvatar, removeAvatar };
};
