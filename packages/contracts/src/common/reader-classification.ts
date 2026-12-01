import type { ReaderClassificationScene, SerialStatus } from './enums.ts';

export const MIN_READER_CLASSIFICATION_GENRES = 1;
export const MAX_READER_CLASSIFICATION_GENRES = 3;
export const ENDING_TAG_NAMES = ['HE', 'BE'] as const;

export type EndingTagName = (typeof ENDING_TAG_NAMES)[number];

export const normalizeEndingTagName = (content: string): EndingTagName | null => {
  const normalized = content.trim().toUpperCase();
  if (normalized === 'HE' || normalized === 'BE') return normalized;
  return null;
};

export const isEndingTagName = (content: string): boolean =>
  normalizeEndingTagName(content) !== null;

export const splitClassificationTags = <T extends { content: string }>(tags: ReadonlyArray<T>) => {
  const genreTags: Array<T> = [];
  const endingMap = new Map<EndingTagName, T>();

  for (const tag of tags) {
    const ending = normalizeEndingTagName(tag.content);
    if (ending) {
      if (!endingMap.has(ending)) endingMap.set(ending, tag);
    } else {
      genreTags.push(tag);
    }
  }

  const endingTags: Array<T> = [];
  for (const name of ENDING_TAG_NAMES) {
    const found = endingMap.get(name);
    if (found) endingTags.push(found);
  }

  return {
    genreTags,
    endingTags,
    hasCompleteEndings: endingMap.has('HE') && endingMap.has('BE'),
  };
};

/** 采集场景判定规则见 docs/engineering/reader-classification.md；单章作品按末章规则处理。 */
export const resolveReaderClassificationScene = (
  chapters: ReadonlyArray<{ id: number }>,
  chapterId: number,
  serialStatus: SerialStatus | undefined,
): ReaderClassificationScene | null => {
  if (!serialStatus || chapters.length === 0) return null;
  const index = chapters.findIndex((chapter) => chapter.id === chapterId);
  if (index < 0) return null;

  const isFirst = index === 0;
  const isLast = index === chapters.length - 1;
  if (!isFirst && !isLast) return null;

  if (isLast) {
    return serialStatus === 'Completed' ? 'CompletedLastChapter' : 'SerialLatestChapter';
  }
  return 'FirstChapter';
};

export const sceneRequiresEnding = (scene: ReaderClassificationScene): boolean =>
  scene === 'CompletedLastChapter';
