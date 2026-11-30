import { Injectable } from '@nestjs/common';

import type { AdminChapterListItem } from '@moelian/contracts/admin';
import type { PublicWorkChapterItem } from '@moelian/contracts/public';
import type { Chapter } from '@moelian/db';
import { ContentType } from '@moelian/db';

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
}
