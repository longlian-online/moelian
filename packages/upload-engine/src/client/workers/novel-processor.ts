import { TextWriter, Uint8ArrayWriter } from '@zip.js/zip.js';
import type { FileEntry } from '@zip.js/zip.js';
import { XMLParser } from 'fast-xml-parser';
import { fileTypeFromBuffer } from 'file-type';

import { UPLOAD_LIMITS } from '@moelian/contracts/common';
import type { NovelImageAllowedExt, NovelIndexBlock } from '@moelian/contracts/common';

import { isAnimatedWebp, probeImageDimensions } from '../../core/image-dimensions.ts';
import type { ImageDimensions } from '../../core/image-dimensions.ts';
import {
  formatNovelImageName,
  formatNovelImageStem,
  isAllowedNovelImageExt,
} from '../../core/key-layout.ts';
import { validateNovelIndexBlocks } from '../../core/manifest.ts';
import { resolveImageContentType } from '../../core/mime.ts';
import { LINE_BREAK_PATTERN } from '../../core/title-cleaner.ts';
import { decodeBytes } from '../encoding.ts';
import type {
  ProcessNovelImage,
  ProcessNovelRequest,
  ProcessNovelResult,
} from '../worker-types.ts';
import { inspectZipEntriesSafety, isZipFileEntry, openZipEntries } from '../zip-container.ts';
import type { ImageProcessor } from './image-processor.ts';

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

const XHTML_IGNORED_TAGS: ReadonlySet<string> = new Set([
  'head',
  'script',
  'style',
  'noscript',
  'title',
  'meta',
  'link',
]);

const XHTML_BLOCK_TAGS: ReadonlySet<string> = new Set([
  'p',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'li',
  'blockquote',
  'pre',
  'figcaption',
  'dt',
  'dd',
  'tr',
]);

const XHTML_INLINE_TAGS: ReadonlySet<string> = new Set([
  'a',
  'abbr',
  'b',
  'bdi',
  'bdo',
  'cite',
  'code',
  'del',
  'dfn',
  'em',
  'i',
  'ins',
  'kbd',
  'mark',
  'q',
  'rp',
  'rt',
  'ruby',
  's',
  'samp',
  'small',
  'span',
  'strong',
  'sub',
  'sup',
  'time',
  'u',
  'var',
  'wbr',
]);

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

const dirnameOfZipPath = (zipPath: string): string => {
  const slashIndex = zipPath.lastIndexOf('/');
  return slashIndex <= 0 ? '' : zipPath.slice(0, slashIndex);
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

const toExactArrayBuffer = (bytes: Uint8Array): ArrayBuffer => {
  if (
    bytes.buffer instanceof ArrayBuffer &&
    bytes.byteOffset === 0 &&
    bytes.byteLength === bytes.buffer.byteLength
  ) {
    return bytes.buffer;
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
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
  pushText: (rawText: string) => void;
  registerImage: (zipPath: string, entryMap: Map<string, FileEntry>) => Promise<void>;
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

    const detected = await fileTypeFromBuffer(imageBytes);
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

    const isAnimatedPassThrough =
      detectedExt === 'gif' || (detectedExt === 'webp' && isAnimatedWebp(imageBytes));

    if (!isAnimatedPassThrough && imageProcessor !== undefined) {
      const hasBrowserFastPath =
        typeof createImageBitmap === 'function' && typeof OffscreenCanvas === 'function';
      try {
        const processed = await imageProcessor.processImage({
          bytes: imageBytes,
          fileName: originalName,
          scope: 'novel-image',
          profile: 'novelImage',
          encodeWebp: true,
          allowSlicing: false,
          maxOutputBytes: UPLOAD_LIMITS.MAX_FILE_BYTES,
        });
        const slice = processed.slices[0];
        if (slice !== undefined && isAllowedNovelImageExt(slice.ext)) {
          finalBytes = slice.bytes;
          finalExt = slice.ext;
          finalMime = slice.mimeType;
          const wasResized =
            slice.width !== processed.originalWidth || slice.height !== processed.originalHeight;
          // 非浏览器快路径未缩放 JPEG/AVIF 时沿用 createImageBitmap 兜底读取 EXIF 渲染宽高。
          const shouldProbeRendered =
            !hasBrowserFastPath &&
            !wasResized &&
            (detectedExt === 'jpg' || detectedExt === 'jpeg' || detectedExt === 'avif');
          if (shouldProbeRendered) {
            dims =
              (await probeViaImageBitmap(imageBytes, detectedMime)) ??
              normalizeValidDimensions({ width: slice.width, height: slice.height });
          } else {
            dims = normalizeValidDimensions({ width: slice.width, height: slice.height });
          }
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

  return { blocks, images, pushText, registerImage, flushTokens };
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

const findFirstTagRecursive = (
  nodes: Array<OrderedXmlNode>,
  targetLocalName: string,
): OrderedXmlNode | null => {
  for (const node of nodes) {
    const tag = getNodeTagName(node);
    if (tag === null) {
      continue;
    }
    if (stripXmlNamespace(tag) === targetLocalName) {
      return node;
    }
    const found = findFirstTagRecursive(getNodeChildren(node, tag), targetLocalName);
    if (found !== null) {
      return found;
    }
  }
  return null;
};

const collectXhtmlInlineTokens = (
  nodes: Array<OrderedXmlNode>,
  tokens: Array<DocumentFlowToken>,
): void => {
  for (const node of nodes) {
    if (typeof node['#text'] === 'string') {
      tokens.push({ kind: 'text', value: node['#text'] });
      continue;
    }
    const tag = getNodeTagName(node);
    if (tag === null) {
      continue;
    }
    const local = stripXmlNamespace(tag);
    if (XHTML_IGNORED_TAGS.has(local)) {
      continue;
    }
    if (local === 'br') {
      tokens.push({ kind: 'text', value: '\n' });
      continue;
    }
    if (local === 'img') {
      const src = getAttrString(node, '@_src');
      if (src !== undefined) {
        tokens.push({ kind: 'image', target: src });
      }
      continue;
    }
    if (local === 'image') {
      const src = getAttrString(node, '@_href') ?? getAttrString(node, '@_xlink:href');
      if (src !== undefined) {
        tokens.push({ kind: 'image', target: src });
      }
      continue;
    }
    collectXhtmlInlineTokens(getNodeChildren(node, tag), tokens);
  }
};

const parseEpubBytes = (
  bytes: Uint8Array,
  imageProcessor?: ImageProcessor,
): Promise<{
  blocks: Array<NovelIndexBlock>;
  images: Array<ProcessNovelImage>;
}> =>
  withZipFileMap(bytes, async (entryMap) => {
    const containerEntry = lookupZipEntry(entryMap, 'META-INF/container.xml');
    if (containerEntry === undefined) {
      throw new Error('EPUB 缺少 META-INF/container.xml');
    }
    const containerNodes = parseOrderedXml(await containerEntry.getData(new TextWriter('utf-8')));
    const rootfileNode = findFirstTagRecursive(containerNodes, 'rootfile');
    const opfPath = rootfileNode !== null ? getAttrString(rootfileNode, '@_full-path') : undefined;
    if (opfPath === undefined) {
      throw new Error('EPUB container.xml 未指定 OPF 路径');
    }

    const opfEntry = lookupZipEntry(entryMap, opfPath);
    if (opfEntry === undefined) {
      throw new Error(`EPUB 缺少 OPF 清单：${opfPath}`);
    }
    const opfDir = dirnameOfZipPath(opfPath);
    const opfNodes = parseOrderedXml(await opfEntry.getData(new TextWriter('utf-8')));

    const manifestMap = new Map<string, string>();
    const spineIds: Array<string> = [];
    const walkOpf = (nodes: Array<OrderedXmlNode>): void => {
      for (const node of nodes) {
        const tag = getNodeTagName(node);
        if (tag === null) {
          continue;
        }
        const local = stripXmlNamespace(tag);
        if (local === 'item') {
          const id = getAttrString(node, '@_id');
          const href = getAttrString(node, '@_href');
          if (id !== undefined && href !== undefined) {
            manifestMap.set(id, resolveRelativeZipPath(opfDir, href));
          }
        } else if (local === 'itemref') {
          const idref = getAttrString(node, '@_idref');
          if (idref !== undefined) {
            spineIds.push(idref);
          }
        }
        walkOpf(getNodeChildren(node, tag));
      }
    };
    walkOpf(opfNodes);

    const collector = createNovelCollector(imageProcessor);

    const walkXhtmlBody = async (nodes: Array<OrderedXmlNode>, xhtmlDir: string): Promise<void> => {
      const resolveImg = (src: string): string => resolveRelativeZipPath(xhtmlDir, src);
      const looseTokens: Array<DocumentFlowToken> = [];
      const flushLoose = async (): Promise<void> => {
        if (looseTokens.length === 0) {
          return;
        }
        const snapshot = looseTokens.splice(0, looseTokens.length);
        await collector.flushTokens(snapshot, resolveImg, entryMap);
      };

      for (const node of nodes) {
        if (typeof node['#text'] === 'string') {
          looseTokens.push({ kind: 'text', value: node['#text'] });
          continue;
        }
        const tag = getNodeTagName(node);
        if (tag === null) {
          continue;
        }
        const local = stripXmlNamespace(tag);
        if (XHTML_IGNORED_TAGS.has(local)) {
          continue;
        }
        if (local === 'br') {
          looseTokens.push({ kind: 'text', value: '\n' });
          continue;
        }
        if (XHTML_INLINE_TAGS.has(local)) {
          collectXhtmlInlineTokens(getNodeChildren(node, tag), looseTokens);
          continue;
        }
        if (local === 'img') {
          const src = getAttrString(node, '@_src');
          if (src !== undefined) {
            looseTokens.push({ kind: 'image', target: src });
          }
          continue;
        }
        if (local === 'image') {
          const src = getAttrString(node, '@_href') ?? getAttrString(node, '@_xlink:href');
          if (src !== undefined) {
            looseTokens.push({ kind: 'image', target: src });
          }
          continue;
        }
        if (XHTML_BLOCK_TAGS.has(local)) {
          // oxlint-disable-next-line eslint/no-await-in-loop -- 保持段落与前置松散文本严格阅读顺序
          await flushLoose();
          const tokens: Array<DocumentFlowToken> = [];
          collectXhtmlInlineTokens(getNodeChildren(node, tag), tokens);
          // oxlint-disable-next-line eslint/no-await-in-loop -- 保持段落内文本与插图严格顺序
          await collector.flushTokens(tokens, resolveImg, entryMap);
          continue;
        }
        // oxlint-disable-next-line eslint/no-await-in-loop -- 块级容器边界前先刷出松散文本
        await flushLoose();
        // oxlint-disable-next-line eslint/no-await-in-loop -- 按章节阅读顺序递归遍历容器
        await walkXhtmlBody(getNodeChildren(node, tag), xhtmlDir);
      }
      await flushLoose();
    };

    for (const idref of spineIds) {
      const spinePath = manifestMap.get(idref);
      if (spinePath === undefined) {
        continue;
      }
      const xhtmlEntry = lookupZipEntry(entryMap, spinePath);
      if (xhtmlEntry === undefined) {
        continue;
      }
      // oxlint-disable-next-line eslint/no-await-in-loop -- 按 OPF spine 声明顺序逐章解析
      const xhtmlText = await xhtmlEntry.getData(new TextWriter('utf-8'));
      const xhtmlNodes = parseOrderedXml(xhtmlText);
      const bodyNode = findFirstTagRecursive(xhtmlNodes, 'body');
      const bodyTag = bodyNode !== null ? getNodeTagName(bodyNode) : null;
      const bodyChildren =
        bodyNode !== null && bodyTag !== null ? getNodeChildren(bodyNode, bodyTag) : xhtmlNodes;
      // oxlint-disable-next-line eslint/no-await-in-loop -- 按 OPF spine 声明顺序输出块
      await walkXhtmlBody(bodyChildren, dirnameOfZipPath(spinePath));
    }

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
    case 'epub': {
      const parsed = await parseEpubBytes(request.bytes, imageProcessor);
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
