export type NovelIndexItem = { type: 'text'; content: string } | { type: 'img'; url: string };
export function parseNovelHtml(html: string, images: Set<string>): Array<NovelIndexItem> {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const result: Array<NovelIndexItem> = [];
  let text = '';
  const flush = () => {
    const content = text.trim();
    if (content) result.push({ type: 'text', content });
    text = '';
  };
  const blocks = new Set([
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
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      text += node.textContent ?? '';
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const element = node as Element;
    if (['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT'].includes(element.tagName)) return;
    if (element.tagName === 'IMG') {
      flush();
      const url = element.getAttribute('src') ?? '';
      if (!images.has(url)) throw Error('文档中的插图未能正确提取');
      result.push({ type: 'img', url });
      return;
    }
    if (element.tagName === 'BR') {
      text += '\n';
      return;
    }
    if (blocks.has(element.tagName)) flush();
    element.childNodes.forEach(walk);
    if (blocks.has(element.tagName)) flush();
  };
  doc.body.childNodes.forEach(walk);
  flush();
  if (!result.length) throw Error('文档正文为空');
  return result;
}

const FILE_EXT_REGEX = /\.[^.]+$/;

/** 正文索引保存无扩展名占位符，文件清单保留实际图片格式。 */
export function findNovelImage<T extends { sourceName: string }>(
  files: Array<T>,
  placeholder: string,
): T | undefined {
  return files.find(
    (file) =>
      file.sourceName !== 'index.json' &&
      file.sourceName.replace(FILE_EXT_REGEX, '') === placeholder,
  );
}
