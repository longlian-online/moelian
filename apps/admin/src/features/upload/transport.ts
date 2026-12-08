import { orpcClient } from '@/lib/orpc';
import { PublishStatus } from '@moelian/contracts/common';
import type { UploadTransport } from '@moelian/upload-engine/client';

export interface OrpcUploadClient {
  readonly admin: {
    readonly stagingUnits: Pick<
      typeof orpcClient.admin.stagingUnits,
      'create' | 'get' | 'seal' | 'promote' | 'discard' | 'presignAppendFiles' | 'commitAppendFiles'
    >;
    readonly resources: Pick<typeof orpcClient.admin.resources, 'create' | 'verify'>;
  };
}

const buildCallOptions = (signal?: AbortSignal): { readonly signal: AbortSignal } | undefined =>
  signal !== undefined ? { signal } : undefined;

export const createOrpcUploadTransport = (
  client: OrpcUploadClient = orpcClient,
): UploadTransport => ({
  createStagingUnit: (input, signal) =>
    client.admin.stagingUnits.create(
      {
        body: {
          requestId: input.requestId,
          batchKey: input.batchKey,
          sourceBundleName: input.sourceBundleName,
          contentType: input.contentType,
          workId: input.workId,
          targetChapterId: input.targetChapterId,
          title: input.title,
          sortHint: input.sortHint,
          suggestedMeta: input.suggestedMeta,
          files: [...input.files],
        },
      },
      buildCallOptions(signal),
    ),

  getStagingUnit: async (unitId, signal) => {
    const detail = await client.admin.stagingUnits.get(
      { params: { id: unitId } },
      buildCallOptions(signal),
    );
    return {
      id: detail.id,
      status: detail.status,
      version: detail.version,
      expiresAt: detail.expiresAt,
      files: detail.files.map((file) => ({
        fileId: file.fileId,
        storageName: file.storageName,
        size: file.size,
        uploaded: file.uploaded,
        url: file.uploadUrl,
      })),
    };
  },

  sealStagingUnit: (unitId, signal) =>
    client.admin.stagingUnits.seal({ params: { id: unitId } }, buildCallOptions(signal)),

  promoteStagingUnit: async (unitId, input, signal) => {
    const result = await client.admin.stagingUnits.promote(
      {
        params: { id: unitId },
        body: {
          version: input.version,
          workId: input.workId,
          title: input.title,
          targetChapterId: input.targetChapterId,
          autoPublish: input.autoPublish,
          publishWork: input.publishWork,
        },
      },
      buildCallOptions(signal),
    );
    return {
      unitId: result.unitId,
      chapterId: result.chapterId,
      pageCount: result.pageCount,
      wordCount: result.wordCount,
      published: result.chapterStatus === PublishStatus.Published,
      workPublished: result.workStatus === PublishStatus.Published,
    };
  },

  discardStagingUnit: (unitId, signal) =>
    client.admin.stagingUnits.discard({ params: { id: unitId } }, buildCallOptions(signal)),

  presignAppendStagingFiles: (unitId, input, signal) =>
    client.admin.stagingUnits.presignAppendFiles(
      {
        params: { id: unitId },
        body: {
          version: input.version,
          files: [...input.files],
        },
      },
      buildCallOptions(signal),
    ),

  commitAppendStagingFiles: (unitId, input, signal) =>
    client.admin.stagingUnits.commitAppendFiles(
      {
        params: { id: unitId },
        body: {
          version: input.version,
          files: [...input.files],
        },
      },
      buildCallOptions(signal),
    ),

  createAssetResource: (input, signal) =>
    client.admin.resources.create(
      {
        body: {
          type: input.type,
          ext: input.ext,
          size: input.size,
        },
      },
      buildCallOptions(signal),
    ),

  verifyAssetResource: (resourceId, signal) =>
    client.admin.resources.verify({ params: { id: resourceId } }, buildCallOptions(signal)),
});
