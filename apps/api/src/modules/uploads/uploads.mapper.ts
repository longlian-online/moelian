import { Injectable } from '@nestjs/common';

import type { AdminUploadBatchView, AdminUploadFileView } from '@moelian/contracts/admin';
import type { Prisma, UploadBatchChapter } from '@moelian/db';

export const BATCH_INCLUDE = {
  chapters: {
    orderBy: { id: 'asc' },
  },
} satisfies Prisma.UploadBatchInclude;

export type UploadBatchRecord = Prisma.UploadBatchGetPayload<{
  include: typeof BATCH_INCLUDE;
}>;

export interface ResolvedUploadBatchChapter {
  readonly entry: UploadBatchChapter;
  readonly files: ReadonlyArray<AdminUploadFileView>;
}

@Injectable()
export class UploadsMapper {
  toBatchView(
    batch: Pick<UploadBatchRecord, 'id' | 'work_id' | 'content_type' | 'status' | 'expires_at'>,
    chapters: ReadonlyArray<ResolvedUploadBatchChapter>,
  ): AdminUploadBatchView {
    return {
      id: batch.id,
      workId: batch.work_id,
      contentType: batch.content_type,
      status: batch.status,
      expiresAt: batch.expires_at.toISOString(),
      chapters: chapters.map(({ entry, files }) => ({
        clientId: entry.client_id,
        title: entry.title,
        sortOrder: entry.sort_order,
        targetChapterId: entry.target_chapter_id,
        chapterId: entry.chapter_id,
        files: [...files],
      })),
    };
  }
}
