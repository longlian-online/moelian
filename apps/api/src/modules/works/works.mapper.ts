import { Injectable } from '@nestjs/common';

import type { AdminWorkDetail, AdminWorkListItem } from '@moelian/contracts/admin';
import { ResourceType } from '@moelian/contracts/common';
import type { PublicWorkDetail, PublicWorkSummary } from '@moelian/contracts/public';
import type { Chapter, Prisma } from '@moelian/db';

import type { WorkVisitCount } from '../analytics/analytics-query.service.ts';
import { ResourceUrlService } from '../resources/resource-url.service.ts';

export const WORK_INCLUDE = {
  Cover: true,
  workTags: {
    where: { tag: { deleted_at: null } },
    select: {
      tag: {
        select: { id: true, content: true },
      },
    },
  },
} satisfies Prisma.WorkInclude;

export type WorkWithCoverAndTags = Prisma.WorkGetPayload<{
  include: typeof WORK_INCLUDE;
}>;

@Injectable()
export class WorksMapper {
  constructor(private readonly resourceUrlService: ResourceUrlService) {}

  toPublicSummary(
    work: WorkWithCoverAndTags,
    latestChapter: Pick<Chapter, 'no' | 'created_at'> | undefined,
  ): PublicWorkSummary {
    return {
      id: work.id,
      title: work.title,
      coverUrl: this.resourceUrlService.resolveUrl(work.Cover, ResourceType.Cover),
      author: work.author,
      group: work.group,
      contentType: work.content_type,
      lengthType: work.length_type,
      serialStatus: work.serial_status,
      description: work.description,
      tags: work.workTags.map((wt) => wt.tag.content),
      lastChapterNo: latestChapter?.no ?? null,
      chapterUpdatedAt: latestChapter ? latestChapter.created_at.toISOString() : null,
    };
  }

  toPublicDetail(
    work: WorkWithCoverAndTags,
    latestChapter: Pick<Chapter, 'no' | 'title' | 'created_at'> | null,
    chapters: ReadonlyArray<Pick<Chapter, 'id' | 'title' | 'no'>>,
  ): PublicWorkDetail {
    return {
      ...this.toPublicSummary(work, latestChapter ?? undefined),
      lastChapterTitle: latestChapter?.title ?? null,
      chapters: chapters.map((chapter) => ({
        id: chapter.id,
        title: chapter.title,
        no: chapter.no,
      })),
    };
  }

  toAdminListItem(work: WorkWithCoverAndTags, visitCount?: WorkVisitCount): AdminWorkListItem {
    return {
      id: work.id,
      bizNo: work.biz_no,
      title: work.title,
      author: work.author,
      group: work.group,
      contentType: work.content_type,
      lengthType: work.length_type,
      serialStatus: work.serial_status,
      status: work.status,
      description: work.description,
      coverUrl: this.resourceUrlService.resolveUrl(work.Cover, ResourceType.Cover),
      tags: work.workTags.map((wt) => wt.tag.content),
      viewCount: visitCount?.viewCount ?? 0,
      chapterViewCount: visitCount?.chapterViewCount ?? 0,
      createdAt: work.created_at.toISOString(),
    };
  }

  toAdminDetail(work: WorkWithCoverAndTags, visitCount?: WorkVisitCount): AdminWorkDetail {
    return {
      ...this.toAdminListItem(work, visitCount),
      typeId: work.type_id,
      coverId: work.cover_id,
      tagIds: work.workTags.map((wt) => wt.tag.id),
      updatedAt: work.updated_at ? work.updated_at.toISOString() : null,
    };
  }
}
