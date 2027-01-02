import { Injectable } from '@nestjs/common';

import { CdnUrlSigner } from '#infra/storage/cdn-url-signer.ts';
import { ObjectStorageService } from '#infra/storage/object-storage.service.ts';
import {
  extractFileExtension,
  extractFileStem,
  NOVEL_IMAGE_ALLOWED_EXTS,
} from '@moelian/contracts/common';
import type { Models, Shape } from '@moelian/db';
import { normalizeStoragePrefix } from '@moelian/upload-engine/core';

import type { ImageDeliveryStyle } from './image-delivery-style.helper.ts';
import {
  isPublicUnauthenticatedImageDeliveryStyle,
  isPublicUnauthenticatedImageKey,
} from './image-delivery-style.helper.ts';

export type { ImageDeliveryStyle };

const STATIC_NOVEL_IMAGE_EXTS: ReadonlySet<string> = new Set(
  NOVEL_IMAGE_ALLOWED_EXTS.filter((ext) => ext !== 'gif'),
);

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
    resource: Shape<Models.public_Resource, { '+': 'key' }> | null | undefined,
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
    const objects = await this.storage.listDirectoryObjects(normalizedPrefix);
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
    const objects = await this.storage.listDirectoryObjects(prefix);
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
}
