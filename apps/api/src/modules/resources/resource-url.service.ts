import { Inject, Injectable, Optional } from '@nestjs/common';
import type { Redis } from 'ioredis';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { AppLoggerService } from '#infra/observability/logger.service.ts';
import { REDIS_CLIENT } from '#infra/redis/redis.tokens.ts';
import { CdnUrlSigner } from '#infra/storage/cdn-url-signer.ts';
import { ObjectStorageService } from '#infra/storage/object-storage.service.ts';
import { NOVEL_IMAGE_ALLOWED_EXTS } from '@moelian/contracts/common';
import type { Resource } from '@moelian/db';
import {
  extractFileExtension,
  extractFileStem,
  normalizeStoragePrefix,
} from '@moelian/upload-engine/core';
import type { StorageDirectoryObject } from '@moelian/upload-engine/server';

import {
  isPublicUnauthenticatedImageDeliveryStyle,
  isPublicUnauthenticatedImageKey,
} from './image-delivery-style.helper.ts';
import type { ImageDeliveryStyle } from './image-delivery-style.helper.ts';

export type { ImageDeliveryStyle };

const STATIC_NOVEL_IMAGE_EXTS: ReadonlySet<string> = new Set(
  NOVEL_IMAGE_ALLOWED_EXTS.filter((ext) => ext !== 'gif'),
);
const COS_DIRECTORY_CACHE_TTL_SECONDS = 30 * 60;

const parseCachedDirectoryObjects = (raw: string): Array<StorageDirectoryObject> | null => {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return null;
    }
    const items: Array<StorageDirectoryObject> = [];
    for (const item of parsed) {
      if (
        typeof item !== 'object' ||
        item === null ||
        typeof Reflect.get(item, 'key') !== 'string' ||
        typeof Reflect.get(item, 'size') !== 'number'
      ) {
        return null;
      }
      items.push({
        key: Reflect.get(item, 'key') as string,
        size: Reflect.get(item, 'size') as number,
      });
    }
    return items;
  } catch {
    return null;
  }
};

export interface DirectoryObjectUrlEntry {
  storageName: string;
  url: string;
  thumbnailUrl?: string;
  size: number;
}

export interface DirectoryObjectUrlEntriesOptions {
  thumbnailStyle?: ImageDeliveryStyle;
}

export interface DirectoryObjectUrlMapOptions {
  style?: ImageDeliveryStyle;
}

@Injectable()
export class ResourceUrlService {
  constructor(
    private readonly storage: ObjectStorageService,
    private readonly cdnSigner?: CdnUrlSigner,
    @Optional() @Inject(REDIS_CLIENT) private readonly redis?: Redis | null,
    @Optional() private readonly envConfig?: AppConfigService,
    @Optional() private readonly logger?: AppLoggerService,
  ) {}

  resolveUrl(key: string, style?: ImageDeliveryStyle): string {
    if (this.cdnSigner?.isEnabled) {
      if (
        style !== undefined &&
        isPublicUnauthenticatedImageDeliveryStyle(style) &&
        isPublicUnauthenticatedImageKey(key)
      ) {
        return this.cdnSigner.buildUnsignedStyleUrl(key, style);
      }
      return this.cdnSigner.sign(key, style ? { style } : undefined);
    }
    return this.storage.getPublicReadUrl(key);
  }

  resolveOptionalUrl(
    resource: Pick<Resource, 'key'> | null | undefined,
    style?: ImageDeliveryStyle,
  ): string | null {
    if (!resource) {
      return null;
    }
    return this.resolveUrl(resource.key, style);
  }

  async getDirAllObjectEntries(
    prefix: string,
    options?: DirectoryObjectUrlEntriesOptions,
  ): Promise<Array<DirectoryObjectUrlEntry>> {
    const normalizedPrefix = normalizeStoragePrefix(prefix);
    const objects = await this.listDirectoryObjectsCached(normalizedPrefix);
    const thumbnailStyle = options?.thumbnailStyle;
    return objects
      .filter((object) => object.size > 0 && object.key.startsWith(normalizedPrefix))
      .map((object) => {
        const entry: DirectoryObjectUrlEntry = {
          storageName: object.key.slice(normalizedPrefix.length),
          url: this.resolveUrl(object.key),
          size: object.size,
        };
        if (thumbnailStyle) {
          entry.thumbnailUrl = this.resolveUrl(object.key, thumbnailStyle);
        }
        return entry;
      })
      .filter((entry) => entry.storageName.length > 0 && !entry.storageName.includes('/'))
      .toSorted((left, right) => left.storageName.localeCompare(right.storageName));
  }

  async getDirAllObjectUrlMap(
    prefix: string,
    options?: DirectoryObjectUrlMapOptions,
  ): Promise<Array<{ key: string; url: string }>> {
    const objects = await this.listDirectoryObjectsCached(prefix);
    const style = options?.style;
    return objects
      .filter((object) => object.size > 0)
      .map((object) => {
        // 小说插图仅对静态图格式套用样式，.gif 动图与 index.json 原样签发透传。
        const appliedStyle =
          style && STATIC_NOVEL_IMAGE_EXTS.has(extractFileExtension(object.key))
            ? style
            : undefined;
        return {
          key: extractFileStem(object.key),
          url: this.resolveUrl(object.key, appliedStyle),
        };
      });
  }

  private async listDirectoryObjectsCached(prefix: string): Promise<Array<StorageDirectoryObject>> {
    const normalizedPrefix = normalizeStoragePrefix(prefix);
    const cacheKey = `${this.envConfig?.redis.keyPrefix ?? 'moelian'}:cos:dir:${normalizedPrefix}`;
    if (this.redis) {
      try {
        const cached = await this.redis.get(cacheKey);
        if (cached) {
          const parsed = parseCachedDirectoryObjects(cached);
          if (parsed) {
            return parsed;
          }
        }
      } catch (error: unknown) {
        this.logger?.warn('COS 目录缓存读取降级', {
          event: 'cos_cache.redis_degraded',
          op: 'get',
          prefix: normalizedPrefix,
          error,
        });
      }
    }

    const objects = await this.storage.listDirectoryObjects(prefix);
    if (this.redis && objects.length > 0) {
      try {
        await this.redis.set(
          cacheKey,
          JSON.stringify(objects.map((item) => ({ key: item.key, size: item.size }))),
          'EX',
          COS_DIRECTORY_CACHE_TTL_SECONDS,
        );
      } catch (error: unknown) {
        this.logger?.warn('COS 目录缓存写入降级', {
          event: 'cos_cache.redis_degraded',
          op: 'set',
          prefix: normalizedPrefix,
          error,
        });
      }
    }

    return objects;
  }
}
