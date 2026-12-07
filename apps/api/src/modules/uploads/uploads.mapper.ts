import { Injectable } from '@nestjs/common';

import type {
  AdminStagingUnitDetail,
  AdminStagingUnitListItem,
  AdminUploadBatchView,
  AdminUploadFileView,
  StagingUnitFileDetail,
} from '@moelian/contracts/admin';
import { SuggestedWorkMetaSchema } from '@moelian/contracts/common';
import type { StagingFileEntry, StagingUnitStatus } from '@moelian/contracts/common';
import type { Prisma, UploadBatchChapter } from '@moelian/db';

export const BATCH_INCLUDE = {
  chapters: {
    orderBy: { id: 'asc' },
  },
} satisfies Prisma.UploadBatchInclude;

export type UploadBatchRecord = Prisma.UploadBatchGetPayload<{
  include: typeof BATCH_INCLUDE;
}>;

export const STAGING_UNIT_INCLUDE = {
  uploader: {
    select: {
      id: true,
      nickname: true,
      username: true,
    },
  },
  work: {
    select: {
      id: true,
      title: true,
      deleted_at: true,
    },
  },
} satisfies Prisma.StagingUnitInclude;

export type StagingUnitRecord = Prisma.StagingUnitGetPayload<{
  include: typeof STAGING_UNIT_INCLUDE;
}>;

export type StagingUnitNovelDetailPayload = Readonly<
  Pick<AdminStagingUnitDetail, 'novelBlocks' | 'novelImageUrls'>
>;

export type StagingUnitFileDetailState = Readonly<
  Pick<StagingUnitFileDetail, 'uploaded' | 'uploadUrl' | 'previewUrl'>
>;

const EMPTY_NOVEL_DETAIL_PAYLOAD: StagingUnitNovelDetailPayload = {
  novelBlocks: null,
  novelImageUrls: null,
};

export interface ResolvedUploadBatchChapter {
  readonly entry: UploadBatchChapter;
  readonly files: ReadonlyArray<AdminUploadFileView>;
}

const summarizeStagingFiles = (files: ReadonlyArray<StagingFileEntry>) => {
  let keptCount = 0;
  let flaggedCount = 0;
  let totalSize = 0;

  for (const file of files) {
    totalSize += file.size;
    if (file.kept) {
      keptCount += 1;
    }
    if (file.flaggedReason !== undefined) {
      flaggedCount += 1;
    }
  }

  return {
    fileCount: files.length,
    keptCount,
    flaggedCount,
    totalSize,
  };
};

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

  toStagingUnitFileDetail(
    file: StagingFileEntry,
    state: StagingUnitFileDetailState,
  ): StagingUnitFileDetail {
    return {
      ...file,
      ...state,
    };
  }

  toStagingUnitListItem(
    record: StagingUnitRecord,
    files: ReadonlyArray<StagingFileEntry>,
    effectiveStatus: StagingUnitStatus,
    previewUrl: string | null,
  ): AdminStagingUnitListItem {
    return {
      ...this.toStagingUnitSummaryBase(record, files, effectiveStatus),
      previewUrl,
    };
  }

  toStagingUnitDetail(
    record: StagingUnitRecord,
    files: ReadonlyArray<StagingUnitFileDetail>,
    effectiveStatus: StagingUnitStatus,
    novelPayload: StagingUnitNovelDetailPayload = EMPTY_NOVEL_DETAIL_PAYLOAD,
  ): AdminStagingUnitDetail {
    return {
      ...this.toStagingUnitSummaryBase(record, files, effectiveStatus),
      requestId: record.request_id,
      files: [...files],
      novelBlocks: novelPayload.novelBlocks,
      novelImageUrls: novelPayload.novelImageUrls,
    };
  }

  private toStagingUnitSummaryBase(
    record: StagingUnitRecord,
    files: ReadonlyArray<StagingFileEntry>,
    effectiveStatus: StagingUnitStatus,
  ) {
    const summary = summarizeStagingFiles(files);
    return {
      id: record.id,
      batchKey: record.batch_key,
      sourceBundleName: record.source_bundle_name,
      uploaderId: record.uploader_id,
      uploaderName: record.uploader.nickname || record.uploader.username,
      contentType: record.content_type,
      status: effectiveStatus,
      workId: record.work_id,
      workTitle: record.work?.deleted_at === null ? record.work.title : null,
      targetChapterId: record.target_chapter_id,
      promotedChapterId: record.promoted_chapter_id,
      title: record.title,
      sortHint: record.sort_hint,
      suggestedMeta:
        record.suggested_meta === null
          ? null
          : SuggestedWorkMetaSchema.parse(record.suggested_meta),
      fileCount: summary.fileCount,
      keptCount: summary.keptCount,
      flaggedCount: summary.flaggedCount,
      totalSize: summary.totalSize,
      pageCount: record.page_count,
      wordCount: record.word_count,
      version: record.version,
      expiresAt: record.expires_at.toISOString(),
      createdAt: record.created_at.toISOString(),
      updatedAt: record.updated_at.toISOString(),
    };
  }
}
