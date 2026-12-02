import type { DbTransactionClient } from '@moelian/db';

export const lockWorkRow = async (tx: DbTransactionClient, workId: number): Promise<void> => {
  await tx.$queryRaw`SELECT id FROM "Work" WHERE id = ${workId} FOR UPDATE`;
};

export const lockUploadBatchRow = async (
  tx: DbTransactionClient,
  batchId: string,
): Promise<void> => {
  await tx.$queryRaw`SELECT id FROM "UploadBatch" WHERE id = ${batchId} FOR UPDATE`;
};

export const lockChapterRow = async (tx: DbTransactionClient, chapterId: number): Promise<void> => {
  await tx.$queryRaw`SELECT id FROM "Chapter" WHERE id = ${chapterId} FOR UPDATE`;
};
