import { Inject, Injectable } from '@nestjs/common';
import { uuidv7 } from 'uuidv7';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { AppError } from '#infra/errors/app-error.ts';
import { AppLoggerService } from '#infra/observability/logger.service.ts';
import { ObjectStorageService } from '#infra/storage/object-storage.service.ts';
import { UPLOAD_STORAGE_ORCHESTRATOR } from '#infra/storage/storage.tokens.ts';
import type {
  AdminStagingUnitCommitAppendFilesBody,
  AdminStagingUnitCommitAppendFilesOutput,
  AdminStagingUnitCreateBody,
  AdminStagingUnitCreateOutput,
  AdminStagingUnitDetail,
  AdminStagingUnitDiscardOutput,
  AdminStagingUnitListOutput,
  AdminStagingUnitListQuery,
  AdminStagingUnitPresignAppendFilesBody,
  AdminStagingUnitPresignAppendFilesOutput,
  AdminStagingUnitSealOutput,
  AdminStagingUnitUpdateBody,
  AdminStagingUnitUpdateNovelIndexBody,
  AdminStagingUnitUpdateNovelIndexOutput,
  AdminStagingUnitUpdateOutput,
  StagingUnitFileDetail,
  StagingUnitFileUploadSlot,
} from '@moelian/contracts/admin';
import {
  NOVEL_INDEX_FILENAME,
  NOVEL_INDEX_MAX_BYTES,
  UPLOAD_LIMITS,
} from '@moelian/contracts/common';
import type { StagingFileEntry } from '@moelian/contracts/common';
import type { DbClient, StagingUnit } from '@moelian/db';
import { ContentType, isUniqueConstraintError, StagingUnitStatus } from '@moelian/db';
import {
  extractFileStem,
  extractNovelImageStems,
  isStagingPrefix,
  parseAndValidateNovelIndex,
  stagingPrefix,
} from '@moelian/upload-engine/core';
import type { UploadStorageOrchestrator } from '@moelian/upload-engine/server';

import {
  applyStagingFilePatch,
  assertStagingUnitReady,
  buildStagingUnitListWhere,
  isSameCreatePayload,
  isStagingUnitExpired,
  lockStagingUnitRow,
  mergeAppendedMangaFiles,
  parseStagingFiles,
  resolveEffectiveStagingUnitStatus,
  updateNovelIndexFileSize,
} from './staging-units.helper.ts';
import { STAGING_UNIT_INCLUDE, UploadsMapper } from './uploads.mapper.ts';
import type { StagingUnitRecord } from './uploads.mapper.ts';

const NOVEL_INDEX_TX_TIMEOUT_MS = 30_000;

const signKeys = async (
  keys: ReadonlyArray<string>,
  signer: (key: string) => Promise<string>,
): Promise<Map<string, string>> => {
  const entries = await Promise.all(keys.map(async (key) => [key, await signer(key)] as const));
  return new Map(entries);
};

@Injectable()
export class StagingUnitsService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    private readonly mapper: UploadsMapper,
    private readonly storage: ObjectStorageService,
    @Inject(UPLOAD_STORAGE_ORCHESTRATOR)
    private readonly orchestrator: UploadStorageOrchestrator,
    private readonly logger: AppLoggerService,
  ) {}

  async create(
    body: AdminStagingUnitCreateBody,
    uploaderId: number,
  ): Promise<AdminStagingUnitCreateOutput> {
    const existing = await this.db.stagingUnit.findUnique({
      where: { uploader_id_request_id: { uploader_id: uploaderId, request_id: body.requestId } },
    });
    if (existing) {
      return this.resolveIdempotentCreate(existing, body);
    }

    let originalProductId: number | null = null;
    if (body.workId !== undefined) {
      await this.requireActiveWorkForType(body.workId, body.contentType);
      if (body.targetChapterId !== undefined) {
        const target = await this.db.chapter.findFirst({
          where: { id: body.targetChapterId, work_id: body.workId, deleted_at: null },
          select: { id: true, product_id: true },
        });
        if (!target) {
          throw new AppError('NOT_FOUND', '替换的目标章节不存在');
        }
        originalProductId = target.product_id;
      }
    }

    const id = uuidv7();
    const prefix = stagingPrefix(id);
    const expiresAt = new Date(Date.now() + UPLOAD_LIMITS.STAGING_UPLOADING_TTL_MS);

    let created: StagingUnit;
    try {
      created = await this.db.stagingUnit.create({
        data: {
          id,
          request_id: body.requestId,
          batch_key: body.batchKey,
          source_bundle_name: body.sourceBundleName,
          uploader_id: uploaderId,
          content_type: body.contentType,
          status: StagingUnitStatus.Uploading,
          work_id: body.workId,
          target_chapter_id: body.targetChapterId,
          original_product_id: originalProductId,
          title: body.title,
          sort_hint: body.sortHint,
          suggested_meta: body.suggestedMeta,
          prefix,
          files: body.files,
          expires_at: expiresAt,
        },
      });
    } catch (error: unknown) {
      if (isUniqueConstraintError(error)) {
        const raced = await this.db.stagingUnit.findUnique({
          where: {
            uploader_id_request_id: { uploader_id: uploaderId, request_id: body.requestId },
          },
        });
        if (raced) {
          return this.resolveIdempotentCreate(raced, body);
        }
      }
      throw error;
    }

    const signed = await signKeys(
      body.files.map((file) => `${prefix}${file.storageName}`),
      (key) => this.storage.getPresignedUploadUrl(key),
    );
    return {
      id: created.id,
      status: created.status,
      version: created.version,
      expiresAt: created.expires_at.toISOString(),
      files: body.files.map((file) => ({
        fileId: file.fileId,
        storageName: file.storageName,
        size: file.size,
        uploaded: false,
        url: signed.get(`${prefix}${file.storageName}`) ?? null,
      })),
    };
  }

  async list(query: AdminStagingUnitListQuery): Promise<AdminStagingUnitListOutput> {
    const now = new Date();
    const where = buildStagingUnitListWhere(query, now);
    const skip = (query.page - 1) * query.limit;

    const [records, total] = await Promise.all([
      this.db.stagingUnit.findMany({
        where,
        include: STAGING_UNIT_INCLUDE,
        orderBy: [{ created_at: 'desc' }, { sort_hint: 'asc' }, { id: 'desc' }],
        skip,
        take: query.limit,
      }),
      this.db.stagingUnit.count({ where }),
    ]);

    const entries = records.map((record) => {
      const files = parseStagingFiles(record.files);
      const effectiveStatus = resolveEffectiveStagingUnitStatus(record, now);
      const firstKept = files.find((file) => file.kept);
      const previewKey =
        effectiveStatus === StagingUnitStatus.Ready &&
        record.content_type === ContentType.Manga &&
        firstKept !== undefined
          ? `${record.prefix}${firstKept.storageName}`
          : null;
      return { record, files, effectiveStatus, previewKey };
    });

    const previewKeys = entries.flatMap((entry) =>
      entry.previewKey !== null ? [entry.previewKey] : [],
    );
    const previewUrls = await signKeys(previewKeys, (key) => this.storage.getPresignedReadUrl(key));

    return {
      items: entries.map(({ record, files, effectiveStatus, previewKey }) =>
        this.mapper.toStagingUnitListItem(
          record,
          files,
          effectiveStatus,
          previewKey !== null ? (previewUrls.get(previewKey) ?? null) : null,
        ),
      ),
      total,
    };
  }

  async get(id: string): Promise<AdminStagingUnitDetail> {
    const unit = await this.db.stagingUnit.findUnique({
      where: { id },
      include: STAGING_UNIT_INCLUDE,
    });
    if (!unit) {
      throw new AppError('NOT_FOUND', '暂存上传单元不存在');
    }
    return this.buildDetailForUnit(unit, new Date());
  }

  async seal(id: string): Promise<AdminStagingUnitSealOutput> {
    const unit = await this.db.stagingUnit.findUnique({ where: { id } });
    if (!unit) {
      throw new AppError('NOT_FOUND', '暂存上传单元不存在');
    }

    const effectiveStatus = resolveEffectiveStagingUnitStatus(unit, new Date());
    if (effectiveStatus === StagingUnitStatus.Expired) {
      throw new AppError('STAGING_UNIT_EXPIRED');
    }
    if (effectiveStatus === StagingUnitStatus.Ready) {
      return this.toSealOutput(unit);
    }
    if (effectiveStatus !== StagingUnitStatus.Uploading) {
      throw new AppError('UPLOAD_STATE_CONFLICT', '当前暂存单元状态不允许封板');
    }

    const files = parseStagingFiles(unit.files);
    const verification = await this.orchestrator.verifyStagingObjects({
      prefix: unit.prefix,
      contentType: unit.content_type,
      files: files.map((file) => ({ name: file.storageName, size: file.size })),
    });
    if (!verification.ok) {
      throw new AppError('UPLOAD_PRODUCT_INVALID', verification.message);
    }

    const pageCount =
      unit.content_type === ContentType.Manga ? files.filter((file) => file.kept).length : null;
    const wordCount = unit.content_type === ContentType.Novel ? verification.wordCount : null;
    const sealedAt = new Date();
    const nextExpiresAt = new Date(sealedAt.getTime() + UPLOAD_LIMITS.STAGING_READY_TTL_MS);

    const updated = await this.db.stagingUnit.updateMany({
      where: {
        id,
        status: StagingUnitStatus.Uploading,
        version: unit.version,
        expires_at: { gt: sealedAt },
      },
      data: {
        status: StagingUnitStatus.Ready,
        page_count: pageCount,
        word_count: wordCount,
        expires_at: nextExpiresAt,
        version: { increment: 1 },
      },
    });
    if (updated.count === 1) {
      return {
        id: unit.id,
        status: StagingUnitStatus.Ready,
        version: unit.version + 1,
        pageCount,
        wordCount,
        expiresAt: nextExpiresAt.toISOString(),
      };
    }

    const latest = await this.loadLatestOrThrowExpired(id);
    if (latest.status === StagingUnitStatus.Ready) {
      return this.toSealOutput(latest);
    }
    throw new AppError('UPLOAD_STATE_CONFLICT', '暂存单元状态已变更，请刷新后重试');
  }

  async update(
    id: string,
    body: AdminStagingUnitUpdateBody,
  ): Promise<AdminStagingUnitUpdateOutput> {
    const unit = await this.db.stagingUnit.findUnique({ where: { id } });
    if (!unit) {
      throw new AppError('NOT_FOUND', '暂存上传单元不存在');
    }

    assertStagingUnitReady(unit, body.version, new Date());

    if (body.workId !== undefined && body.workId !== null) {
      await this.requireActiveWorkForType(body.workId, unit.content_type);
    }
    const workIdChanged = body.workId !== undefined && body.workId !== unit.work_id;

    let nextFiles: Array<StagingFileEntry> | undefined;
    let nextPageCount: number | undefined;
    if (body.files !== undefined) {
      nextFiles = applyStagingFilePatch(
        parseStagingFiles(unit.files),
        body.files,
        unit.content_type,
      );
      if (unit.content_type === ContentType.Manga) {
        nextPageCount = nextFiles.filter((file) => file.kept).length;
      }
    }

    const updatedAt = new Date();
    const updated = await this.db.stagingUnit.updateMany({
      where: {
        id,
        status: StagingUnitStatus.Ready,
        version: body.version,
        expires_at: { gt: updatedAt },
      },
      data: {
        title: body.title,
        work_id: body.workId,
        target_chapter_id: workIdChanged ? null : undefined,
        original_product_id: workIdChanged ? null : undefined,
        files: nextFiles,
        page_count: nextPageCount,
        version: { increment: 1 },
        updated_at: updatedAt,
      },
    });
    if (updated.count !== 1) {
      await this.loadLatestOrThrowExpired(id);
      throw new AppError('UPLOAD_STATE_CONFLICT', '暂存单元已被其他操作更新，请刷新后重试');
    }

    return {
      id: unit.id,
      status: StagingUnitStatus.Ready,
      version: body.version + 1,
      workId: body.workId !== undefined ? body.workId : unit.work_id,
      title: body.title ?? unit.title,
      pageCount: nextPageCount ?? unit.page_count,
      wordCount: unit.word_count,
      updatedAt: updatedAt.toISOString(),
    };
  }

  async presignAppendFiles(
    id: string,
    body: AdminStagingUnitPresignAppendFilesBody,
  ): Promise<AdminStagingUnitPresignAppendFilesOutput> {
    const unit = await this.db.stagingUnit.findUnique({ where: { id } });
    if (!unit) {
      throw new AppError('NOT_FOUND', '暂存上传单元不存在');
    }
    if (unit.content_type !== ContentType.Manga) {
      throw new AppError('BAD_REQUEST', '仅漫画暂存单元支持原地补页');
    }

    assertStagingUnitReady(unit, body.version, new Date());

    const existingFiles = parseStagingFiles(unit.files);
    if (existingFiles.length + body.files.length > UPLOAD_LIMITS.MAX_FILES_PER_CHAPTER) {
      throw new AppError(
        'BAD_REQUEST',
        `补页后单章文件数超过上限（最多 ${UPLOAD_LIMITS.MAX_FILES_PER_CHAPTER} 个）`,
      );
    }

    const allocated = body.files.map((item) => {
      const fileId = `append_${uuidv7()}`;
      return {
        fileId,
        storageName: `${fileId}.${item.ext}`,
        size: item.size,
      };
    });
    const signed = await signKeys(
      allocated.map((file) => `${unit.prefix}${file.storageName}`),
      (key) => this.storage.getPresignedUploadUrl(key),
    );

    return {
      id: unit.id,
      version: unit.version,
      files: allocated.map((file) => ({
        fileId: file.fileId,
        storageName: file.storageName,
        size: file.size,
        uploaded: false,
        url: signed.get(`${unit.prefix}${file.storageName}`) ?? null,
      })),
    };
  }

  async commitAppendFiles(
    id: string,
    body: AdminStagingUnitCommitAppendFilesBody,
  ): Promise<AdminStagingUnitCommitAppendFilesOutput> {
    const unit = await this.db.stagingUnit.findUnique({ where: { id } });
    if (!unit) {
      throw new AppError('NOT_FOUND', '暂存上传单元不存在');
    }
    if (unit.content_type !== ContentType.Manga) {
      throw new AppError('BAD_REQUEST', '仅漫画暂存单元支持原地补页');
    }

    assertStagingUnitReady(unit, body.version, new Date());
    mergeAppendedMangaFiles(parseStagingFiles(unit.files), body.files);

    const verifications = await Promise.all(
      body.files.map((file) =>
        this.orchestrator.verifySingleAsset(`${unit.prefix}${file.storageName}`, file.size),
      ),
    );
    if (verifications.some((result) => !result.ok)) {
      throw new AppError('UPLOAD_PRODUCT_INVALID', '部分补页图片未上传或大小不符，请重试');
    }

    const committed = await this.db.$transaction(async (tx) => {
      await lockStagingUnitRow(tx, id);
      const freshUnit = await tx.stagingUnit.findUnique({ where: { id } });
      if (!freshUnit) {
        throw new AppError('NOT_FOUND', '暂存上传单元不存在');
      }
      if (freshUnit.content_type !== ContentType.Manga) {
        throw new AppError('BAD_REQUEST', '仅漫画暂存单元支持原地补页');
      }

      const now = new Date();
      assertStagingUnitReady(freshUnit, body.version, now);

      const nextFiles = mergeAppendedMangaFiles(parseStagingFiles(freshUnit.files), body.files);
      const nextPageCount = nextFiles.filter((file) => file.kept).length;

      await tx.stagingUnit.update({
        where: { id },
        data: {
          files: nextFiles,
          page_count: nextPageCount,
          version: { increment: 1 },
          updated_at: now,
        },
      });

      return {
        prefix: freshUnit.prefix,
        version: freshUnit.version + 1,
        pageCount: nextPageCount,
        updatedAt: now,
      };
    });

    const signed = await signKeys(
      body.files.map((file) => `${committed.prefix}${file.storageName}`),
      (key) => this.storage.getPresignedReadUrl(key),
    );
    const appendedFiles = body.files.map((file) =>
      this.mapper.toStagingUnitFileDetail(file, {
        uploaded: true,
        uploadUrl: null,
        previewUrl: signed.get(`${committed.prefix}${file.storageName}`) ?? null,
      }),
    );

    return {
      id,
      status: StagingUnitStatus.Ready,
      version: committed.version,
      pageCount: committed.pageCount,
      appendedFiles,
      updatedAt: committed.updatedAt.toISOString(),
    };
  }

  /** 仅锁单行 StagingUnit FOR UPDATE 串行化暂存改字（30s 事务超时覆写最大 10MB 索引）。 */
  async updateNovelIndex(
    id: string,
    body: AdminStagingUnitUpdateNovelIndexBody,
  ): Promise<AdminStagingUnitUpdateNovelIndexOutput> {
    return this.db.$transaction(
      async (tx) => {
        await lockStagingUnitRow(tx, id);
        const unit = await tx.stagingUnit.findUnique({ where: { id } });
        if (!unit) {
          throw new AppError('NOT_FOUND', '暂存上传单元不存在');
        }
        if (unit.content_type !== ContentType.Novel) {
          throw new AppError('BAD_REQUEST', '仅小说暂存单元支持在线编辑正文');
        }

        assertStagingUnitReady(unit, body.version, new Date());

        const existingFiles = parseStagingFiles(unit.files);
        const written = await this.orchestrator.writeNovelIndex(
          unit.prefix,
          body.blocks,
          extractNovelImageStems(existingFiles),
        );
        if (!written.ok) {
          throw new AppError('UPLOAD_PRODUCT_INVALID', written.message);
        }

        const updatedAt = new Date();
        await tx.stagingUnit.update({
          where: { id },
          data: {
            files: updateNovelIndexFileSize(existingFiles, written.size),
            word_count: written.wordCount,
            version: { increment: 1 },
            updated_at: updatedAt,
          },
        });

        return {
          id: unit.id,
          version: unit.version + 1,
          wordCount: written.wordCount,
          updatedAt: updatedAt.toISOString(),
        };
      },
      { timeout: NOVEL_INDEX_TX_TIMEOUT_MS },
    );
  }

  async discard(id: string): Promise<AdminStagingUnitDiscardOutput> {
    const unit = await this.db.stagingUnit.findUnique({
      where: { id },
      select: { id: true, status: true },
    });
    if (!unit) {
      throw new AppError('NOT_FOUND', '暂存上传单元不存在');
    }
    if (unit.status === StagingUnitStatus.Discarded || unit.status === StagingUnitStatus.Expired) {
      return { id: unit.id, discarded: true };
    }
    if (unit.status === StagingUnitStatus.Promoted) {
      throw new AppError('UPLOAD_STATE_CONFLICT', '已转正的暂存单元不可放弃');
    }

    const now = new Date();
    const updated = await this.db.stagingUnit.updateMany({
      where: {
        id,
        status: { in: [StagingUnitStatus.Uploading, StagingUnitStatus.Ready] },
      },
      data: {
        status: StagingUnitStatus.Discarded,
        expires_at: now,
        version: { increment: 1 },
      },
    });
    if (updated.count === 1) {
      return { id, discarded: true };
    }

    const latest = await this.db.stagingUnit.findUnique({
      where: { id },
      select: { id: true, status: true },
    });
    if (!latest) {
      throw new AppError('NOT_FOUND', '暂存上传单元不存在');
    }
    if (latest.status === StagingUnitStatus.Promoted) {
      throw new AppError('UPLOAD_STATE_CONFLICT', '已转正的暂存单元不可放弃');
    }
    return { id: latest.id, discarded: true };
  }

  async cleanExpiredStagingUnits(): Promise<number> {
    const now = new Date();
    await this.db.stagingUnit.updateMany({
      where: {
        status: { in: [StagingUnitStatus.Uploading, StagingUnitStatus.Ready] },
        expires_at: { lt: now },
      },
      data: { status: StagingUnitStatus.Expired },
    });

    const graceCutoff = new Date(now.getTime() - UPLOAD_LIMITS.STAGING_CLEANUP_GRACE_MS);
    const candidates = await this.db.stagingUnit.findMany({
      where: {
        status: {
          in: [StagingUnitStatus.Expired, StagingUnitStatus.Promoted, StagingUnitStatus.Discarded],
        },
        cleaned_at: null,
        expires_at: { lt: graceCutoff },
      },
      select: { id: true, prefix: true },
    });

    let cleaned = 0;
    for (const unit of candidates) {
      if (!isStagingPrefix(unit.prefix)) continue;
      try {
        // oxlint-disable-next-line eslint/no-await-in-loop -- 按序回收 COS 暂存目录，避免并发冲击限流
        await this.orchestrator.deletePrefix(unit.prefix);
        // oxlint-disable-next-line eslint/no-await-in-loop -- 仅在 COS 删除成功后写回 cleaned_at，失败留待下次重试
        await this.db.stagingUnit.update({
          where: { id: unit.id },
          data: { cleaned_at: new Date() },
        });
        cleaned += 1;
      } catch (error: unknown) {
        this.logger.warn('暂存上传单元目录清理失败，将在下次调度重试', {
          staging_unit_id: unit.id,
          prefix: unit.prefix,
          error,
        });
      }
    }

    return cleaned;
  }

  private async buildDetailForUnit(
    unit: StagingUnitRecord,
    now: Date,
  ): Promise<AdminStagingUnitDetail> {
    const effectiveStatus = resolveEffectiveStagingUnitStatus(unit, now);
    if (effectiveStatus === StagingUnitStatus.Expired) {
      throw new AppError('STAGING_UNIT_EXPIRED');
    }

    const files = parseStagingFiles(unit.files);

    if (effectiveStatus === StagingUnitStatus.Uploading) {
      const nextExpiresAt = new Date(now.getTime() + UPLOAD_LIMITS.STAGING_UPLOADING_TTL_MS);
      const renewed = await this.db.stagingUnit.updateMany({
        where: { id: unit.id, status: StagingUnitStatus.Uploading, expires_at: { gt: now } },
        data: { expires_at: nextExpiresAt },
      });
      if (renewed.count !== 1) {
        const latest = await this.db.stagingUnit.findUnique({
          where: { id: unit.id },
          include: STAGING_UNIT_INCLUDE,
        });
        if (!latest) {
          throw new AppError('NOT_FOUND', '暂存上传单元不存在');
        }
        // 并发 seal/discard 可能导致续租未命中，改按最新状态分派而非误报 410。
        if (latest.status === StagingUnitStatus.Uploading) {
          throw new AppError('STAGING_UNIT_EXPIRED');
        }
        return this.buildDetailForUnit(latest, new Date());
      }

      const slots = await this.resolveUploadingSlots(unit.prefix, files);
      const fileDetails = files.map((file, index) =>
        this.mapper.toStagingUnitFileDetail(file, {
          uploaded: slots[index]?.uploaded ?? false,
          uploadUrl: slots[index]?.url ?? null,
          previewUrl: null,
        }),
      );
      return this.mapper.toStagingUnitDetail(
        { ...unit, expires_at: nextExpiresAt },
        fileDetails,
        effectiveStatus,
      );
    }

    if (effectiveStatus === StagingUnitStatus.Ready) {
      if (unit.content_type === ContentType.Manga) {
        const signed = await signKeys(
          files.map((file) => `${unit.prefix}${file.storageName}`),
          (key) => this.storage.getPresignedReadUrl(key),
        );
        const fileDetails: Array<StagingUnitFileDetail> = files.map((file) =>
          this.mapper.toStagingUnitFileDetail(file, {
            uploaded: true,
            uploadUrl: null,
            previewUrl: signed.get(`${unit.prefix}${file.storageName}`) ?? null,
          }),
        );
        return this.mapper.toStagingUnitDetail(unit, fileDetails, effectiveStatus);
      }

      const rawText = await this.storage.readTextObject(
        `${unit.prefix}${NOVEL_INDEX_FILENAME}`,
        NOVEL_INDEX_MAX_BYTES,
      );
      if (rawText === null) {
        throw new AppError('UPLOAD_PRODUCT_INVALID', '小说正文索引缺失');
      }

      const imageFiles = files.filter((file) => file.storageName !== NOVEL_INDEX_FILENAME);
      const availableImageStems = new Set(
        imageFiles.map((file) => extractFileStem(file.storageName)),
      );
      const validated = parseAndValidateNovelIndex(rawText, availableImageStems);
      if (!validated.valid) {
        throw new AppError('UPLOAD_PRODUCT_INVALID', validated.message);
      }

      const signed = await signKeys(
        imageFiles.map((file) => `${unit.prefix}${file.storageName}`),
        (key) => this.storage.getPresignedReadUrl(key),
      );
      const novelImageUrls: Record<string, string> = {};
      for (const file of imageFiles) {
        const url = signed.get(`${unit.prefix}${file.storageName}`);
        if (url !== undefined) {
          novelImageUrls[extractFileStem(file.storageName)] = url;
        }
      }

      const fileDetails: Array<StagingUnitFileDetail> = files.map((file) =>
        this.mapper.toStagingUnitFileDetail(file, {
          uploaded: true,
          uploadUrl: null,
          previewUrl:
            file.storageName === NOVEL_INDEX_FILENAME
              ? null
              : (signed.get(`${unit.prefix}${file.storageName}`) ?? null),
        }),
      );
      return this.mapper.toStagingUnitDetail(unit, fileDetails, effectiveStatus, {
        novelBlocks: [...validated.blocks],
        novelImageUrls,
      });
    }

    const readonlyFiles = files.map((file) =>
      this.mapper.toStagingUnitFileDetail(file, {
        uploaded: effectiveStatus === StagingUnitStatus.Promoted,
        uploadUrl: null,
        previewUrl: null,
      }),
    );
    return this.mapper.toStagingUnitDetail(unit, readonlyFiles, effectiveStatus);
  }

  private async resolveUploadingSlots(
    prefix: string,
    files: ReadonlyArray<StagingFileEntry>,
  ): Promise<Array<StagingUnitFileUploadSlot>> {
    const objects = await this.storage.listDirectoryObjects(prefix);
    const sizes = new Map(objects.map((object) => [object.key, object.size]));
    const keysToSign = files.flatMap((file) => {
      const key = `${prefix}${file.storageName}`;
      return sizes.get(key) === file.size ? [] : [key];
    });
    const signed = await signKeys(keysToSign, (key) => this.storage.getPresignedUploadUrl(key));

    return files.map((file) => {
      const key = `${prefix}${file.storageName}`;
      const uploaded = sizes.get(key) === file.size;
      return {
        fileId: file.fileId,
        storageName: file.storageName,
        size: file.size,
        uploaded,
        url: uploaded ? null : (signed.get(key) ?? null),
      };
    });
  }

  private async resolveIdempotentCreate(
    existing: StagingUnit,
    body: AdminStagingUnitCreateBody,
  ): Promise<AdminStagingUnitCreateOutput> {
    if (!isSameCreatePayload(existing, body)) {
      throw new AppError('REQUEST_ID_CONFLICT', '同一请求标识对应的暂存内容不同');
    }

    const files = parseStagingFiles(existing.files);
    const effectiveStatus = resolveEffectiveStagingUnitStatus(existing, new Date());
    const slots =
      effectiveStatus === StagingUnitStatus.Uploading
        ? await this.resolveUploadingSlots(existing.prefix, files)
        : files.map((file) => ({
            fileId: file.fileId,
            storageName: file.storageName,
            size: file.size,
            uploaded:
              effectiveStatus === StagingUnitStatus.Ready ||
              effectiveStatus === StagingUnitStatus.Promoted,
            url: null,
          }));

    return {
      id: existing.id,
      status: effectiveStatus,
      version: existing.version,
      expiresAt: existing.expires_at.toISOString(),
      files: slots,
    };
  }

  private async requireActiveWorkForType(workId: number, contentType: ContentType): Promise<void> {
    const work = await this.db.work.findFirst({
      where: { id: workId, deleted_at: null },
      select: { id: true, content_type: true },
    });
    if (!work) {
      throw new AppError('NOT_FOUND', '目标作品不存在');
    }
    if (work.content_type !== contentType) {
      throw new AppError('BAD_REQUEST', '暂存单元与目标作品内容类型不匹配');
    }
  }

  private async loadLatestOrThrowExpired(id: string): Promise<StagingUnit> {
    const latest = await this.db.stagingUnit.findUnique({ where: { id } });
    if (!latest) {
      throw new AppError('NOT_FOUND', '暂存上传单元不存在');
    }
    if (isStagingUnitExpired(latest, new Date())) {
      throw new AppError('STAGING_UNIT_EXPIRED');
    }
    return latest;
  }

  private toSealOutput(unit: StagingUnit): AdminStagingUnitSealOutput {
    return {
      id: unit.id,
      status: unit.status,
      version: unit.version,
      pageCount: unit.page_count,
      wordCount: unit.word_count,
      expiresAt: unit.expires_at.toISOString(),
    };
  }
}
