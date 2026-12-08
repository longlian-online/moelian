export type NovelEditableBlock =
  | { readonly id: string; readonly type: 'text'; readonly content: string }
  | {
      readonly id: string;
      readonly type: 'img';
      readonly imageKey: string;
      readonly previewUrl: string | null;
    };

const PAPER_PARAGRAPH_SEPARATOR = '\n\n';

const CR_LINE_BREAK_RE = /\r\n?/g;

export const areEditableBlocksEqual = (
  left: ReadonlyArray<NovelEditableBlock>,
  right: ReadonlyArray<NovelEditableBlock>,
): boolean => {
  if (left.length !== right.length) {
    return false;
  }
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index];
    const b = right[index];
    if (a === undefined || b === undefined || a.type !== b.type) {
      return false;
    }
    if (a.type === 'text' && b.type === 'text' && a.content !== b.content) {
      return false;
    }
    if (a.type === 'img' && b.type === 'img' && a.imageKey !== b.imageKey) {
      return false;
    }
  }
  return true;
};

export interface NovelPaperTextRunSegment {
  readonly kind: 'text-run';
  readonly key: string;
  readonly ordinal: number;
  readonly startIndex: number;
  readonly endIndex: number;
  readonly text: string;
  readonly blockCount: number;
}

interface NovelPaperImageSegment {
  readonly kind: 'image';
  readonly key: string;
  readonly itemIndex: number;
  readonly imageKey: string;
  readonly previewUrl: string | null;
}

export type NovelPaperSegment = NovelPaperTextRunSegment | NovelPaperImageSegment;

export const buildNovelPaperSegments = (
  items: ReadonlyArray<NovelEditableBlock>,
): Array<NovelPaperSegment> => {
  const segments: Array<NovelPaperSegment> = [];
  let runStart = -1;
  let runFirstId = '';
  let runContents: Array<string> = [];
  let textRunOrdinal = 0;

  const flushRun = (endIndex: number): void => {
    if (runStart < 0) {
      return;
    }
    textRunOrdinal += 1;
    segments.push({
      kind: 'text-run',
      key: `run-${runFirstId}`,
      ordinal: textRunOrdinal,
      startIndex: runStart,
      endIndex,
      text: runContents.join(PAPER_PARAGRAPH_SEPARATOR),
      blockCount: runContents.length,
    });
    runStart = -1;
    runFirstId = '';
    runContents = [];
  };

  items.forEach((item, index) => {
    if (item.type === 'text') {
      if (runStart < 0) {
        runStart = index;
        runFirstId = item.id;
      }
      runContents.push(item.content);
      return;
    }
    flushRun(index);
    segments.push({
      kind: 'image',
      key: `img-${item.id}`,
      itemIndex: index,
      imageKey: item.imageKey,
      previewUrl: item.previewUrl,
    });
  });

  flushRun(items.length);
  return segments;
};

/** 按行拆段并剔除空行，与导入管线同口径；全空时兜底留 1 个空段防止编辑区卸载。 */
export const parsePaperTextToParagraphs = (rawText: string): Array<string> => {
  const paragraphs: Array<string> = [];
  for (const line of rawText.replace(CR_LINE_BREAK_RE, '\n').split('\n')) {
    const cleaned = line.trim();
    if (cleaned.length > 0) {
      paragraphs.push(cleaned);
    }
  }
  return paragraphs.length > 0 ? paragraphs : [''];
};

export const replacePaperTextRun = (
  items: ReadonlyArray<NovelEditableBlock>,
  segment: NovelPaperTextRunSegment,
  rawText: string,
  createNextBlockId: () => string,
): Array<NovelEditableBlock> => {
  const nextContents = parsePaperTextToParagraphs(rawText);
  const existingRun = items.slice(segment.startIndex, segment.endIndex);
  const nextRunBlocks: Array<NovelEditableBlock> = nextContents.map((content, index) => {
    const existing = existingRun[index];
    return {
      id: existing !== undefined ? existing.id : createNextBlockId(),
      type: 'text',
      content,
    };
  });

  return [
    ...items.slice(0, segment.startIndex),
    ...nextRunBlocks,
    ...items.slice(segment.endIndex),
  ];
};
