import { Injectable } from '@nestjs/common';

import { ObjectStorageService } from '#infra/storage/object-storage.service.ts';
import type { Resource } from '@moelian/db';

@Injectable()
export class ResourceUrlService {
  constructor(private readonly storage: ObjectStorageService) {}

  resolveOptionalUrl(resource: Pick<Resource, 'key'> | null | undefined): string | null {
    if (!resource) {
      return null;
    }
    return this.storage.getPublicReadUrl(resource.key);
  }
}
