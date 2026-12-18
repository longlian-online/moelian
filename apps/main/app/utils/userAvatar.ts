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

export const encodeAvatar = (canvas: HTMLCanvasElement): Promise<Blob> =>
  new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob?.type === 'image/webp' && blob.size > 0 && blob.size < USER_AVATAR_MAX_BYTES) {
          resolve(blob);
        } else {
          reject(new Error('无法生成 WebP 头像'));
        }
      },
      'image/webp',
      0.9,
    );
  });
