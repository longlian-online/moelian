import { Injectable } from '@nestjs/common';

import { UploadManifestFilesSchema } from '@moelian/contracts/admin';
import type { AdminUploadBatchView } from '@moelian/contracts/admin';
import type { Prisma, UploadBatchChapter } from '@moelian/db';
import { UploadBatchStatus } from '@moelian/db';

export const BATCH_INCLUDE = {
  Chapters: {
    orderBy: { id: 'asc' },
  },
} satisfies Prisma.UploadBatchInclude;

export type UploadBatchRecord = Prisma.UploadBatchGetPayload<{
  include: typeof BATCH_INCLUDE;
}>;

@Injectable()
export class UploadsMapper {
  toBatchView(
    batch: Pick<UploadBatchRecord, 'id' | 'status'>,
    entries: ReadonlyArray<UploadBatchChapter>,
    uploadedSizes: ReadonlyMap<string, number>,
    getPresignedUploadUrl: (key: string) => string,
  ): AdminUploadBatchView {
    return {
      id: batch.id,
      status: batch.status,
      chapters: entries.map((entry) => {
        const files = UploadManifestFilesSchema.parse(entry.files).map((file) => {
          const uploaded =
            entry.chapter_id !== null ||
            uploadedSizes.get(`${entry.prefix}${file.name}`) === file.size;
          return {
            name: file.name,
            size: file.size,
            uploaded,
            url:
              !uploaded && batch.status === UploadBatchStatus.Pending
                ? getPresignedUploadUrl(`${entry.prefix}${file.name}`)
                : null,
          };
        });

        return {
          clientId: entry.client_id,
          title: entry.title,
          chapterId: entry.chapter_id,
          files,
        };
      }),
    };
  }
}
