import { APP_ERROR_MESSAGES } from '@moelian/contracts/common';
import { captureClientError } from '~/composables/useAnalytics';
import type { UserApiClient } from '~/composables/useUserApi';
import { encodeAvatar } from '~/utils/userAvatar';

type AvatarApi = Pick<UserApiClient, 'createAvatarUpload' | 'updateAvatar'>;
type AvatarSession = Pick<ReturnType<typeof useUserAuthStore>, 'user' | 'refresh' | 'setAvatar'>;

const AVATAR_ERROR_NAMES = new Set(['TimeoutError', 'TypeError', 'SecurityError', 'EncodingError']);

const reportAvatarFailure = (
  stage: string,
  cause: unknown,
  code?: string,
  uploadStatus?: number,
) => {
  if (cause instanceof Error && cause.name === 'AbortError') return;
  // 签名地址和用户输入可能出现在异常名称、消息或堆栈中，只上报已知分类。
  const tags: Record<string, string | number> = { feature: 'avatar', stage, reason: 'Error' };
  if (code && Object.hasOwn(APP_ERROR_MESSAGES, code)) {
    tags.reason = code;
  } else if (cause instanceof Error && AVATAR_ERROR_NAMES.has(cause.name)) {
    tags.reason = cause.name;
  }
  const status = uploadStatus ?? extractOrpcErrorStatus(cause);
  if (status !== undefined) tags.status = status;
  void captureClientError(new Error(`Avatar upload failed: ${stage}`), tags);
};

export const useAvatarUpload = (
  userId: number,
  api: AvatarApi = useUserApi(),
  session: AvatarSession = useUserAuthStore(),
) => {
  // 直传成功但绑定失败时，同一张图的同一裁剪区域可以复用资源。
  let pending: { cropKey: string; resourceId: number } | undefined;

  const isCurrentUser = () => session.user?.id === userId;

  const uploadAvatar = async (canvas: HTMLCanvasElement, cropKey: string) => {
    if (!isCurrentUser()) return false;
    let stage = 'encode';
    let uploadStatus: number | undefined;
    try {
      if (pending?.cropKey !== cropKey) {
        const image = await encodeAvatar(canvas);
        const ext = image.type === 'image/png' ? 'png' : 'webp';
        stage = 'sign';
        const { id: resourceId, url } = await api.createAvatarUpload({
          body: { size: image.size, ext },
        });
        stage = 'upload';
        const response = await fetch(url, {
          method: 'PUT',
          body: image,
          credentials: 'omit',
          signal: AbortSignal.timeout(30_000),
        });
        if (!response.ok) {
          uploadStatus = response.status;
          throw new Error('头像上传失败');
        }
        pending = { resourceId, cropKey };
      }
      stage = 'bind';
      const { avatarUrl } = await api.updateAvatar({ body: { resourceId: pending.resourceId } });
      pending = undefined;
      if (!isCurrentUser()) return false;
      session.setAvatar(userId, avatarUrl);
      return true;
    } catch (cause) {
      const code = extractOrpcErrorCode(cause);
      if (code === 'RESOURCE_INVALID' || code === 'RESOURCE_NOT_UPLOADED') pending = undefined;
      if (code === 'UNAUTHORIZED') {
        await session.refresh({ silent: true });
      } else {
        reportAvatarFailure(stage, cause, code, uploadStatus);
      }
      throw cause;
    }
  };

  return { uploadAvatar };
};
