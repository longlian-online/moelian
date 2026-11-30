import { Injectable } from '@nestjs/common';

import type { AdminTagAllItem, AdminTagListItem } from '@moelian/contracts/admin';
import { ResourceType } from '@moelian/contracts/common';
import type { PublicTagItem } from '@moelian/contracts/public';

import { ResourceUrlService } from '../resources/resource-url.service.ts';
import type { TagWithCover, TagWithCoverAndWorkCount } from './tags.repository.ts';

@Injectable()
export class TagsMapper {
  constructor(private readonly resourceUrlService: ResourceUrlService) {}

  toPublicItem(tag: TagWithCoverAndWorkCount): PublicTagItem {
    return {
      id: tag.id,
      content: tag.content,
      coverUrl: this.resourceUrlService.resolveUrl(tag.Cover, ResourceType.Cover),
      workTotal: tag.workTags.length,
    };
  }

  toAdminListItem(tag: TagWithCover): AdminTagListItem {
    return {
      id: tag.id,
      content: tag.content,
      coverUrl: this.resourceUrlService.resolveUrl(tag.Cover, ResourceType.Cover),
      createdAt: tag.created_at.toISOString(),
      updatedAt: tag.updated_at ? tag.updated_at.toISOString() : null,
    };
  }

  toAdminAllItem(tag: TagWithCoverAndWorkCount): AdminTagAllItem {
    return {
      id: tag.id,
      content: tag.content,
      coverUrl: this.resourceUrlService.resolveUrl(tag.Cover, ResourceType.Cover),
      workTotal: tag.workTags.length,
      createdAt: tag.created_at.toISOString(),
    };
  }
}
