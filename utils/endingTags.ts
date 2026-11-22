export const ENDING_TAG_NAMES = ['HE', 'BE'] as const;

export function isEndingTag(tag: string): boolean {
  const normalized = tag.trim().toUpperCase();
  return (ENDING_TAG_NAMES as ReadonlyArray<string>).includes(normalized);
}

export function filterEndingTags(tags: Array<string>, show: boolean): Array<string> {
  if (show) return tags;
  return tags.filter((tag) => !isEndingTag(tag));
}
