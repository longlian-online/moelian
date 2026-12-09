import { orpcClient } from '@/lib/orpc';
import { PublishStatus } from '@moelian/contracts/common';
import type { UploadTransport } from '@moelian/upload-engine/client';

export interface OrpcUploadClient {
  readonly admin: {
    readonly chapters: Pick<
      typeof orpcClient.admin.chapters,
      'initUpload' | 'presignUpload' | 'commitUpload'
    >;
    readonly resources: Pick<typeof orpcClient.admin.resources, 'create' | 'verify'>;
  };
}

const buildCallOptions = (signal?: AbortSignal): { readonly signal: AbortSignal } | undefined =>
  signal !== undefined ? { signal } : undefined;

export const createOrpcUploadTransport = (
  client: OrpcUploadClient = orpcClient,
): UploadTransport => ({
  initChapterUpload: (input, signal) =>
    client.admin.chapters.initUpload(
      {
        params: { workId: input.workId },
        body: {
          targetChapterId: input.targetChapterId,
          title: input.title,
          files: [...input.files],
        },
      },
      buildCallOptions(signal),
    ),

  presignChapterUpload: (input, signal) =>
    client.admin.chapters.presignUpload(
      {
        params: { workId: input.workId, resourceId: input.resourceId },
        body: {
          storageNames: [...input.storageNames],
        },
      },
      buildCallOptions(signal),
    ),

  commitChapterUpload: async (input, signal) => {
    const result = await client.admin.chapters.commitUpload(
      {
        params: { workId: input.workId, resourceId: input.resourceId },
        body: {
          title: input.title,
          targetChapterId: input.targetChapterId,
          originalProductId: input.originalProductId,
          files: [...input.files],
          autoPublish: input.autoPublish ?? false,
          publishWork: input.publishWork ?? false,
        },
      },
      buildCallOptions(signal),
    );
    return {
      chapterId: result.chapterId,
      workId: result.workId,
      title: result.title,
      pageCount: result.pageCount,
      wordCount: result.wordCount,
      published: result.chapterStatus === PublishStatus.Published,
      workPublished: result.workStatus === PublishStatus.Published,
    };
  },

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
