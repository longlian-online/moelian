import { USER_AVATAR_MAX_BYTES, USER_AVATAR_MIN_SIDE } from '@moelian/contracts/user';

const ALLOWED_AVATAR_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_AVATAR_SOURCE_PIXELS = 25_000_000;

export const validateAvatar = async (file: File): Promise<string> => {
  if (!ALLOWED_AVATAR_MIME_TYPES.has(file.type)) {
    return '请选择 JPG、PNG 或 WebP 图片。';
  }
  if (file.size >= USER_AVATAR_MAX_BYTES) {
    return '图片大小须小于 2 MB。';
  }
  try {
    const image = await createImageBitmap(file);
    const { width, height } = image;
    image.close();
    if (Math.min(width, height) < USER_AVATAR_MIN_SIDE) {
      return '图片宽高都需至少 128 像素。';
    }
    if (width * height > MAX_AVATAR_SOURCE_PIXELS) {
      return '图片分辨率过高，请缩小后重试。';
    }
    return '';
  } catch {
    return '无法读取图片，请重新选择。';
  }
};

export class AvatarEncodingError extends Error {
  constructor(options?: ErrorOptions) {
    super('头像处理失败，请重新选择图片。', options);
  }
}

export const encodeAvatar = async (canvas: HTMLCanvasElement): Promise<Blob> => {
  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, 'image/webp', 0.9);
  }).catch((cause: unknown) => {
    throw new AvatarEncodingError({ cause });
  });
  // WebKit 无法导出 WebP 时会按 Canvas 规范返回 PNG。
  if (
    !blob ||
    (blob.type !== 'image/webp' && blob.type !== 'image/png') ||
    blob.size === 0 ||
    blob.size >= USER_AVATAR_MAX_BYTES
  ) {
    throw new AvatarEncodingError();
  }
  return blob;
};
