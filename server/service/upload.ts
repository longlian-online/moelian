import { uuidv7 } from 'uuidv7';

import logger from '~/server/lib/winston';
import * as repo from '~/server/repository/upload';
import {
  BusinessException,
  DATA_NOT_EXISTS,
  TITLE_REPEAT,
  UNAUTHORIZED_OPERATION,
} from '~/server/types/business_exception';
import { translateConflict } from '~/server/types/repository_error';
import type {
  UploadBatchCreateReq,
  UploadBatchView,
  UploadManifestFile,
} from '~/shared/dto/admin/upload';
import { NovelIndexSchema, UploadManifestFiles } from '~/shared/dto/admin/upload';

import {
  deleteObjectByKey,
  getPresignedUploadUrl,
  listDirectoryObjects,
  promoteDirectoryObjects,
  readTextObject,
} from './cos';

const FILE_EXT_RE = /\.[^.]+$/;

const failure = (message: string) => new BusinessException(40012, message);
const conflictErrors: Record<repo.UploadConflict, () => Error> = {
  WORK_NOT_FOUND: () => new DATA_NOT_EXISTS(),
  REQUEST_MISMATCH: () => failure('同一请求标识对应的上传清单不同'),
  TITLE_REPEAT: () => new TITLE_REPEAT(),
  TARGET_NOT_FOUND: () => new DATA_NOT_EXISTS(),
  RESERVED: () => failure('章节已在另一个上传批次中'),
  NOT_OWNER: () => new UNAUTHORIZED_OPERATION(),
  ENTRY_NOT_FOUND: () => new DATA_NOT_EXISTS(),
  EXPIRED: () => failure('上传批次已过期'),
  CONTENT_CHANGED: () => failure('章节内容已变更，请重新创建上传批次'),
  FOREIGN_PRODUCT: () => failure('上传产物不属于当前批次'),
  CANDIDATE_CLAIMED: () => failure('产物已被清理任务接管，请重新确认'),
};
const guarded = <T>(work: Promise<T>) => translateConflict(work, conflictErrors);
const ownedBatch = async (id: string, ownerId: number) => {
  const batch = await repo.getBatch(id);
  if (!batch) throw new DATA_NOT_EXISTS();
  if (batch.owner_id !== ownerId) throw new UNAUTHORIZED_OPERATION();
  return batch;
};
const ensurePending = (batch: repo.UploadBatchRecord) => {
  if (batch.status !== 'Pending' || batch.expires_at <= new Date())
    throw failure('上传批次已过期或已完成');
};
export const createUploadBatch = (data: UploadBatchCreateReq, ownerId: number) =>
  guarded(repo.createBatch(data, ownerId));

/**
 * 返回批次视图并为未上传文件签发地址。
 * 传入 clientId 时只返回该章节：上传中刷新签名只需要当前章节，避免每次都列出并签名整个批次。
 */
export const getUploadBatch = async (
  id: string,
  ownerId: number,
  clientId?: string,
): Promise<UploadBatchView> => {
  const batch = await ownedBatch(id, ownerId);
  const entries = clientId
    ? batch.chapters.filter((c) => c.client_id === clientId)
    : batch.chapters;
  if (!entries.length) throw new DATA_NOT_EXISTS();
  if (batch.status === 'Pending') {
    ensurePending(batch);
    if (!(await repo.touchBatch(id, ownerId))) throw failure('上传批次已过期');
  }
  const chapters = [];
  const pending = batch.status === 'Pending' ? entries.filter((c) => c.chapter_id === null) : [];
  const firstPending = pending[0];
  // 完整视图一次分页列出整个暂存目录，比逐章列目录的请求更少；单章视图只列本章目录。
  const objects = !firstPending
    ? []
    : await listDirectoryObjects(clientId ? firstPending.prefix : `UploadStaging/${batch.id}/`);
  const sizes = new Map(objects.map((o) => [o.key, o.size]));
  for (const entry of entries) {
    const files = UploadManifestFiles.parse(entry.files).map((file) => {
      const uploaded =
        entry.chapter_id !== null || sizes.get(entry.prefix + file.name) === file.size;
      return {
        name: file.name,
        size: file.size,
        uploaded,
        url:
          !uploaded && batch.status === 'Pending'
            ? getPresignedUploadUrl({ key: entry.prefix + file.name })
            : null,
      };
    });
    chapters.push({
      clientId: entry.client_id,
      title: entry.title,
      chapterId: entry.chapter_id,
      files,
    });
  }
  return { id: batch.id, status: batch.status, chapters };
};
/** 复核暂存清单，在 COS 内复制到独立正式目录，再提交章节。 */
export const completeUploadChapter = async (id: string, clientId: string, ownerId: number) => {
  const batch = await ownedBatch(id, ownerId);
  const entry = batch.chapters.find((c) => c.client_id === clientId);
  if (!entry) throw new DATA_NOT_EXISTS();
  if (entry.chapter_id !== null) return { chapterId: entry.chapter_id };
  ensurePending(batch);
  if (!(await repo.touchBatch(id, ownerId))) throw failure('上传批次已过期');
  const files = UploadManifestFiles.parse(entry.files);
  const objects = await listDirectoryObjects(entry.prefix);
  await validateProduct(entry.prefix, files, batch.content_type, objects);
  const finalPrefix = `${batch.content_type === 'Manga' ? 'ExtractManga' : 'ExtractNovel'}/${batch.id}/${entry.client_id}-${uuidv7()}/`;
  // 先登记待清理产物，进程中断或并发确认落败时仍能回收部分复制的文件。
  const candidateId = await repo.createProductCandidate(
    batch.content_type,
    finalPrefix,
    files.reduce((sum, f) => sum + f.size, 0),
  );
  let refreshedAt = Date.now();
  const copied = await promoteDirectoryObjects(entry.prefix, finalPrefix, files, async () => {
    if (Date.now() - refreshedAt > 60_000) {
      await guarded(repo.touchProductCandidate(candidateId));
      refreshedAt = Date.now();
    }
  });
  await validateProduct(finalPrefix, files, batch.content_type, copied);
  return {
    chapterId: await guarded(repo.completeChapter(id, clientId, ownerId, candidateId)),
  };
};

const validateProduct = async (
  prefix: string,
  files: Array<UploadManifestFile>,
  type: 'Manga' | 'Novel',
  objects: Array<{ key: string; size: number }>,
) => {
  const sizes = new Map(objects.map((o) => [o.key, o.size]));
  if (objects.length !== files.length || files.some((f) => sizes.get(prefix + f.name) !== f.size))
    throw failure('文件缺失或大小不符，请重试上传');
  if (type === 'Novel') {
    const index = files.find((f) => f.name === 'index.json');
    if (!index || index.size > 10 * 1024 * 1024) throw failure('小说索引过大或缺失');
    let blocks;
    try {
      blocks = NovelIndexSchema.parse(JSON.parse(await readTextObject(prefix + 'index.json')));
    } catch {
      throw failure('小说索引格式错误');
    }
    const imageNames = new Set(
      files.filter((f) => f.name !== 'index.json').map((f) => f.name.replace(FILE_EXT_RE, '')),
    );
    if (blocks.some((b) => b.type === 'img' && !imageNames.has(b.url)))
      throw failure('小说索引引用了不存在的插图');
  }
};

const cleanExpiredBatch = async (batch: Awaited<ReturnType<typeof repo.expireBatches>>[number]) => {
  try {
    for (const chapter of batch.Chapters) {
      // 这里只处理临时目录；正式目录由 Resource 的生命周期管理。
      if (!chapter.prefix.startsWith('UploadStaging/')) continue;
      // oxlint-disable-next-line eslint/no-await-in-loop -- 定时清理按序删除暂存目录，失败时保留批次且避免并发触发 COS 限流
      await deleteObjectByKey(chapter.prefix);
    }
    await repo.markBatchCleaned(batch.id);
  } catch (error) {
    logger.warn(`上传批次 ${batch.id} 清理失败，将在下次重试`, error);
  }
};

/** 按批次回收暂存目录，失败的批次保留给下一次任务。 */
export const cleanExpiredUploads = async () => {
  const batches = await repo.expireBatches();
  for (const batch of batches) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- 定时清理按批次顺序回收 COS 与数据库状态，避免并发限流
    await cleanExpiredBatch(batch);
  }
};

export const cancelUploadBatch = (workId: number, requestId: string, ownerId: number) =>
  guarded(repo.cancelBatch(workId, requestId, ownerId));
