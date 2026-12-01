import { Injectable } from '@nestjs/common';

import { UploadManifestFilesSchema } from '@moelian/contracts/admin';
import type { AdminUploadBatchView } from '@moelian/contracts/admin';
import type { UploadBatchChapter } from '@moelian/db';

import type { UploadBatchRecord } from './uploads.repository.ts';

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
              !uploaded && batch.status === 'Pending'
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
