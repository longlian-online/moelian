import { TextWriter } from '@zip.js/zip.js';
import type { FileEntry } from '@zip.js/zip.js';
import { XMLParser } from 'fast-xml-parser';

export type DocumentFlowToken = { kind: 'text'; value: string } | { kind: 'image'; target: string };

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

const isXmlNode = (value: unknown): value is OrderedXmlNode =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const getAttrString = (node: OrderedXmlNode, attrName: string): string | undefined => {
  const attrs = node[':@'];
  if (!isXmlNode(attrs)) {
    return undefined;
  }
  const value = attrs[attrName];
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
    if (isXmlNode(child)) {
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
    if (isXmlNode(item)) {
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
    // Word mc:AlternateContent 同时含 Choice 与 Fallback，跳过 Fallback 防止图文重复。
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

export const lookupZipEntry = (
  map: Map<string, FileEntry>,
  targetPath: string,
): FileEntry | undefined => map.get(targetPath) ?? map.get(targetPath.toLowerCase());

export const walkDocxParagraphs = async (
  entryMap: Map<string, FileEntry>,
  onParagraph: (
    tokens: Array<DocumentFlowToken>,
    resolveImagePath: (rId: string) => string | undefined,
  ) => Promise<void>,
): Promise<void> => {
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

  const resolveImagePath = (rId: string): string | undefined => relsMap.get(rId);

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
        await onParagraph(tokens, resolveImagePath);
        continue;
      }

      // oxlint-disable-next-line eslint/no-await-in-loop -- 严格保持文档阅读顺序遍历表格与节容器
      await walkContainer(children);
    }
  };

  await walkContainer(parseOrderedXml(docXml));
};
