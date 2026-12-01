import { Inject, Injectable } from '@nestjs/common';

import type {
  ContentType,
  DbClient,
  DbTransactionClient,
  Prisma,
  UploadBatch,
  UploadBatchChapter,
  UploadBatchStatus,
} from '@moelian/db';

import { DB_CLIENT } from '../../infra/db/db.tokens.ts';

const STAGING_CLEANUP_GRACE_MS = 10 * 60 * 1000;

const batchInclude = {
  Chapters: {
    orderBy: { id: 'asc' as const },
  },
};

export interface UploadBatchRecord extends UploadBatch {
  readonly chapters: Array<UploadBatchChapter>;
}

export interface ExpiredUploadBatchRecord extends UploadBatch {
  readonly Chapters: Array<UploadBatchChapter>;
}

interface CreateUploadBatchChapterRecordInput {
  readonly client_id: string;
  readonly title: string;
  readonly no: number;
  readonly target_chapter_id: number | null;
  readonly original_product_id: number | null;
  readonly original_content_id: number | null;
  readonly prefix: string;
  readonly files: Prisma.InputJsonValue;
}

export interface CreateUploadBatchRecordInput {
  readonly id: string;
  readonly request_id: string;
  readonly owner_id: number;
  readonly work_id: number;
  readonly content_type: ContentType;
  readonly expires_at: Date;
  readonly chapters: ReadonlyArray<CreateUploadBatchChapterRecordInput>;
}

@Injectable()
export class UploadsRepository {
  constructor(@Inject(DB_CLIENT) private readonly db: DbClient) {}

  async runTransaction<T>(fn: (tx: DbTransactionClient) => Promise<T>): Promise<T> {
    return this.db.$transaction(fn);
  }

  async lockWork(workId: number, tx: DbTransactionClient): Promise<void> {
    await tx.$queryRaw`SELECT id FROM "Work" WHERE id = ${workId} FOR UPDATE`;
  }

  async lockBatch(id: string, tx: DbTransactionClient): Promise<void> {
    await tx.$queryRaw`SELECT id FROM "UploadBatch" WHERE id = ${id} FOR UPDATE`;
  }

  async findActiveWorkForUpload(
    workId: number,
    contentType: ContentType,
    tx: DbTransactionClient,
  ): Promise<{ readonly id: number } | null> {
    return tx.work.findFirst({
      where: {
        id: workId,
        deleted_at: null,
        content_type: contentType,
      },
      select: { id: true },
    });
  }

  async findBatchHeader(
    id: string,
    tx?: DbTransactionClient,
  ): Promise<Pick<UploadBatch, 'id' | 'owner_id' | 'work_id' | 'status'> | null> {
    const client = tx ?? this.db;
    return client.uploadBatch.findUnique({
      where: { id },
      select: { id: true, owner_id: true, work_id: true, status: true },
    });
  }

  async getBatch(id: string, tx?: DbTransactionClient): Promise<UploadBatchRecord | null> {
    const client = tx ?? this.db;
    const batch = await client.uploadBatch.findUnique({
      where: { id },
      include: batchInclude,
    });
    if (!batch) return null;
    const { Chapters, ...record } = batch;
    return { ...record, chapters: Chapters };
  }

  async findByOwnerAndRequestId(
    ownerId: number,
    requestId: string,
    tx?: DbTransactionClient,
  ): Promise<UploadBatchRecord | null> {
    const client = tx ?? this.db;
    const batch = await client.uploadBatch.findUnique({
      where: {
        owner_id_request_id: { owner_id: ownerId, request_id: requestId },
      },
      include: batchInclude,
    });
    if (!batch) return null;
    const { Chapters, ...record } = batch;
    return { ...record, chapters: Chapters };
  }

  async touchBatch(id: string, ownerId: number, now: Date, nextExpiresAt: Date): Promise<boolean> {
    const result = await this.db.uploadBatch.updateMany({
      where: {
        id,
        owner_id: ownerId,
        status: 'Pending',
        expires_at: { gt: now },
      },
      data: { expires_at: nextExpiresAt },
    });
    return result.count === 1;
  }

  async listPendingReservations(
    workId: number,
    now: Date,
    tx: DbTransactionClient,
  ): Promise<Array<UploadBatchChapter>> {
    return tx.uploadBatchChapter.findMany({
      where: {
        chapter_id: null,
        Batch: {
          work_id: workId,
          status: 'Pending',
          expires_at: { gt: now },
        },
      },
    });
  }

  async createBatchRecord(
    data: CreateUploadBatchRecordInput,
    tx: DbTransactionClient,
  ): Promise<void> {
    await tx.uploadBatch.create({
      data: {
        id: data.id,
        request_id: data.request_id,
        owner_id: data.owner_id,
        work_id: data.work_id,
        content_type: data.content_type,
        expires_at: data.expires_at,
        Chapters: {
          create: [...data.chapters],
        },
      },
    });
  }

  async markEntryCompleted(
    entryId: number,
    chapterId: number,
    tx: DbTransactionClient,
  ): Promise<void> {
    await tx.uploadBatchChapter.update({
      where: { id: entryId },
      data: { chapter_id: chapterId },
    });
  }

  async countRemainingEntries(batchId: string, tx: DbTransactionClient): Promise<number> {
    return tx.uploadBatchChapter.count({
      where: { batch_id: batchId, chapter_id: null },
    });
  }

  async markBatchStatus(
    id: string,
    status: UploadBatchStatus,
    expiresAt?: Date,
    tx?: DbTransactionClient,
  ): Promise<void> {
    const client = tx ?? this.db;
    await client.uploadBatch.update({
      where: { id },
      data: {
        status,
        ...(expiresAt !== undefined ? { expires_at: expiresAt } : {}),
      },
    });
  }

  /** 标记超时批次，并找出已度过旧签名缓冲期的待清理暂存目录批次。 */
  async expireBatches(): Promise<Array<ExpiredUploadBatchRecord>> {
    const now = new Date();
    await this.db.uploadBatch.updateMany({
      where: { status: 'Pending', expires_at: { lt: now } },
      data: { status: 'Expired' },
    });
    return this.db.uploadBatch.findMany({
      where: {
        status: { in: ['Expired', 'Completed'] },
        cleaned_at: null,
        expires_at: { lt: new Date(now.getTime() - STAGING_CLEANUP_GRACE_MS) },
      },
      include: batchInclude,
    });
  }

  async markBatchCleaned(id: string): Promise<void> {
    await this.db.uploadBatch.update({
      where: { id },
      data: { cleaned_at: new Date() },
    });
  }
}
