import { createHash } from 'node:crypto';

import { parseCdnSignerConfig } from '#infra/config/cdn-config.ts';
import type { CdnSignerConfigInput, ParsedCdnSignerConfig } from '#infra/config/cdn-config.ts';
import { IMAGE_DELIVERY_STYLE_SEPARATOR } from '@moelian/contracts/common';
import { normalizeStorageKey } from '@moelian/upload-engine/core';

// encodeURIComponent 不会转义 RFC 3986 sub-delim（如 '!'），按字节编码以免与尾部样式分隔符冲突。
const ENCODED_STYLE_SEPARATOR = `%${IMAGE_DELIVERY_STYLE_SEPARATOR.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`;
const IMAGE_STYLE_NAME_PATTERN = /^[\w-]+$/;

export type CdnUrlSignerConfig = CdnSignerConfigInput;

export interface CdnSignOptions {
  style?: string;
  nowEpochSec?: number;
}

const assertValidStyleName = (style: string): void => {
  if (!IMAGE_STYLE_NAME_PATTERN.test(style)) {
    throw new Error(`非法图片分发样式: ${style}`);
  }
};

const encodeStorageKeyPath = (storageKey: string): string => {
  if (
    storageKey.trim().length === 0 ||
    storageKey.startsWith('/') ||
    storageKey.includes('?') ||
    storageKey.includes('#')
  ) {
    throw new Error('非法存储对象键');
  }
  let normalized: string;
  try {
    normalized = normalizeStorageKey(storageKey);
  } catch {
    throw new Error('非法存储对象键');
  }
  return normalized
    .split('/')
    .map((segment) =>
      encodeURIComponent(segment).replaceAll(
        IMAGE_DELIVERY_STYLE_SEPARATOR,
        ENCODED_STYLE_SEPARATOR,
      ),
    )
    .join('/');
};

export class CdnUrlSigner {
  private readonly state: ParsedCdnSignerConfig | null;

  constructor(config: CdnUrlSignerConfig) {
    if (!config.enabled) {
      this.state = null;
      return;
    }
    this.state = parseCdnSignerConfig(config);
  }

  get isEnabled(): boolean {
    return this.state !== null;
  }

  /** 按 EdgeOne Type D 公式签发路径令牌，样式名直接进入 requestPath 参与 MD5。 */
  sign(storageKey: string, options?: CdnSignOptions): string {
    const state = this.requireEnabledState();
    const style = options?.style;
    if (style !== undefined) {
      assertValidStyleName(style);
    }

    const nowEpochSec = options?.nowEpochSec ?? Math.floor(Date.now() / 1000);
    if (!Number.isSafeInteger(nowEpochSec) || nowEpochSec <= 0) {
      throw new Error('CDN 鉴权时间戳必须为正整数');
    }

    const encodedKey = encodeStorageKeyPath(storageKey);
    const styleSuffix = style ? `${IMAGE_DELIVERY_STYLE_SEPARATOR}${style}` : '';
    const requestPath = `${state.basePath}/${encodedKey}${styleSuffix}`;
    const bucketed = Math.floor(nowEpochSec / state.reuseWindowSeconds) * state.reuseWindowSeconds;
    const timestamp = bucketed > 0 ? bucketed : nowEpochSec;
    const token = createHash('md5')
      .update(`${state.authKey}${requestPath}${timestamp}`, 'utf8')
      .digest('hex');

    return `${state.origin}${requestPath}?token=${token}&t=${timestamp}`;
  }

  /** 生成不带临时签名的固定样式 URL（调用方须先完成公开样式与路径前缀业务授权校验）。 */
  buildUnsignedStyleUrl(storageKey: string, style: string): string {
    const state = this.requireEnabledState();
    assertValidStyleName(style);
    const encodedKey = encodeStorageKeyPath(storageKey);
    return `${state.origin}${state.basePath}/${encodedKey}${IMAGE_DELIVERY_STYLE_SEPARATOR}${style}`;
  }

  private requireEnabledState(): ParsedCdnSignerConfig {
    if (!this.state) {
      throw new Error('CDN 签名器未启用');
    }
    return this.state;
  }
}
