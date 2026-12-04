import { Injectable } from '@nestjs/common';

import { CosService } from '#infra/cos/cos.service.ts';
import type { ResourceType } from '@moelian/contracts/common';
import type { Resource } from '@moelian/db';

@Injectable()
export class ResourceUrlService {
  constructor(private readonly cos: CosService) {}

  defaultKey(type: ResourceType): string {
    return `Default/${type}`;
  }

  resolveDefaultUrl(type: ResourceType): string {
    return this.cos.getPublicReadUrl(this.defaultKey(type));
  }

  resolveUrl(resource: Pick<Resource, 'key'> | null | undefined, type: ResourceType): string {
    if (!resource) {
      return this.resolveDefaultUrl(type);
    }
    return this.cos.getPublicReadUrl(resource.key);
  }
}
