import { TagKind } from '@moelian/contracts/common';
import type { WorkTagBadge } from '@moelian/contracts/common';

export const isEndingTag = (tag: Pick<WorkTagBadge, 'kind'>): boolean =>
  tag.kind === TagKind.Ending;

export const filterEndingTags = <T extends Pick<WorkTagBadge, 'kind'>>(
  tags: ReadonlyArray<T>,
  show: boolean,
): Array<T> => {
  if (show) return [...tags];
  return tags.filter((tag) => !isEndingTag(tag));
};
