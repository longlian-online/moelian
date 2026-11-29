import type { ReaderClassificationScene, SerialStatus } from '~~/generated/prisma/browser';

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

/**
 * 基于当前可阅读章节列表与作品连载状态判定采集场景：
 * - 单章作品按当前状态对应的末章规则处理（只展示一次）；
 * - 多章作品的首章始终归为 FirstChapter（不采集结局）；
 * - 多章作品的当前末章按连载/完结区分 SerialLatestChapter 与 CompletedLastChapter；
 * - 中间章节或不在列表中的章节返回 null。
 */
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
