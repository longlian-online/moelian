import { TagKind } from './enums.ts';
import type { ReaderClassificationScene, SerialStatus } from './enums.ts';

export const MIN_READER_CLASSIFICATION_GENRES = 1;
export const MAX_READER_CLASSIFICATION_GENRES = 3;
export const MIN_COMPLETE_ENDING_TAGS = 2;

export const splitClassificationTags = <T extends { readonly kind: TagKind }>(
  tags: ReadonlyArray<T>,
) => {
  const genreTags: Array<T> = [];
  const endingTags: Array<T> = [];

  for (const tag of tags) {
    if (tag.kind === TagKind.Ending) {
      endingTags.push(tag);
    } else {
      genreTags.push(tag);
    }
  }

  return {
    genreTags,
    endingTags,
    hasCompleteEndings: endingTags.length >= MIN_COMPLETE_ENDING_TAGS,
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
