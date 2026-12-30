import { TextWriter, Uint8ArrayWriter } from '@zip.js/zip.js';
import type { FileEntry } from '@zip.js/zip.js';
import { XMLParser } from 'fast-xml-parser';

import { UPLOAD_LIMITS } from '@moelian/contracts/common';
import type { NovelImageAllowedExt, NovelIndexBlock } from '@moelian/contracts/common';

import { detectBufferMagic } from '../../core/file-magic.ts';
import { LINE_BREAK_PATTERN } from '../../core/file-names.ts';
import { probeImageDimensions } from '../../core/image-dimensions.ts';
import type { ImageDimensions } from '../../core/image-dimensions.ts';
import {
  formatNovelImageName,
  formatNovelImageStem,
  isAllowedNovelImageExt,
} from '../../core/key-layout.ts';
import { validateNovelIndexBlocks } from '../../core/manifest.ts';
import { resolveImageContentType } from '../../core/mime.ts';
import { decodeBytes } from '../importer/encoding.ts';
import {
  inspectZipEntriesSafety,
  isZipFileEntry,
  openZipEntries,
} from '../importer/zip-container.ts';
import type {
  ProcessNovelImage,
  ProcessNovelRequest,
  ProcessNovelResult,
} from '../worker-types.ts';
import type { ImageProcessor } from './image-processor.ts';
import { toExactArrayBuffer } from './rgba-transform.ts';

const TEXT_ENCODER = new TextEncoder();
const LEADING_SLASHES_PATTERN = /^\/+/;
const XML_URL_FRAGMENT_PATTERN = /[?#].*$/;

const ORDERED_XML_PARSER = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  trimValues: false,
  parseTagValue: false,
  parseAttributeValue: false,
  processEntities: true,
});

type OrderedXmlNode = Record<string, unknown>;

type DocumentFlowToken = { kind: 'text'; value: string } | { kind: 'image'; target: string };

const isRecord = (value: unknown): value is OrderedXmlNode =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const getNodeAttrs = (node: OrderedXmlNode): OrderedXmlNode | undefined => {
  const attrs = node[':@'];
  return isRecord(attrs) ? attrs : undefined;
};

const getAttrString = (node: OrderedXmlNode, attrName: string): string | undefined => {
  const attrs = getNodeAttrs(node);
  const value = attrs?.[attrName];
  return typeof value === 'string' ? value : undefined;
};

const getNodeTagName = (node: OrderedXmlNode): string | null => {
  for (const key of Object.keys(node)) {
    if (key !== ':@' && key !== '#text' && key !== '?xml') {
      return key;
    }
  }
  return null;
};

const getNodeChildren = (node: OrderedXmlNode, tagName: string): Array<OrderedXmlNode> => {
  const raw = node[tagName];
  if (!Array.isArray(raw)) {
    return [];
  }
  const result: Array<OrderedXmlNode> = [];
  for (const child of raw) {
    if (isRecord(child)) {
      result.push(child);
    }
  }
  return result;
};

const parseOrderedXml = (xmlText: string): Array<OrderedXmlNode> => {
  const parsed: unknown = ORDERED_XML_PARSER.parse(xmlText);
  if (!Array.isArray(parsed)) {
    return [];
  }
  const nodes: Array<OrderedXmlNode> = [];
  for (const item of parsed) {
    if (isRecord(item)) {
      nodes.push(item);
    }
  }
  return nodes;
};

const stripXmlNamespace = (tagName: string): string => {
  const colonIdx = tagName.indexOf(':');
  return colonIdx === -1 ? tagName.toLowerCase() : tagName.slice(colonIdx + 1).toLowerCase();
};

const resolveRelativeZipPath = (baseDir: string, relativeTarget: string): string => {
  const withoutFragment = relativeTarget.replace(XML_URL_FRAGMENT_PATTERN, '');
  let decoded = withoutFragment;
  try {
    decoded = decodeURIComponent(withoutFragment);
  } catch {
    // pass
  }
  const normalizedTarget = decoded.replaceAll('\\', '/');
  const combined = normalizedTarget.startsWith('/')
    ? normalizedTarget.slice(1)
    : baseDir.length > 0
      ? `${baseDir}/${normalizedTarget}`
      : normalizedTarget;

  const segments: Array<string> = [];
  for (const segment of combined.split('/')) {
    if (segment.length === 0 || segment === '.') {
      continue;
    }
    if (segment === '..') {
      segments.pop();
    } else {
      segments.push(segment);
    }
  }
  return segments.join('/');
};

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

const lookupZipEntry = (map: Map<string, FileEntry>, targetPath: string): FileEntry | undefined =>
  map.get(targetPath) ?? map.get(targetPath.toLowerCase());

interface ExtractedNovelImageMeta {
  stem: string;
  width?: number;
  height?: number;
}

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

// JPEG（规避 EXIF 旋转导致头信息宽高互换）与 AVIF 优先借 createImageBitmap 读取渲染宽高。
const probeNovelImageDimensions = async (
  bytes: Uint8Array,
  mimeType: string,
  ext: NovelImageAllowedExt,
): Promise<ImageDimensions | undefined> => {
  if (ext === 'jpg' || ext === 'jpeg' || ext === 'avif') {
    const decoded = await probeViaImageBitmap(bytes, mimeType);
    if (decoded !== undefined) {
      return decoded;
    }
    return normalizeValidDimensions(probeImageDimensions(bytes));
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

interface NovelExtractionCollector {
  blocks: Array<NovelIndexBlock>;
  images: Array<ProcessNovelImage>;
  flushTokens: (
    tokens: Array<DocumentFlowToken>,
    resolveImagePath: (target: string) => string | undefined,
    entryMap: Map<string, FileEntry>,
  ) => Promise<void>;
}

const createNovelCollector = (imageProcessor?: ImageProcessor): NovelExtractionCollector => {
  const blocks: Array<NovelIndexBlock> = [];
  const images: Array<ProcessNovelImage> = [];
  const imageMetaByZipPath = new Map<string, ExtractedNovelImageMeta>();

  const pushText = (rawText: string): void => {
    for (const paragraph of cleanParagraphLines(rawText)) {
      blocks.push({ type: 'text', content: paragraph });
    }
  };

  const registerImage = async (
    zipPath: string,
    entryMap: Map<string, FileEntry>,
  ): Promise<void> => {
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
    const originalName = zipPath.split('/').at(-1) ?? formatNovelImageName(imageIndex, detectedExt);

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
          // 新编码的无 EXIF WebP 直接信任输出像素尺寸；保留原字节或尺寸缺失时再探测原图渲染宽高。
          dims =
            !slice.usedOriginal && sliceDims !== undefined
              ? sliceDims
              : ((await probeNovelImageDimensions(finalBytes, finalMime, finalExt)) ?? sliceDims);
        }
      } catch {
        // 超限或损坏/缺解码器格式回退原字节与头探测，避免阻断整章小说导入。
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
    entryMap: Map<string, FileEntry>,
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
          // oxlint-disable-next-line eslint/no-await-in-loop -- 必须按正文阅读序提取并分配递增插图编号
          await registerImage(zipPath, entryMap);
        }
      }
    }
    if (textBuffer.length > 0) {
      pushText(textBuffer);
    }
  };

  return { blocks, images, flushTokens };
};

const parseDocxRels = (relsXml: string): Map<string, string> => {
  const nodes = parseOrderedXml(relsXml);
  const relMap = new Map<string, string>();
  const walk = (list: Array<OrderedXmlNode>): void => {
    for (const node of list) {
      const tag = getNodeTagName(node);
      if (tag === null) {
        continue;
      }
      if (stripXmlNamespace(tag) === 'relationship') {
        const id = getAttrString(node, '@_Id');
        const target = getAttrString(node, '@_Target');
        const targetMode = getAttrString(node, '@_TargetMode');
        if (id !== undefined && target !== undefined && targetMode?.toLowerCase() !== 'external') {
          relMap.set(id, resolveRelativeZipPath('word', target));
        }
      }
      walk(getNodeChildren(node, tag));
    }
  };
  walk(nodes);
  return relMap;
};

const collectDocxParagraphTokens = (
  nodes: Array<OrderedXmlNode>,
  tokens: Array<DocumentFlowToken>,
): void => {
  for (const node of nodes) {
    const tag = getNodeTagName(node);
    if (tag === null) {
      continue;
    }
    const local = stripXmlNamespace(tag);
    // Word mc:AlternateContent 同时包含 Choice 与 Fallback，跳过 Fallback 防止图文重复。
    if (local === 'fallback') {
      continue;
    }
    const children = getNodeChildren(node, tag);

    if (local === 't') {
      for (const child of children) {
        const textVal = child['#text'];
        if (typeof textVal === 'string') {
          tokens.push({ kind: 'text', value: textVal });
        }
      }
      continue;
    }
    if (local === 'tab') {
      tokens.push({ kind: 'text', value: '\t' });
      continue;
    }
    if (local === 'br' || local === 'cr') {
      tokens.push({ kind: 'text', value: '\n' });
      continue;
    }
    if (local === 'blip') {
      const rId = getAttrString(node, '@_r:embed') ?? getAttrString(node, '@_r:link');
      if (rId !== undefined) {
        tokens.push({ kind: 'image', target: rId });
      }
      continue;
    }
    if (local === 'imagedata') {
      const rId = getAttrString(node, '@_r:id') ?? getAttrString(node, '@_r:pict');
      if (rId !== undefined) {
        tokens.push({ kind: 'image', target: rId });
      }
      continue;
    }

    collectDocxParagraphTokens(children, tokens);
  }
};

const parseDocxBytes = (
  bytes: Uint8Array,
  imageProcessor?: ImageProcessor,
): Promise<{
  blocks: Array<NovelIndexBlock>;
  images: Array<ProcessNovelImage>;
}> =>
  withZipFileMap(bytes, async (entryMap) => {
    const docEntry = lookupZipEntry(entryMap, 'word/document.xml');
    if (docEntry === undefined) {
      throw new Error('DOCX 缺少 word/document.xml 正文文件');
    }
    const docXml = await docEntry.getData(new TextWriter('utf-8'));
    const relsEntry = lookupZipEntry(entryMap, 'word/_rels/document.xml.rels');
    const relsMap =
      relsEntry !== undefined
        ? parseDocxRels(await relsEntry.getData(new TextWriter('utf-8')))
        : new Map<string, string>();

    const collector = createNovelCollector(imageProcessor);
    const walkContainer = async (nodes: Array<OrderedXmlNode>): Promise<void> => {
      for (const node of nodes) {
        const tag = getNodeTagName(node);
        if (tag === null) {
          continue;
        }
        const local = stripXmlNamespace(tag);
        if (local === 'fallback') {
          continue;
        }
        const children = getNodeChildren(node, tag);

        if (local === 'p') {
          const tokens: Array<DocumentFlowToken> = [];
          collectDocxParagraphTokens(children, tokens);
          // oxlint-disable-next-line eslint/no-await-in-loop -- 严格保持段落阅读序与递增插图编号
          await collector.flushTokens(tokens, (rId) => relsMap.get(rId), entryMap);
          continue;
        }

        // oxlint-disable-next-line eslint/no-await-in-loop -- 严格保持文档阅读顺序遍历表格与节容器
        await walkContainer(children);
      }
    };

    await walkContainer(parseOrderedXml(docXml));
    return { blocks: collector.blocks, images: collector.images };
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
