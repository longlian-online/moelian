import sharp from 'sharp';

import { AppError } from '#infra/errors/app-error.ts';
import { IMAGE_COMPRESSION_PROFILES } from '@moelian/contracts/common';
import {
  USER_AVATAR_MAX_BYTES,
  USER_AVATAR_MIN_SIDE,
  USER_AVATAR_SIDE,
} from '@moelian/contracts/user';

export const renderAvatar = async (url: string, size: number, key: string): Promise<Buffer> => {
  if (size < 1 || size >= USER_AVATAR_MAX_BYTES) {
    throw new AppError('RESOURCE_INVALID');
  }
  const response = await fetch(url, { signal: AbortSignal.timeout(10_000), redirect: 'error' });
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) !== size) {
    await response.body?.cancel();
    throw new AppError('RESOURCE_NOT_UPLOADED');
  }
  const bytes = Buffer.alloc(size);
  let offset = 0;
  for await (const chunk of response.body) {
    if (offset + chunk.length > size) {
      throw new AppError('RESOURCE_INVALID');
    }
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  if (offset !== size) {
    throw new AppError('RESOURCE_NOT_UPLOADED');
  }
  try {
    const image = sharp(bytes, { limitInputPixels: USER_AVATAR_SIDE ** 2, failOn: 'warning' });
    const { format, width, height, pages } = await image.metadata();
    if (
      (format !== 'webp' && format !== 'png') ||
      !key.endsWith(`.${format}`) ||
      width !== height ||
      width < USER_AVATAR_MIN_SIDE ||
      width > USER_AVATAR_SIDE ||
      (pages ?? 1) !== 1
    ) {
      throw new Error('Invalid avatar');
    }
    return await image
      .resize(USER_AVATAR_SIDE, USER_AVATAR_SIDE)
      .webp({ quality: IMAGE_COMPRESSION_PROFILES.userAvatar.webpQuality })
      .toBuffer();
  } catch (cause) {
    throw new AppError(
      'RESOURCE_INVALID',
      '头像须为边长 128 至 512 像素的正方形静态 WebP 或 PNG 图片',
      {
        cause,
      },
    );
  }
};
