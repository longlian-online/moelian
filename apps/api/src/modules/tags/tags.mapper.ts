import { Injectable } from '@nestjs/common';

import { ResourceUrlService } from '#modules/resources/resource-url.service.ts';
import type { AdminTagAllItem, AdminTagListItem } from '@moelian/contracts/admin';
import type { PublicTagItem } from '@moelian/contracts/public';
import { PublishStatus } from '@moelian/db';
import type { Prisma } from '@moelian/db';

export const TAG_WITH_PUBLIC_WORK_COUNT_INCLUDE = {
  cover: true,
  _count: {
    select: {
      workTags: {
        where: {
          work: {
            deleted_at: null,
            status: PublishStatus.Published,
            submitter_id: null,
          },
        },
      },
    },
  },
} satisfies Prisma.TagInclude;

export const TAG_WITH_ADMIN_WORK_COUNT_INCLUDE = {
  cover: true,
  _count: {
    select: {
      workTags: {
        where: {
          work: {
            deleted_at: null,
          },
        },
      },
    },
  },
} satisfies Prisma.TagInclude;

type TagWithPublicWorkCount = Prisma.TagGetPayload<{
  include: typeof TAG_WITH_PUBLIC_WORK_COUNT_INCLUDE;
}>;

type TagWithAdminWorkCount = Prisma.TagGetPayload<{
  include: typeof TAG_WITH_ADMIN_WORK_COUNT_INCLUDE;
}>;

@Injectable()
export class TagsMapper {
  constructor(private readonly resourceUrlService: ResourceUrlService) {}

  toPublicItem(tag: TagWithPublicWorkCount): PublicTagItem {
    return {
      id: tag.id,
      kind: tag.kind,
      name: tag.name,
      coverUrl: this.resourceUrlService.resolveOptionalUrl(tag.cover, 'tag_md'),
      thumbnailUrl: this.resourceUrlService.resolveOptionalUrl(tag.cover, 'tag_sm'),
      workTotal: tag._count.workTags,
    };
  }

  toAdminListItem(tag: TagWithAdminWorkCount): AdminTagListItem {
    return {
      id: tag.id,
      kind: tag.kind,
      name: tag.name,
      coverId: tag.cover_id,
      coverUrl: this.resourceUrlService.resolveOptionalUrl(tag.cover, 'tag_md'),
      workTotal: tag._count.workTags,
      createdAt: tag.created_at.toISOString(),
      updatedAt: tag.updated_at.toISOString(),
    };
  }

  toAdminAllItem(tag: TagWithAdminWorkCount): AdminTagAllItem {
    return {
      id: tag.id,
      kind: tag.kind,
      name: tag.name,
      coverUrl: this.resourceUrlService.resolveOptionalUrl(tag.cover, 'tag_sm'),
      workTotal: tag._count.workTags,
      createdAt: tag.created_at.toISOString(),
    };
  }
}
