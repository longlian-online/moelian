import { Inject, Injectable } from '@nestjs/common';
import sharp from 'sharp';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { AppError } from '#infra/errors/app-error.ts';
import { ObjectStorageService } from '#infra/storage/object-storage.service.ts';
import { UPLOAD_STORAGE_ORCHESTRATOR } from '#infra/storage/storage.tokens.ts';
import { ResourcesService } from '#modules/resources/resources.service.ts';
import {
  extractFileStem,
  IMAGE_COMPRESSION_PROFILES,
  NOVEL_INDEX_FILENAME,
  NOVEL_INDEX_MAX_BYTES,
  SUBMISSION_UPLOAD_LIMITS,
  submissionImageError,
  submissionManifestError,
} from '@moelian/contracts/common';
import type { ChapterUploadFile, NovelIndexBlock } from '@moelian/contracts/common';
import { ContentType, ResourceStatus, ResourceType } from '@moelian/db';
import type { DbClient } from '@moelian/db';
import { parseAndValidateNovelIndex } from '@moelian/upload-engine/core';
import type { UploadStorageOrchestrator } from '@moelian/upload-engine/server';

import { assertSubmission } from './submissions.helper.ts';

const workScope = (work: { id: number; content_type: ContentType }) => ({
  contentType: work.content_type,
  owner: 'work-' + work.id,
});

@Injectable()
export class SubmissionMediaService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    private readonly storage: ObjectStorageService,
    @Inject(UPLOAD_STORAGE_ORCHESTRATOR)
    private readonly orchestrator: UploadStorageOrchestrator,
    private readonly resources: ResourcesService,
  ) {}

  async prepareChapter(
    work: { id: number; content_type: ContentType },
    resourceId: number,
    files: Array<ChapterUploadFile>,
  ) {
    const originalBytes = this.resources.validateUploadFiles(work.content_type, files);
    const manifestError = submissionManifestError(files, originalBytes);
    if (manifestError) throw new AppError('BAD_REQUEST', manifestError);

    const { prefix } = await this.resources.requirePendingUpload(
      workScope(work),
      resourceId,
      originalBytes,
    );
    const prepared = await this.transcodeChapter(prefix, work.content_type, files);
    await this.resources.resizePendingProduct(resourceId, prepared.totalBytes);

    const verification = await this.orchestrator.verifyChapterObjects({
      prefix,
      contentType: work.content_type,
      files: prepared.files.map((file) => ({ name: file.storageName, size: file.size })),
    });
    if (!verification.ok) {
      throw new AppError('UPLOAD_PRODUCT_INVALID', verification.message);
    }

    return { prepared, prefix, verification };
  }

  async stageCover(userId: number, resourceId: number) {
    const resource = await this.db.resource.findFirst({
      where: {
        id: resourceId,
        creator_id: userId,
        type: ResourceType.Cover,
        status: ResourceStatus.Pending,
        cleanup_claimed_at: null,
      },
    });
    if (!resource) throw new AppError('RESOURCE_INVALID');
    const size = Number(resource.size);
    const check = await this.orchestrator.verifySingleAsset(resource.key, size);
    if (!check.ok) throw new AppError('RESOURCE_NOT_UPLOADED');
    const raw = await this.storage.readBytesObject(resource.key, size);
    assertSubmission(raw?.length === size, '封面尚未上传完成');
    const { maxLongEdge, webpQuality } = IMAGE_COMPRESSION_PROFILES.workCover;
    const bytes = await sharp(raw, { limitInputPixels: maxLongEdge ** 2 })
      .autoOrient()
      .resize(maxLongEdge, maxLongEdge, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: webpQuality })
      .toBuffer()
      .catch(() => null);
    assertSubmission(bytes, '无法读取封面');
    return this.resources.stageWorkCover(bytes);
  }

  private async transcodeChapter(
    prefix: string,
    contentType: ContentType,
    files: Array<ChapterUploadFile>,
  ) {
    const isManga = contentType === ContentType.Manga;
    const indexFile = files.find((file) => file.storageName === NOVEL_INDEX_FILENAME);
    const imageFiles = files.filter((file) => file !== indexFile);
    const imageStems = new Set(imageFiles.map((file) => extractFileStem(file.storageName)));
    const transcoded = new Map<string, ChapterUploadFile>();
    let imageBytes = 0;

    for (const imageFile of imageFiles) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- 逐张读取解码以限制峰值内存
      const raw = await this.storage.readBytesObject(
        prefix + imageFile.storageName,
        imageFile.size,
      );
      assertSubmission(raw?.length === imageFile.size, '上传文件缺失或大小不符');
      const decoder = sharp(raw, { limitInputPixels: SUBMISSION_UPLOAD_LIMITS.MAX_IMAGE_PIXELS });
      // oxlint-disable-next-line eslint/no-await-in-loop -- 逐张校验格式
      const meta = await decoder.metadata().catch(() => null);
      assertSubmission(meta, '插图格式不支持或超过像素上限');
      assertSubmission(meta.width && meta.height, '插图格式不支持或超过像素上限');
      const format = meta.format === 'heif' && meta.compression === 'av1' ? 'avif' : meta.format;
      const imageError = submissionImageError(format, meta.width, meta.height);
      if (imageError) throw new AppError('BAD_REQUEST', imageError);

      const profile = isManga
        ? IMAGE_COMPRESSION_PROFILES.mangaPage
        : IMAGE_COMPRESSION_PROFILES.novelImage;
      const resize = isManga
        ? {
            width:
              meta.width > meta.height
                ? IMAGE_COMPRESSION_PROFILES.mangaPage.landscapeMaxWidth
                : IMAGE_COMPRESSION_PROFILES.mangaPage.portraitMaxWidth,
            height:
              meta.width > meta.height
                ? IMAGE_COMPRESSION_PROFILES.mangaPage.landscapeMaxHeight
                : undefined,
            fit: 'inside' as const,
            withoutEnlargement: true,
          }
        : {
            width: IMAGE_COMPRESSION_PROFILES.novelImage.maxLongEdge,
            height: IMAGE_COMPRESSION_PROFILES.novelImage.maxLongEdge,
            fit: 'inside' as const,
            withoutEnlargement: true,
          };
      // oxlint-disable-next-line eslint/no-await-in-loop -- 逐张转码
      const result = await decoder
        .autoOrient()
        .resize(resize)
        .webp({ quality: profile.webpQuality })
        .toBuffer({ resolveWithObject: true })
        .catch(() => null);
      assertSubmission(result, '插图转码失败');
      imageBytes += result.data.length;
      if (!isManga) {
        assertSubmission(
          imageBytes <= SUBMISSION_UPLOAD_LIMITS.MAX_WEBP_BYTES,
          '插图总大小超过 8 MB',
        );
      }
      // oxlint-disable-next-line eslint/no-await-in-loop -- 覆盖写入清洗后的成品
      await this.storage.putObject(prefix + imageFile.storageName, result.data, 'image/webp');
      transcoded.set(imageFile.storageName, {
        storageName: imageFile.storageName,
        size: result.data.length,
        width: result.info.width,
        height: result.info.height,
      });
    }

    const nextFiles = imageFiles.map((file) => transcoded.get(file.storageName) ?? file);
    if (!isManga) {
      assertSubmission(indexFile, '缺少正文索引');
      const rawIndex = await this.storage.readBytesObject(
        prefix + NOVEL_INDEX_FILENAME,
        NOVEL_INDEX_MAX_BYTES,
      );
      assertSubmission(rawIndex, '缺少正文索引');
      const validated = parseAndValidateNovelIndex(rawIndex.toString('utf8'), imageStems);
      assertSubmission(
        validated.valid && imageStems.size === validated.referencedImageStems.length,
        '正文或插图无效',
      );
      assertSubmission(
        validated.blocks.some((block) => block.type === 'img' || block.content.trim()),
        '章节不能为空',
      );
      const blocks: Array<NovelIndexBlock> = validated.blocks.map((block) => {
        if (block.type !== 'img') return block;
        const image = [...transcoded.values()].find(
          (file) => extractFileStem(file.storageName) === block.url,
        );
        assertSubmission(image, '缺少章节插图');
        return { type: 'img', url: block.url, width: image.width, height: image.height };
      });
      const indexBytes = Buffer.from(JSON.stringify(blocks));
      await this.storage.putObject(prefix + NOVEL_INDEX_FILENAME, indexBytes, 'application/json');
      nextFiles.push({ storageName: NOVEL_INDEX_FILENAME, size: indexBytes.length });
    }

    return {
      files: nextFiles,
      totalBytes: nextFiles.reduce((sum, file) => sum + file.size, 0),
    };
  }
}
