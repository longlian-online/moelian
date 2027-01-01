import { Injectable } from '@nestjs/common';

import { ResourceUrlService } from '#modules/resources/resource-url.service.ts';
import type { AdminTagAllItem, AdminTagListItem } from '@moelian/contracts/admin';
import type { PublicTagItem } from '@moelian/contracts/public';
import type { Models, Shape } from '@moelian/db';

export type TagWithWorkCount = Shape<Models.public_Tag, { '+': 'cover' }> & {
  workTags: number;
};

@Injectable()
export class TagsMapper {
  constructor(private readonly resourceUrlService: ResourceUrlService) {}

  toPublicItem(tag: TagWithWorkCount): PublicTagItem {
    return {
      id: tag.id,
      kind: tag.kind,
      name: tag.name,
      coverUrl: this.resourceUrlService.resolveOptionalUrl(tag.cover, 'tag_md'),
      thumbnailUrl: this.resourceUrlService.resolveOptionalUrl(tag.cover, 'tag_sm'),
      workTotal: tag.workTags,
    };
  }

  toAdminListItem(tag: TagWithWorkCount): AdminTagListItem {
    return {
      id: tag.id,
      kind: tag.kind,
      name: tag.name,
      coverId: tag.cover_id,
      coverUrl: this.resourceUrlService.resolveOptionalUrl(tag.cover, 'tag_md'),
      workTotal: tag.workTags,
      createdAt: tag.created_at.toISOString(),
      updatedAt: tag.updated_at.toISOString(),
    };
  }

  toAdminAllItem(tag: TagWithWorkCount): AdminTagAllItem {
    return {
      id: tag.id,
      kind: tag.kind,
      name: tag.name,
      coverUrl: this.resourceUrlService.resolveOptionalUrl(tag.cover, 'tag_sm'),
      workTotal: tag.workTags,
      createdAt: tag.created_at.toISOString(),
    };
  }
}
