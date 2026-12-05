import { Injectable } from '@nestjs/common';

import { CosService } from '#infra/cos/cos.service.ts';
import type { Resource } from '@moelian/db';

@Injectable()
export class ResourceUrlService {
  constructor(private readonly cos: CosService) {}

  resolveOptionalUrl(resource: Pick<Resource, 'key'> | null | undefined): string | null {
    if (!resource) {
      return null;
    }
    return this.cos.getPublicReadUrl(resource.key);
  }
}
