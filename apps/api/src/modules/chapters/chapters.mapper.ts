import { Injectable } from '@nestjs/common';

import type {
  AdminChapterListItem,
  AdminChapterPreviewMangaPage,
  AdminChapterPreviewNovelBlock,
  AdminChapterPreviewOutput,
} from '@moelian/contracts/admin';
import type {
  PublicChapterContent,
  PublicChapterMangaPage,
  PublicChapterNovelBlock,
  PublicWorkChapterItem,
} from '@moelian/contracts/public';
import type { Chapter, Prisma } from '@moelian/db';
import { ContentType } from '@moelian/db';

export const CHAPTER_WITH_WORK_INCLUDE = {
  work: {
    select: {
      id: true,
      title: true,
      author: true,
      serial_status: true,
      content_type: true,
    },
  },
} satisfies Prisma.ChapterInclude;

export type ChapterWithWork = Prisma.ChapterGetPayload<{
  include: typeof CHAPTER_WITH_WORK_INCLUDE;
}>;

export type PublicChapterIndexItemRow = Pick<
  Chapter,
  'id' | 'title' | 'sort_order' | 'page_count' | 'word_count'
>;

@Injectable()
export class ChaptersMapper {
  toAdminListItem(chapter: Chapter, viewCount: number): AdminChapterListItem {
    return {
      id: chapter.id,
      workId: chapter.work_id,
      title: chapter.title,
      sortOrder: chapter.sort_order,
      pageCount: chapter.page_count,
      wordCount: chapter.word_count,
      status: chapter.status,
      publishedAt: chapter.published_at ? chapter.published_at.toISOString() : null,
      productReady: chapter.product_id !== null,
      viewCount,
      uploaderId: chapter.uploader_id,
      createdAt: chapter.created_at.toISOString(),
      updatedAt: chapter.updated_at.toISOString(),
    };
  }

  toAdminMangaPreview(
    chapter: ChapterWithWork,
    productId: number,
    pages: Array<AdminChapterPreviewMangaPage>,
  ): AdminChapterPreviewOutput {
    return {
      chapterId: chapter.id,
      workId: chapter.work_id,
      title: chapter.title,
      contentType: ContentType.Manga,
      productId,
      pageCount: chapter.page_count ?? pages.length,
      urls: pages.map((page) => page.url),
      pages,
    };
  }

  toAdminNovelPreview(
    chapter: ChapterWithWork,
    blocks: Array<AdminChapterPreviewNovelBlock>,
  ): AdminChapterPreviewOutput {
    return {
      chapterId: chapter.id,
      workId: chapter.work_id,
      title: chapter.title,
      contentType: ContentType.Novel,
      wordCount: chapter.word_count,
      blocks,
    };
  }

  toPublicIndexItem(chapter: PublicChapterIndexItemRow): PublicWorkChapterItem {
    return {
      id: chapter.id,
      title: chapter.title,
      sortOrder: chapter.sort_order,
      pageCount: chapter.page_count,
      wordCount: chapter.word_count,
    };
  }

  toPublicMangaContent(
    chapter: ChapterWithWork,
    indexChapters: Array<PublicChapterIndexItemRow>,
    pages: Array<PublicChapterMangaPage>,
  ): PublicChapterContent {
    return {
      chapterId: chapter.id,
      contentType: ContentType.Manga,
      pageCount: chapter.page_count,
      wordCount: chapter.word_count,
      work: {
        id: chapter.work.id,
        title: chapter.work.title,
        author: chapter.work.author,
        serialStatus: chapter.work.serial_status,
      },
      manga: {
        urls: pages.map((page) => page.url),
        pages,
      },
      chapters: indexChapters.map((item) => this.toPublicIndexItem(item)),
    };
  }

  toPublicNovelContent(
    chapter: ChapterWithWork,
    indexChapters: Array<PublicChapterIndexItemRow>,
    blocks: Array<PublicChapterNovelBlock>,
  ): PublicChapterContent {
    return {
      chapterId: chapter.id,
      contentType: ContentType.Novel,
      pageCount: chapter.page_count,
      wordCount: chapter.word_count,
      work: {
        id: chapter.work.id,
        title: chapter.work.title,
        author: chapter.work.author,
        serialStatus: chapter.work.serial_status,
      },
      novel: { blocks },
      chapters: indexChapters.map((item) => this.toPublicIndexItem(item)),
    };
  }
}
