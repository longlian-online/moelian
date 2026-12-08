import { Injectable } from '@nestjs/common';

import { ObjectStorageService } from '#infra/storage/object-storage.service.ts';
import type { Resource } from '@moelian/db';
import { extractFileStem } from '@moelian/upload-engine/core';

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

  async getDirAllObjectUrlMap(
    prefix: string,
  ): Promise<Array<{ readonly key: string; readonly url: string }>> {
    const objects = await this.storage.listDirectoryObjects(prefix);
    return objects
      .filter((object) => object.size > 0)
      .map((object) => ({
        key: extractFileStem(object.key),
        url: this.storage.getPublicReadUrl(object.key),
      }));
  }
}
