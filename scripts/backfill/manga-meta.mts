import sharp from 'sharp';

import type { MangaPageDimensions, MangaPageDimensionsMap } from '@moelian/contracts/common';
import {
  extractFileExtension,
  isAllowedMangaExt,
  MangaPageDimensionsMapSchema,
  MangaPageDimensionsSchema,
  UPLOAD_FILE_NAME_PATTERN,
  UPLOAD_LIMITS,
} from '@moelian/contracts/common';

import type { CosBackfillClient, CosDirectoryEntry } from './manga-cos.mts';
import { runWithConcurrency } from './manga-cos.mts';

const RANGE_64K_END_BYTE = 65_535;
const RANGE_256K_END_BYTE = 262_143;
const EXIF_SWAP_ORIENTATION_MIN = 5;
const EXIF_SWAP_ORIENTATION_MAX = 8;

type ImageProbeMode = 'range_64k' | 'range_256k' | 'full';

interface ImageRawMetadata {
  width?: number;
  height?: number;
  orientation?: number;
}

type ImageMetadataReader = (buffer: Buffer) => Promise<ImageRawMetadata>;

interface MangaMetaTarget {
  resourceId: number;
  key: string;
}

type SkippedPageReason =
  | 'invalid_filename'
  | 'unsupported_extension'
  | 'file_too_large'
  | 'decode_failed'
  | 'dimension_out_of_range';

interface SkippedPageRecord {
  resourceId: number;
  storageName: string;
  reason: SkippedPageReason;
  detail?: string;
  width?: number;
  height?: number;
}

interface ChapterMetaOutcome {
  resourceId: number;
  key: string;
  status: 'inserted' | 'already_exists' | 'dry_run' | 'skipped_empty' | 'failed';
  totalEntries: number;
  validPages: number;
  skippedPages: number;
  error?: string;
}

interface MangaMetaBackfillReport {
  dryRun: boolean;
  totalTargets: number;
  inserted: number;
  alreadyExists: number;
  dryRunMatched: number;
  skippedEmpty: number;
  failed: number;
  totalEntries: number;
  totalPagesProbed: number;
  validPages: number;
  skippedPages: number;
  probeModes: Record<ImageProbeMode, number>;
  elapsedMs: number;
  anomalies: {
    skippedPages: Array<SkippedPageRecord>;
    skippedChapters: Array<ChapterMetaOutcome>;
    failedChapters: Array<ChapterMetaOutcome>;
  };
}

interface MangaMetaBackfillDeps {
  listTargets(filter: { limit?: number; resourceId?: number }): Promise<Array<MangaMetaTarget>>;
  saveMeta(resourceId: number, pagesMeta: MangaPageDimensionsMap): Promise<boolean>;
  cos: CosBackfillClient;
  readMetadata?: ImageMetadataReader;
  onProgress?: (progress: {
    completed: number;
    total: number;
    outcome: ChapterMetaOutcome;
  }) => void;
}

interface MangaMetaBackfillOptions {
  dryRun: boolean;
  limit?: number;
  resourceId?: number;
  concurrency: number;
  pageConcurrency: number;
}

type PageProbeResult =
  | {
      ok: true;
      dimensions: MangaPageDimensions;
      mode: ImageProbeMode;
    }
  | {
      ok: false;
      skip: SkippedPageRecord;
      mode?: ImageProbeMode;
    };

const defaultReadImageMetadata: ImageMetadataReader = async (buffer) => {
  // 关闭像素上限仅读文件头，避免老图超 2.68 亿像素时误判为解码失败而非尺寸越界。
  const metadata = await sharp(buffer, { limitInputPixels: false }).metadata();
  return {
    width: metadata.width,
    height: metadata.height,
    orientation: metadata.orientation,
  };
};

export const normalizeDimensionsByOrientation = (
  width: number,
  height: number,
  orientation?: number,
): { width: number; height: number } => {
  if (
    orientation !== undefined &&
    orientation >= EXIF_SWAP_ORIENTATION_MIN &&
    orientation <= EXIF_SWAP_ORIENTATION_MAX
  ) {
    return { width: height, height: width };
  }
  return { width, height };
};

export const classifyMangaEntryFilename = (
  storageName: string,
): 'ok' | 'invalid_filename' | 'unsupported_extension' => {
  if (
    storageName.length === 0 ||
    storageName.length > UPLOAD_LIMITS.MAX_STORAGE_FILE_NAME_LENGTH ||
    !UPLOAD_FILE_NAME_PATTERN.test(storageName)
  ) {
    return 'invalid_filename';
  }
  const ext = extractFileExtension(storageName);
  if (!isAllowedMangaExt(ext)) {
    return 'unsupported_extension';
  }
  return 'ok';
};

const tryReadMetadata = async (
  buffer: Buffer,
  readMetadata: ImageMetadataReader,
): Promise<{ ok: true; meta: ImageRawMetadata } | { ok: false; message: string }> => {
  try {
    const meta = await readMetadata(buffer);
    if (
      meta.width !== undefined &&
      meta.height !== undefined &&
      Number.isInteger(meta.width) &&
      Number.isInteger(meta.height) &&
      meta.width > 0 &&
      meta.height > 0
    ) {
      return { ok: true, meta };
    }
    return { ok: false, message: '图片头部未包含有效宽高' };
  } catch (error: unknown) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : String(error),
    };
  }
};

export const probeMangaPageDimensions = async (
  resourceId: number,
  entry: CosDirectoryEntry,
  cos: CosBackfillClient,
  readMetadata: ImageMetadataReader = defaultReadImageMetadata,
): Promise<PageProbeResult> => {
  const filenameStatus = classifyMangaEntryFilename(entry.storageName);
  if (filenameStatus !== 'ok') {
    return {
      ok: false,
      skip: {
        resourceId,
        storageName: entry.storageName,
        reason: filenameStatus,
      },
    };
  }

  let rawMeta: ImageRawMetadata | undefined;
  let usedMode: ImageProbeMode = 'range_64k';
  let lastError = '';

  const firstEnd = Math.min(RANGE_64K_END_BYTE, Math.max(0, entry.size - 1));
  const firstBuf = await cos.getObjectBytes(entry.key, { start: 0, end: firstEnd });
  const firstAttempt = await tryReadMetadata(firstBuf, readMetadata);
  if (firstAttempt.ok) {
    rawMeta = firstAttempt.meta;
  } else {
    lastError = firstAttempt.message;
  }

  if (rawMeta === undefined && entry.size > RANGE_64K_END_BYTE + 1) {
    const secondEnd = Math.min(RANGE_256K_END_BYTE, entry.size - 1);
    const secondBuf = await cos.getObjectBytes(entry.key, { start: 0, end: secondEnd });
    usedMode = 'range_256k';
    const secondAttempt = await tryReadMetadata(secondBuf, readMetadata);
    if (secondAttempt.ok) {
      rawMeta = secondAttempt.meta;
    } else {
      lastError = secondAttempt.message;
    }
  }

  if (rawMeta === undefined && entry.size > RANGE_256K_END_BYTE + 1) {
    if (entry.size > UPLOAD_LIMITS.MAX_FILE_BYTES) {
      return {
        ok: false,
        mode: usedMode,
        skip: {
          resourceId,
          storageName: entry.storageName,
          reason: 'file_too_large',
          detail: `256KB 头部解析失败且文件大小 ${entry.size} 字节超过上限`,
        },
      };
    }
    const fullBuf = await cos.getObjectBytes(entry.key);
    usedMode = 'full';
    const fullAttempt = await tryReadMetadata(fullBuf, readMetadata);
    if (fullAttempt.ok) {
      rawMeta = fullAttempt.meta;
    } else {
      lastError = fullAttempt.message;
    }
  }

  if (rawMeta?.width === undefined || rawMeta.height === undefined) {
    return {
      ok: false,
      mode: usedMode,
      skip: {
        resourceId,
        storageName: entry.storageName,
        reason: 'decode_failed',
        detail: lastError || '无法解析图片尺寸',
      },
    };
  }

  const normalized = normalizeDimensionsByOrientation(
    rawMeta.width,
    rawMeta.height,
    rawMeta.orientation,
  );
  const parsed = MangaPageDimensionsSchema.safeParse(normalized);
  if (!parsed.success) {
    return {
      ok: false,
      mode: usedMode,
      skip: {
        resourceId,
        storageName: entry.storageName,
        reason: 'dimension_out_of_range',
        width: normalized.width,
        height: normalized.height,
        detail: parsed.error.issues[0]?.message ?? '图片尺寸超出契约范围',
      },
    };
  }

  return {
    ok: true,
    dimensions: parsed.data,
    mode: usedMode,
  };
};

export const backfillMangaResourceMeta = async (
  deps: MangaMetaBackfillDeps,
  options: MangaMetaBackfillOptions,
): Promise<MangaMetaBackfillReport> => {
  const startedAt = performance.now();
  const readMetadata = deps.readMetadata ?? defaultReadImageMetadata;
  const targets = await deps.listTargets({
    limit: options.limit,
    resourceId: options.resourceId,
  });

  const probeModes: Record<ImageProbeMode, number> = {
    range_64k: 0,
    range_256k: 0,
    full: 0,
  };
  const skippedPageRecords: Array<SkippedPageRecord> = [];
  const skippedChapters: Array<ChapterMetaOutcome> = [];
  const failedChapters: Array<ChapterMetaOutcome> = [];

  let completed = 0;
  let inserted = 0;
  let alreadyExists = 0;
  let dryRunMatched = 0;
  let skippedEmpty = 0;
  let failed = 0;
  let totalEntries = 0;
  let totalPagesProbed = 0;
  let validPages = 0;
  let skippedPages = 0;

  await runWithConcurrency(targets, options.concurrency, async (target) => {
    let outcome: ChapterMetaOutcome;
    try {
      const entries = await deps.cos.listDirectoryEntries(target.key);
      totalEntries += entries.length;

      const pagesMeta: MangaPageDimensionsMap = {};
      let chapterValid = 0;
      let chapterSkipped = 0;

      await runWithConcurrency(entries, options.pageConcurrency, async (entry) => {
        const result = await probeMangaPageDimensions(
          target.resourceId,
          entry,
          deps.cos,
          readMetadata,
        );
        if (result.ok) {
          totalPagesProbed += 1;
          probeModes[result.mode] += 1;
          pagesMeta[entry.storageName] = result.dimensions;
          chapterValid += 1;
          validPages += 1;
        } else {
          if (result.mode !== undefined) {
            totalPagesProbed += 1;
            probeModes[result.mode] += 1;
          }
          chapterSkipped += 1;
          skippedPages += 1;
          skippedPageRecords.push(result.skip);
        }
      });

      if (chapterValid === 0) {
        skippedEmpty += 1;
        outcome = {
          resourceId: target.resourceId,
          key: target.key,
          status: 'skipped_empty',
          totalEntries: entries.length,
          validPages: 0,
          skippedPages: chapterSkipped,
        };
        skippedChapters.push(outcome);
      } else {
        const validated = MangaPageDimensionsMapSchema.parse(pagesMeta);
        if (options.dryRun) {
          dryRunMatched += 1;
          outcome = {
            resourceId: target.resourceId,
            key: target.key,
            status: 'dry_run',
            totalEntries: entries.length,
            validPages: chapterValid,
            skippedPages: chapterSkipped,
          };
        } else {
          const didInsert = await deps.saveMeta(target.resourceId, validated);
          if (didInsert) {
            inserted += 1;
          } else {
            alreadyExists += 1;
          }
          outcome = {
            resourceId: target.resourceId,
            key: target.key,
            status: didInsert ? 'inserted' : 'already_exists',
            totalEntries: entries.length,
            validPages: chapterValid,
            skippedPages: chapterSkipped,
          };
        }
      }
    } catch (error: unknown) {
      failed += 1;
      outcome = {
        resourceId: target.resourceId,
        key: target.key,
        status: 'failed',
        totalEntries: 0,
        validPages: 0,
        skippedPages: 0,
        error: error instanceof Error ? error.message : String(error),
      };
      failedChapters.push(outcome);
    }

    completed += 1;
    deps.onProgress?.({ completed, total: targets.length, outcome });
  });

  return {
    dryRun: options.dryRun,
    totalTargets: targets.length,
    inserted,
    alreadyExists,
    dryRunMatched,
    skippedEmpty,
    failed,
    totalEntries,
    totalPagesProbed,
    validPages,
    skippedPages,
    probeModes,
    elapsedMs: Math.max(0, Math.round(performance.now() - startedAt)),
    anomalies: {
      skippedPages: skippedPageRecords,
      skippedChapters,
      failedChapters,
    },
  };
};
