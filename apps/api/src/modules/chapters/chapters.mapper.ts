import { Injectable } from '@nestjs/common';

import type { AdminChapterListItem } from '@moelian/contracts/admin';
import type { PublicChapterContent, PublicWorkChapterItem } from '@moelian/contracts/public';
import type { Chapter, Prisma } from '@moelian/db';
import { ContentType } from '@moelian/db';

export const ENABLED_CHAPTER_WORK_INCLUDE = {
  Work: {
    select: {
      id: true,
      title: true,
      author: true,
      serial_status: true,
    },
  },
} satisfies Prisma.ChapterInclude;

export type EnabledChapterWithWork = Prisma.ChapterGetPayload<{
  include: typeof ENABLED_CHAPTER_WORK_INCLUDE;
}>;

export const isChapterProductReady = (
  chapter: Pick<Chapter, 'content_type' | 'product_id' | 'content_id'>,
): boolean => {
  if (chapter.content_type === ContentType.Novel) {
    return chapter.product_id !== null || chapter.content_id !== null;
  }
  return chapter.product_id !== null;
};

@Injectable()
export class ChaptersMapper {
  toAdminListItem(chapter: Chapter, viewCount: number): AdminChapterListItem {
    return {
      id: chapter.id,
      bizNo: chapter.biz_no,
      workId: chapter.work_id,
      no: chapter.no,
      priority: chapter.priority,
      title: chapter.title,
      contentType: chapter.content_type,
      status: chapter.status,
      uploaderId: chapter.uploader_id,
      productReady: isChapterProductReady(chapter),
      viewCount,
      createdAt: chapter.created_at.toISOString(),
    };
  }

  toPublicIndexItem(chapter: Pick<Chapter, 'id' | 'title' | 'no'>): PublicWorkChapterItem {
    return {
      id: chapter.id,
      title: chapter.title,
      no: chapter.no,
    };
  }

  toPublicMangaContent(
    chapter: EnabledChapterWithWork,
    indexChapters: ReadonlyArray<Pick<Chapter, 'id' | 'title' | 'no'>>,
    urls: Array<string>,
  ): PublicChapterContent {
    return {
      chapterId: chapter.id,
      contentType: ContentType.Manga,
      work: {
        id: chapter.Work.id,
        title: chapter.Work.title,
        author: chapter.Work.author,
        serialStatus: chapter.Work.serial_status,
      },
      manga: { urls },
      chapters: indexChapters.map((item) => this.toPublicIndexItem(item)),
    };
  }

  toPublicNovelContent(
    chapter: EnabledChapterWithWork,
    indexChapters: ReadonlyArray<Pick<Chapter, 'id' | 'title' | 'no'>>,
    novel: { readonly url?: string; readonly urlMap?: Record<string, string> },
  ): PublicChapterContent {
    return {
      chapterId: chapter.id,
      contentType: ContentType.Novel,
      work: {
        id: chapter.Work.id,
        title: chapter.Work.title,
        author: chapter.Work.author,
        serialStatus: chapter.Work.serial_status,
      },
      novel,
      chapters: indexChapters.map((item) => this.toPublicIndexItem(item)),
    };
  }
}
