import { ResourceType } from '@moelian/contracts/common';
import { normalizeStorageKey } from '@moelian/upload-engine/core';

/** 全站固定数据万象样式与读取鉴权分级唯一真源。 */
export const IMAGE_DELIVERY_STYLE_ACCESS = {
  cover_sm: 'public',
  cover_md: 'public',
  cover_share: 'public',
  tag_sm: 'public',
  tag_md: 'public',
  cover_lg: 'signed',
  avatar_sm: 'signed',
  avatar_lg: 'signed',
  novel_img: 'signed',
  manga_thumb: 'signed',
} as const;

export type ImageDeliveryStyle = keyof typeof IMAGE_DELIVERY_STYLE_ACCESS;

const PUBLIC_UNAUTHENTICATED_KEY_PREFIX = `${ResourceType.Cover}/`;

export const isPublicUnauthenticatedImageDeliveryStyle = (style: ImageDeliveryStyle): boolean =>
  IMAGE_DELIVERY_STYLE_ACCESS[style] === 'public';

export const isPublicUnauthenticatedImageKey = (storageKey: string): boolean => {
  if (
    storageKey.startsWith('/') ||
    !storageKey.startsWith(PUBLIC_UNAUTHENTICATED_KEY_PREFIX) ||
    storageKey.includes('?') ||
    storageKey.includes('#')
  ) {
    return false;
  }
  try {
    return normalizeStorageKey(storageKey).startsWith(PUBLIC_UNAUTHENTICATED_KEY_PREFIX);
  } catch {
    return false;
  }
};
