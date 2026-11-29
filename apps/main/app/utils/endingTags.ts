import { isEndingTagName } from '#shared/readerClassification';

export const isEndingTag = (tag: string): boolean => isEndingTagName(tag);

export const filterEndingTags = (tags: Array<string>, show: boolean): Array<string> => {
  if (show) return tags;
  return tags.filter((tag) => !isEndingTag(tag));
};
