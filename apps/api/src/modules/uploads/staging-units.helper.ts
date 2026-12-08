import { isDeepStrictEqual } from 'node:util';

import { AppError } from '#infra/errors/app-error.ts';
import type {
  AdminStagingUnitCreateBody,
  AdminStagingUnitListQuery,
  StagingFilePatchItem,
} from '@moelian/contracts/admin';
import {
  NOVEL_INDEX_FILENAME,
  StagingFilesSchema,
  SuggestedWorkMetaSchema,
  UPLOAD_LIMITS,
} from '@moelian/contracts/common';
import type { StagingFileEntry, SuggestedWorkMeta } from '@moelian/contracts/common';
import { containsFilter, ContentType, StagingUnitStatus } from '@moelian/db';
import type { DbTransactionClient, Prisma, StagingUnit } from '@moelian/db';
import { validateStagingManifest } from '@moelian/upload-engine/core';

export const lockStagingUnitRow = async (tx: DbTransactionClient, id: string): Promise<void> => {
  await tx.$queryRaw`SELECT "id" FROM "StagingUnit" WHERE "id" = ${id}::uuid FOR UPDATE`;
};

export const parseStagingFiles = (raw: Prisma.JsonValue): Array<StagingFileEntry> =>
  StagingFilesSchema.parse(raw);

const parseSuggestedMeta = (raw: Prisma.JsonValue | null): SuggestedWorkMeta | null =>
  raw === null ? null : SuggestedWorkMetaSchema.parse(raw);

export const isStagingUnitExpired = (
  unit: Pick<StagingUnit, 'status' | 'expires_at'>,
  now: Date,
): boolean =>
  unit.status === StagingUnitStatus.Expired ||
  ((unit.status === StagingUnitStatus.Uploading || unit.status === StagingUnitStatus.Ready) &&
    unit.expires_at <= now);

export const resolveEffectiveStagingUnitStatus = (
  unit: Pick<StagingUnit, 'status' | 'expires_at'>,
  now: Date,
): StagingUnitStatus => (isStagingUnitExpired(unit, now) ? StagingUnitStatus.Expired : unit.status);

export const assertStagingUnitReady = (
  unit: Pick<StagingUnit, 'status' | 'expires_at' | 'version'>,
  expectedVersion: number,
  now: Date,
): void => {
  const effectiveStatus = resolveEffectiveStagingUnitStatus(unit, now);
  if (effectiveStatus === StagingUnitStatus.Expired) {
    throw new AppError('STAGING_UNIT_EXPIRED');
  }
  if (effectiveStatus !== StagingUnitStatus.Ready) {
    throw new AppError('UPLOAD_STATE_CONFLICT', '当前暂存单元状态不允许执行该操作');
  }
  if (unit.version !== expectedVersion) {
    throw new AppError('UPLOAD_STATE_CONFLICT', '暂存单元已被其他操作更新，请刷新后重试');
  }
};

const stripUndefinedEntries = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(stripUndefinedEntries);
  }
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, entry]) => entry !== undefined)
        .map(([key, entry]) => [key, stripUndefinedEntries(entry)]),
    );
  }
  return value;
};

export const isSameCreatePayload = (
  existing: Pick<
    StagingUnit,
    | 'work_id'
    | 'target_chapter_id'
    | 'batch_key'
    | 'source_bundle_name'
    | 'content_type'
    | 'title'
    | 'sort_hint'
    | 'suggested_meta'
    | 'files'
  >,
  body: AdminStagingUnitCreateBody,
): boolean => {
  const existingPayload = {
    requestId: body.requestId,
    batchKey: existing.batch_key ?? undefined,
    sourceBundleName: existing.source_bundle_name ?? undefined,
    contentType: existing.content_type,
    workId: existing.work_id ?? undefined,
    targetChapterId: existing.target_chapter_id ?? undefined,
    title: existing.title,
    sortHint: existing.sort_hint,
    suggestedMeta: parseSuggestedMeta(existing.suggested_meta) ?? undefined,
    files: parseStagingFiles(existing.files),
  } satisfies AdminStagingUnitCreateBody;

  return isDeepStrictEqual(stripUndefinedEntries(existingPayload), stripUndefinedEntries(body));
};

export const applyStagingFilePatch = (
  existingFiles: ReadonlyArray<StagingFileEntry>,
  patchFiles: ReadonlyArray<StagingFilePatchItem>,
  contentType: ContentType,
): Array<StagingFileEntry> => {
  if (patchFiles.length !== existingFiles.length) {
    throw new AppError('BAD_REQUEST', '文件清单必须包含当前暂存单元的全部文件');
  }

  const byId = new Map(existingFiles.map((file) => [file.fileId, file]));
  const seen = new Set<string>();
  const nextFiles: Array<StagingFileEntry> = [];

  for (const patch of patchFiles) {
    if (seen.has(patch.fileId)) {
      throw new AppError('BAD_REQUEST', '文件标识不能重复');
    }
    const existing = byId.get(patch.fileId);
    if (!existing) {
      throw new AppError('BAD_REQUEST', '包含未知的文件标识');
    }
    seen.add(patch.fileId);
    nextFiles.push({ ...existing, kept: patch.kept });
  }

  const validation = validateStagingManifest(contentType, nextFiles, { requireKept: true });
  if (!validation.valid) {
    throw new AppError('BAD_REQUEST', validation.issues[0]?.message ?? '暂存文件清单无效');
  }

  return nextFiles;
};

export const mergeAppendedMangaFiles = (
  existingFiles: ReadonlyArray<StagingFileEntry>,
  appendedFiles: ReadonlyArray<StagingFileEntry>,
): Array<StagingFileEntry> => {
  if (existingFiles.length + appendedFiles.length > UPLOAD_LIMITS.MAX_FILES_PER_CHAPTER) {
    throw new AppError(
      'BAD_REQUEST',
      `补页后单章文件数超过上限（最多 ${UPLOAD_LIMITS.MAX_FILES_PER_CHAPTER} 个）`,
    );
  }
  const nextFiles = [...existingFiles, ...appendedFiles];
  const validation = validateStagingManifest(ContentType.Manga, nextFiles, { requireKept: true });
  if (!validation.valid) {
    throw new AppError('BAD_REQUEST', validation.issues[0]?.message ?? '暂存文件清单无效');
  }
  return nextFiles;
};

export const buildStagingUnitListWhere = (
  query: AdminStagingUnitListQuery,
  now: Date,
): Prisma.StagingUnitWhereInput => {
  const andConditions: Array<Prisma.StagingUnitWhereInput> = [];

  if (query.status === StagingUnitStatus.Uploading || query.status === StagingUnitStatus.Ready) {
    andConditions.push({ status: query.status, expires_at: { gt: now } });
  } else if (query.status === StagingUnitStatus.Expired) {
    andConditions.push({
      OR: [
        { status: StagingUnitStatus.Expired },
        {
          status: { in: [StagingUnitStatus.Uploading, StagingUnitStatus.Ready] },
          expires_at: { lte: now },
        },
      ],
    });
  } else if (query.status !== undefined) {
    andConditions.push({ status: query.status });
  }

  if (query.workId !== undefined) {
    andConditions.push({ work_id: query.workId });
  }
  if (query.unboundOnly === true) {
    andConditions.push({ work_id: null });
  }

  const qFilter = containsFilter(query.q, 'insensitive');
  if (qFilter !== undefined) {
    andConditions.push({
      OR: [
        { title: qFilter },
        { source_bundle_name: qFilter },
        { work: { is: { title: qFilter, deleted_at: null } } },
      ],
    });
  }

  const where: Prisma.StagingUnitWhereInput = {
    content_type: query.contentType,
    uploader_id: query.uploaderId,
    batch_key: query.batchKey,
  };
  if (andConditions.length > 0) {
    where.AND = andConditions;
  }
  return where;
};

export const updateNovelIndexFileSize = (
  files: ReadonlyArray<StagingFileEntry>,
  nextIndexSize: number,
): Array<StagingFileEntry> =>
  files.map((file) =>
    file.storageName === NOVEL_INDEX_FILENAME ? { ...file, size: nextIndexSize } : file,
  );
