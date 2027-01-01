import { Injectable } from '@nestjs/common';

import type { WorkVisitCount } from '#modules/analytics/analytics-query.service.ts';
import type { ImageDeliveryStyle } from '#modules/resources/resource-url.service.ts';
import { ResourceUrlService } from '#modules/resources/resource-url.service.ts';
import type {
  AdminFeaturedWorkSnapshot,
  AdminWorkDetail,
  AdminWorkListItem,
} from '@moelian/contracts/admin';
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
  WorkWithCover,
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
    return this.buildPublicSummary(work, latestChapter, 'cover_sm');
  }

  toAdminFeaturedSnapshot(
    work: WorkWithCover,
    publishedChapterCount: number,
  ): AdminFeaturedWorkSnapshot {
    return {
      id: work.id,
      title: work.title,
      author: work.author,
      contentType: work.content_type,
      status: work.status,
      coverUrl: this.resourceUrlService.resolveOptionalUrl(work.cover, 'cover_sm'),
      publishedChapterCount,
    };
  }

  toPublicDetail(
    work: WorkWithCoverAndTags,
    chapters: Array<PublicChapterIndexRow>,
  ): PublicWorkDetail {
    const latestChapter = chapters.at(-1);
    return {
      ...this.buildPublicSummary(
        work,
        latestChapter
          ? { sort_order: latestChapter.sort_order, published_count: chapters.length }
          : undefined,
        'cover_md',
      ),
      shareCoverUrl: this.resourceUrlService.resolveOptionalUrl(work.cover, 'cover_share'),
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
      coverUrl: this.resourceUrlService.resolveOptionalUrl(work.cover, 'cover_sm'),
      contentType: work.content_type,
    };
  }

  toAdminListItem(
    work: WorkWithCoverAndTags,
    health: WorkHealthCounts = EMPTY_HEALTH,
    visitCount?: WorkVisitCount,
  ): AdminWorkListItem {
    return this.buildAdminListItem(work, health, visitCount, 'cover_sm');
  }

  toAdminDetail(
    work: WorkWithCoverAndTags,
    health: WorkHealthCounts = EMPTY_HEALTH,
    visitCount?: WorkVisitCount,
  ): AdminWorkDetail {
    return {
      ...this.buildAdminListItem(work, health, visitCount, 'cover_md'),
      coverId: work.cover_id,
    };
  }

  private buildPublicSummary(
    work: WorkWithCoverAndTags,
    latestChapter:
      | Pick<LatestPublishedChapterSummary, 'sort_order' | 'published_count'>
      | undefined,
    coverStyle: ImageDeliveryStyle,
  ): PublicWorkSummary {
    return {
      id: work.id,
      title: work.title,
      coverUrl: this.resourceUrlService.resolveOptionalUrl(work.cover, coverStyle),
      author: work.author,
      group: work.group,
      contentType: work.content_type,
      lengthType: work.length_type,
      serialStatus: work.serial_status,
      description: work.description,
      tags: work.workTags.flatMap((wt) => (wt.tag ? [wt.tag] : [])),
      publishedChapterCount: latestChapter?.published_count ?? 0,
      lastChapterSortOrder: latestChapter?.sort_order ?? null,
      lastChapterPublishedAt: work.last_chapter_published_at
        ? work.last_chapter_published_at.toISOString()
        : null,
      publishedAt: work.published_at ? work.published_at.toISOString() : null,
      updatedAt: work.updated_at.toISOString(),
    };
  }

  private buildAdminListItem(
    work: WorkWithCoverAndTags,
    health: WorkHealthCounts,
    visitCount: WorkVisitCount | undefined,
    coverStyle: ImageDeliveryStyle,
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
      coverUrl: this.resourceUrlService.resolveOptionalUrl(work.cover, coverStyle),
      tags: work.workTags.flatMap((wt) => (wt.tag ? [wt.tag] : [])),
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
}
