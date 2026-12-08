import { Injectable } from '@nestjs/common';

import type { WorkVisitCount } from '#modules/analytics/analytics-query.service.ts';
import { ResourceUrlService } from '#modules/resources/resource-url.service.ts';
import type { AdminWorkDetail, AdminWorkListItem } from '@moelian/contracts/admin';
import type {
  PublicWorkDetail,
  PublicWorkSuggestion,
  PublicWorkSummary,
} from '@moelian/contracts/public';

import type {
  LatestPublishedChapterSummary,
  PublicChapterIndexRow,
  WorkHealthCounts,
  WorkSuggestionRow,
  WorkWithCoverAndTags,
} from './works.repository.ts';

const EMPTY_HEALTH: WorkHealthCounts = {
  publishedChapterCount: 0,
  totalChapterCount: 0,
  readyDraftChapterCount: 0,
  classificationCount: 0,
};

@Injectable()
export class WorksMapper {
  constructor(private readonly resourceUrlService: ResourceUrlService) {}

  toPublicSummary(
    work: WorkWithCoverAndTags,
    latestChapter:
      | Pick<LatestPublishedChapterSummary, 'sort_order' | 'published_count'>
      | undefined,
  ): PublicWorkSummary {
    return {
      id: work.id,
      title: work.title,
      coverUrl: this.resourceUrlService.resolveOptionalUrl(work.cover),
      author: work.author,
      group: work.group,
      contentType: work.content_type,
      lengthType: work.length_type,
      serialStatus: work.serial_status,
      description: work.description,
      tags: work.workTags.map((wt) => wt.tag),
      publishedChapterCount: latestChapter?.published_count ?? 0,
      lastChapterSortOrder: latestChapter?.sort_order ?? null,
      lastChapterPublishedAt: work.last_chapter_published_at
        ? work.last_chapter_published_at.toISOString()
        : null,
    };
  }

  toPublicDetail(
    work: WorkWithCoverAndTags,
    chapters: ReadonlyArray<PublicChapterIndexRow>,
  ): PublicWorkDetail {
    const latestChapter = chapters.at(-1);
    return {
      ...this.toPublicSummary(
        work,
        latestChapter
          ? { sort_order: latestChapter.sort_order, published_count: chapters.length }
          : undefined,
      ),
      lastChapterTitle: latestChapter?.title ?? null,
      chapters: chapters.map((chapter) => ({
        id: chapter.id,
        title: chapter.title,
        sortOrder: chapter.sort_order,
        pageCount: chapter.page_count,
        wordCount: chapter.word_count,
      })),
    };
  }

  toPublicSuggestion(work: WorkSuggestionRow): PublicWorkSuggestion {
    return {
      id: work.id,
      title: work.title,
      author: work.author,
      group: work.group,
      coverUrl: this.resourceUrlService.resolveOptionalUrl(work.cover),
      contentType: work.content_type,
    };
  }

  toAdminListItem(
    work: WorkWithCoverAndTags,
    health: WorkHealthCounts = EMPTY_HEALTH,
    visitCount?: WorkVisitCount,
  ): AdminWorkListItem {
    return {
      id: work.id,
      title: work.title,
      author: work.author,
      group: work.group,
      contentType: work.content_type,
      lengthType: work.length_type,
      serialStatus: work.serial_status,
      status: work.status,
      description: work.description,
      coverUrl: this.resourceUrlService.resolveOptionalUrl(work.cover),
      tags: work.workTags.map((wt) => wt.tag),
      publishedChapterCount: health.publishedChapterCount,
      totalChapterCount: health.totalChapterCount,
      readyDraftChapterCount: health.readyDraftChapterCount,
      classificationCount: health.classificationCount,
      viewCount: visitCount?.viewCount ?? 0,
      chapterViewCount: visitCount?.chapterViewCount ?? 0,
      publishedAt: work.published_at ? work.published_at.toISOString() : null,
      lastChapterPublishedAt: work.last_chapter_published_at
        ? work.last_chapter_published_at.toISOString()
        : null,
      createdAt: work.created_at.toISOString(),
      updatedAt: work.updated_at.toISOString(),
    };
  }

  toAdminDetail(
    work: WorkWithCoverAndTags,
    health: WorkHealthCounts = EMPTY_HEALTH,
    visitCount?: WorkVisitCount,
  ): AdminWorkDetail {
    return {
      ...this.toAdminListItem(work, health, visitCount),
      coverId: work.cover_id,
    };
  }
}
