import { Injectable } from '@nestjs/common';

import { ResourceUrlService } from '#modules/resources/resource-url.service.ts';
import type { AdminTagAllItem, AdminTagListItem } from '@moelian/contracts/admin';
import { ResourceType } from '@moelian/contracts/common';
import type { PublicTagItem } from '@moelian/contracts/public';
import { Status } from '@moelian/db';
import type { Prisma } from '@moelian/db';

export const TAG_WITH_COVER_INCLUDE = {
  Cover: true,
} satisfies Prisma.TagInclude;

export const TAG_WITH_ENABLED_WORK_COUNT_INCLUDE = {
  Cover: true,
  workTags: {
    where: {
      work: {
        deleted_at: null,
        status: Status.Enable,
      },
    },
    select: { id: true },
  },
} satisfies Prisma.TagInclude;

type TagWithCover = Prisma.TagGetPayload<{
  include: typeof TAG_WITH_COVER_INCLUDE;
}>;

type TagWithCoverAndWorkCount = Prisma.TagGetPayload<{
  include: typeof TAG_WITH_ENABLED_WORK_COUNT_INCLUDE;
}>;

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
