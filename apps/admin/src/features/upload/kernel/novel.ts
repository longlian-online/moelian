import { FILE_EXT_PATTERN } from '@moelian/contracts/admin';
import { countNovelWords, NOVEL_INDEX_FILENAME, NovelIndexSchema } from '@moelian/contracts/common';
import type { NovelIndexBlock } from '@moelian/contracts/common';

const BLOCK_TAG_NAMES: ReadonlySet<string> = new Set([
  'P',
  'DIV',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'LI',
  'TR',
  'BLOCKQUOTE',
]);

const IGNORED_TAG_NAMES: ReadonlySet<string> = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT']);

const isElementNode = (node: Node): node is Element => node.nodeType === Node.ELEMENT_NODE;

export interface ParsedNovelIndex {
  readonly blocks: Array<NovelIndexBlock>;
  readonly wordCount: number;
}

export const parseNovelHtml = (
  html: string,
  images: ReadonlySet<string>,
): Array<NovelIndexBlock> => {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const result: Array<NovelIndexBlock> = [];
  let text = '';

  const flush = () => {
    const content = text.trim();
    if (content.length > 0) {
      result.push({ type: 'text', content });
    }
    text = '';
  };

  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      text += node.textContent ?? '';
      return;
    }
    if (!isElementNode(node)) {
      return;
    }
    if (IGNORED_TAG_NAMES.has(node.tagName)) {
      return;
    }
    if (node.tagName === 'IMG') {
      flush();
      const url = node.getAttribute('src') ?? '';
      if (!images.has(url)) {
        throw new Error('文档中的插图未能正确提取');
      }
      result.push({ type: 'img', url });
      return;
    }
    if (node.tagName === 'BR') {
      text += '\n';
      return;
    }
    if (BLOCK_TAG_NAMES.has(node.tagName)) {
      flush();
    }
    node.childNodes.forEach(walk);
    if (BLOCK_TAG_NAMES.has(node.tagName)) {
      flush();
    }
  };

  doc.body.childNodes.forEach(walk);
  flush();
  if (result.length === 0) {
    throw new Error('文档正文为空');
  }
  return result;
};

export const parseValidatedNovelIndex = (
  html: string,
  imageNames: ReadonlySet<string>,
): ParsedNovelIndex => {
  const parsed = parseNovelHtml(html, imageNames);
  const blocks = NovelIndexSchema.parse(parsed);
  return {
    blocks,
    wordCount: countNovelWords(blocks),
  };
};

/** 正文索引保存无扩展名占位符，文件清单保留实际图片格式。 */
export const findNovelImage = <T extends { readonly sourceName: string }>(
  files: ReadonlyArray<T>,
  placeholder: string,
): T | undefined =>
  files.find(
    (file) =>
      file.sourceName !== NOVEL_INDEX_FILENAME &&
      file.sourceName.replace(FILE_EXT_PATTERN, '') === placeholder,
  );
