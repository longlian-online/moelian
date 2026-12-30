import { Uint8ArrayWriter } from '@zip.js/zip.js';
import type { FileEntry } from '@zip.js/zip.js';

import { isAllowedNovelImageExt, UPLOAD_LIMITS } from '@moelian/contracts/common';
import type { NovelImageAllowedExt, NovelIndexBlock } from '@moelian/contracts/common';

import { detectBufferMagic } from '../../../core/file-magic.ts';
import { LINE_BREAK_PATTERN } from '../../../core/file-names.ts';
import { probeImageDimensions } from '../../../core/image-dimensions.ts';
import type { ImageDimensions } from '../../../core/image-dimensions.ts';
import { formatNovelImageName, formatNovelImageStem } from '../../../core/key-layout.ts';
import { validateNovelIndexBlocks } from '../../../core/manifest.ts';
import { resolveImageContentType } from '../../../core/mime.ts';
import { toExactArrayBuffer } from '../../shared/bytes.ts';
import { decodeBytes } from '../../shared/encoding.ts';
import {
  inspectZipEntriesSafety,
  isZipFileEntry,
  openZipEntries,
} from '../../shared/zip-container.ts';
import type {
  ProcessNovelImage,
  ProcessNovelRequest,
  ProcessNovelResult,
} from '../worker-types.ts';
import { lookupZipEntry, walkDocxParagraphs } from './docx-parser.ts';
import type { DocumentFlowToken } from './docx-parser.ts';
import type { ImageProcessor } from './image-processor.ts';

const TEXT_ENCODER = new TextEncoder();
const LEADING_SLASHES_PATTERN = /^\/+/;

interface ExtractedNovelImageMeta {
  stem: string;
  width?: number;
  height?: number;
}

const cleanParagraphLines = (raw: string): Array<string> => {
  const normalized = raw.replace(LINE_BREAK_PATTERN, '\n');
  const paragraphs: Array<string> = [];
  for (const line of normalized.split('\n')) {
    const cleaned = line.trim();
    if (cleaned.length > 0) {
      paragraphs.push(cleaned);
    }
  }
  return paragraphs;
};

const withZipFileMap = async <TResult>(
  bytes: Uint8Array,
  runner: (entryMap: Map<string, FileEntry>) => Promise<TResult>,
): Promise<TResult> => {
  const archive = await openZipEntries(bytes);
  try {
    const safetyViolation = inspectZipEntriesSafety(archive.entries);
    if (safetyViolation !== null) {
      throw new Error(safetyViolation.message);
    }
    const map = new Map<string, FileEntry>();
    for (const entry of archive.entries) {
      if (isZipFileEntry(entry)) {
        const normalized = entry.filename
          .replaceAll('\\', '/')
          .replace(LEADING_SLASHES_PATTERN, '');
        map.set(normalized, entry);
        map.set(normalized.toLowerCase(), entry);
      }
    }
    return await runner(map);
  } finally {
    await archive.close();
  }
};

const normalizeValidDimensions = (
  dims: ImageDimensions | null | undefined,
): ImageDimensions | undefined => {
  if (dims === null || dims === undefined) {
    return undefined;
  }
  const { width, height } = dims;
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width > UPLOAD_LIMITS.MAX_IMAGE_CANVAS_EDGE ||
    height > UPLOAD_LIMITS.MAX_IMAGE_CANVAS_EDGE
  ) {
    return undefined;
  }
  return { width, height };
};

const probeViaImageBitmap = async (
  bytes: Uint8Array,
  mimeType: string,
): Promise<ImageDimensions | undefined> => {
  if (typeof createImageBitmap !== 'function') {
    return undefined;
  }
  try {
    const blob = new Blob([toExactArrayBuffer(bytes)], { type: mimeType });
    const bitmap = await createImageBitmap(blob);
    try {
      return normalizeValidDimensions({ width: bitmap.width, height: bitmap.height });
    } finally {
      bitmap.close();
    }
  } catch {
    return undefined;
  }
};

// JPEG（应用 EXIF 旋转）与 AVIF 优先走 createImageBitmap 读取渲染宽高。
const probeNovelImageDimensions = async (
  bytes: Uint8Array,
  mimeType: string,
  ext: NovelImageAllowedExt,
): Promise<ImageDimensions | undefined> => {
  if (ext === 'jpg' || ext === 'jpeg' || ext === 'avif') {
    return (
      (await probeViaImageBitmap(bytes, mimeType)) ??
      normalizeValidDimensions(probeImageDimensions(bytes))
    );
  }
  const rawProbed = probeImageDimensions(bytes);
  if (rawProbed !== null) {
    return normalizeValidDimensions(rawProbed);
  }
  return probeViaImageBitmap(bytes, mimeType);
};

const createNovelImageBlock = (url: string, width?: number, height?: number): NovelIndexBlock =>
  width !== undefined && height !== undefined
    ? { type: 'img', url, width, height }
    : { type: 'img', url };

const parseDocxBytes = (
  bytes: Uint8Array,
  imageProcessor?: ImageProcessor,
): Promise<{
  blocks: Array<NovelIndexBlock>;
  images: Array<ProcessNovelImage>;
}> =>
  withZipFileMap(bytes, async (entryMap) => {
    const blocks: Array<NovelIndexBlock> = [];
    const images: Array<ProcessNovelImage> = [];
    const imageMetaByZipPath = new Map<string, ExtractedNovelImageMeta>();

    const pushText = (rawText: string): void => {
      for (const paragraph of cleanParagraphLines(rawText)) {
        blocks.push({ type: 'text', content: paragraph });
      }
    };

    const registerImage = async (zipPath: string): Promise<void> => {
      const existing = imageMetaByZipPath.get(zipPath);
      if (existing !== undefined) {
        blocks.push(createNovelImageBlock(existing.stem, existing.width, existing.height));
        return;
      }

      const entry = lookupZipEntry(entryMap, zipPath);
      if (entry === undefined) {
        return;
      }

      const imageBytes = await entry.getData(new Uint8ArrayWriter());
      if (imageBytes.byteLength === 0 || imageBytes.byteLength > UPLOAD_LIMITS.MAX_FILE_BYTES) {
        throw new Error(`小说插图大小非法或超出上限：${zipPath}`);
      }

      const detected = detectBufferMagic(imageBytes);
      const detectedExt = detected?.ext.toLowerCase() ?? '';
      if (!isAllowedNovelImageExt(detectedExt)) {
        throw new Error(`小说插图包含不受支持的图片格式：${zipPath}`);
      }

      const detectedMime = resolveImageContentType(detectedExt);
      const imageIndex = images.length;
      const stem = formatNovelImageStem(imageIndex);
      const originalName =
        zipPath.split('/').at(-1) ?? formatNovelImageName(imageIndex, detectedExt);

      let finalBytes: Uint8Array = imageBytes;
      let finalExt: NovelImageAllowedExt = detectedExt;
      let finalMime = detectedMime;
      let dims: ImageDimensions | undefined;

      if (imageProcessor !== undefined) {
        try {
          const processed = await imageProcessor.processImage({
            bytes: imageBytes,
            fileName: originalName,
            scope: 'novel-image',
            profile: 'novelImage',
            allowSlicing: false,
            maxOutputBytes: UPLOAD_LIMITS.MAX_FILE_BYTES,
          });
          const slice = processed.slices[0];
          if (slice !== undefined && isAllowedNovelImageExt(slice.ext)) {
            finalBytes = slice.bytes;
            finalExt = slice.ext;
            finalMime = slice.mimeType;
            const sliceDims = normalizeValidDimensions({
              width: slice.width,
              height: slice.height,
            });
            // 新编码的无 EXIF WebP 直接信任输出尺寸；保留原字节或尺寸缺失时探测原图渲染宽高。
            dims =
              !slice.usedOriginal && sliceDims !== undefined
                ? sliceDims
                : ((await probeNovelImageDimensions(finalBytes, finalMime, finalExt)) ?? sliceDims);
          }
        } catch {
          // 缺解码器或损坏图片回退原字节与头探测，避免阻断整章小说导入。
          dims = await probeNovelImageDimensions(imageBytes, detectedMime, detectedExt);
        }
      } else {
        dims = await probeNovelImageDimensions(imageBytes, detectedMime, detectedExt);
      }

      const storageName = formatNovelImageName(imageIndex, finalExt);
      const imageRecord: ProcessNovelImage = {
        stem,
        storageName,
        ext: finalExt,
        mimeType: finalMime,
        bytes: finalBytes,
        originalName,
      };
      if (dims !== undefined) {
        imageRecord.width = dims.width;
        imageRecord.height = dims.height;
      }
      images.push(imageRecord);
      imageMetaByZipPath.set(
        zipPath,
        dims !== undefined ? { stem, width: dims.width, height: dims.height } : { stem },
      );
      blocks.push(createNovelImageBlock(stem, dims?.width, dims?.height));
    };

    const flushTokens = async (
      tokens: Array<DocumentFlowToken>,
      resolveImagePath: (target: string) => string | undefined,
    ): Promise<void> => {
      let textBuffer = '';
      for (const token of tokens) {
        if (token.kind === 'text') {
          textBuffer += token.value;
        } else {
          if (textBuffer.length > 0) {
            pushText(textBuffer);
            textBuffer = '';
          }
          const zipPath = resolveImagePath(token.target);
          if (zipPath !== undefined) {
            // oxlint-disable-next-line eslint/no-await-in-loop -- 按正文阅读序提取并分配递增插图编号
            await registerImage(zipPath);
          }
        }
      }
      if (textBuffer.length > 0) {
        pushText(textBuffer);
      }
    };

    await walkDocxParagraphs(entryMap, flushTokens);
    return { blocks, images };
  });

export const processNovelDocument = async (
  request: ProcessNovelRequest,
  imageProcessor?: ImageProcessor,
): Promise<ProcessNovelResult> => {
  let rawBlocks: Array<NovelIndexBlock>;
  let images: Array<ProcessNovelImage> = [];
  let detectedEncoding: string | undefined;

  switch (request.format) {
    case 'txt': {
      const decoded = decodeBytes(request.bytes);
      detectedEncoding = decoded.encoding;
      rawBlocks = cleanParagraphLines(decoded.text).map((content) => ({
        type: 'text' as const,
        content,
      }));
      break;
    }
    case 'docx': {
      const parsed = await parseDocxBytes(request.bytes, imageProcessor);
      rawBlocks = parsed.blocks;
      images = parsed.images;
      break;
    }
    default: {
      const exhaustive: never = request.format;
      throw new Error(`不支持的小说源格式：${String(exhaustive)}`);
    }
  }

  if (1 + images.length > UPLOAD_LIMITS.MAX_FILES_PER_CHAPTER) {
    throw new Error(`小说章节文件总数超过上限（最多 ${UPLOAD_LIMITS.MAX_FILES_PER_CHAPTER} 个）`);
  }

  const availableStems = new Set(images.map((img) => img.stem));
  const validated = validateNovelIndexBlocks(rawBlocks, availableStems);
  if (!validated.valid) {
    throw new Error(`${request.fileName}：${validated.message}`);
  }

  const indexJsonBytes = TEXT_ENCODER.encode(JSON.stringify(validated.blocks));
  return {
    blocks: validated.blocks,
    indexJsonBytes,
    wordCount: validated.wordCount,
    images,
    detectedEncoding,
  };
};
