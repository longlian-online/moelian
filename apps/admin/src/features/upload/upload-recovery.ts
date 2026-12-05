import { z } from 'zod';

import { ContentTypeSchema, PositiveIntIdSchema } from '@moelian/contracts/common';
import type { ContentType } from '@moelian/contracts/common';

import type { UploadRecoveryRecord } from './types';

const UPLOAD_RECOVERY_KEY_PREFIX = 'moelian:admin:upload-recovery';

const UploadRecoveryFileRecordSchema = z.object({
  name: z.string().min(1),
  size: z.number().int().nonnegative(),
  hash: z.string(),
  sourceName: z.string(),
  sourceHash: z.string(),
  original: z.boolean().optional(),
});

const UploadRecoveryChapterRecordSchema = z.object({
  clientId: z.string().min(1),
  chapterId: PositiveIntIdSchema.optional(),
  title: z.string(),
  sourceName: z.string(),
  sourceHash: z.string(),
  files: z.array(UploadRecoveryFileRecordSchema),
});

export const UploadRecoveryRecordSchema: z.ZodType<UploadRecoveryRecord> = z.object({
  ownerId: PositiveIntIdSchema.optional(),
  requestId: z.string().min(1),
  batchId: z.string().nullable(),
  contentType: ContentTypeSchema,
  chapters: z.array(UploadRecoveryChapterRecordSchema),
});

export interface UploadRecoveryReadResult {
  readonly record: UploadRecoveryRecord | null;
  readonly corrupted: boolean;
}

export const buildUploadRecoveryKey = (
  workId: number,
  contentType: ContentType,
  targetChapterId?: number,
): string =>
  `${UPLOAD_RECOVERY_KEY_PREFIX}:${workId}:${contentType}${targetChapterId !== undefined ? `:chapter:${targetChapterId}` : ''}`;

export const clearUploadRecovery = (key: string): void => {
  try {
    localStorage.removeItem(key);
  } catch {
    // pass
  }
};

export const readUploadRecovery = (
  key: string,
  currentOwnerId?: number,
): UploadRecoveryReadResult => {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) {
      return { record: null, corrupted: false };
    }
    const parsed: unknown = JSON.parse(raw);
    const record = UploadRecoveryRecordSchema.parse(parsed);
    if (
      record.ownerId !== undefined &&
      currentOwnerId !== undefined &&
      record.ownerId !== currentOwnerId
    ) {
      return { record: null, corrupted: false };
    }
    return { record, corrupted: false };
  } catch {
    clearUploadRecovery(key);
    return { record: null, corrupted: true };
  }
};

export const writeUploadRecovery = (key: string, record: UploadRecoveryRecord): void => {
  try {
    localStorage.setItem(key, JSON.stringify(record));
  } catch {
    // pass
  }
};
