import { Injectable } from '@nestjs/common';

import { ObjectStorageService } from '#infra/storage/object-storage.service.ts';
import type { Resource } from '@moelian/db';
import { extractFileStem, normalizeStoragePrefix } from '@moelian/upload-engine/core';

export interface DirectoryObjectUrlEntry {
  storageName: string;
  url: string;
  size: number;
}

@Injectable()
export class ResourceUrlService {
  constructor(private readonly storage: ObjectStorageService) {}

  resolveOptionalUrl(resource: Pick<Resource, 'key'> | null | undefined): string | null {
    if (!resource) {
      return null;
    }
    return this.storage.getPublicReadUrl(resource.key);
  }

  async getDirAllObjectUrls(prefix: string): Promise<Array<string>> {
    const objects = await this.storage.listDirectoryObjects(prefix);
    return objects
      .filter((object) => object.size > 0)
      .map((object) => this.storage.getPublicReadUrl(object.key));
  }

  async getDirAllObjectEntries(prefix: string): Promise<Array<DirectoryObjectUrlEntry>> {
    const normalizedPrefix = normalizeStoragePrefix(prefix);
    const objects = await this.storage.listDirectoryObjects(normalizedPrefix);
    return objects
      .filter((object) => object.size > 0 && object.key.startsWith(normalizedPrefix))
      .map((object) => ({
        storageName: object.key.slice(normalizedPrefix.length),
        url: this.storage.getPublicReadUrl(object.key),
        size: object.size,
      }))
      .filter((entry) => entry.storageName.length > 0 && !entry.storageName.includes('/'))
      .toSorted((left, right) => left.storageName.localeCompare(right.storageName));
  }

  async getDirAllObjectUrlMap(prefix: string): Promise<Array<{ key: string; url: string }>> {
    const objects = await this.storage.listDirectoryObjects(prefix);
    return objects
      .filter((object) => object.size > 0)
      .map((object) => ({
        key: extractFileStem(object.key),
        url: this.storage.getPublicReadUrl(object.key),
      }));
  }
}
