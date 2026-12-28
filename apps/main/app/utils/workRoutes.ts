import { ContentType } from '@moelian/contracts/common';

const resolveWorkSegment = (contentType: ContentType | 'Manga' | 'Novel'): 'manga' | 'novel' =>
  contentType === ContentType.Novel ? 'novel' : 'manga';

export const resolveWorkDetailPath = (
  contentType: ContentType | 'Manga' | 'Novel',
  workId: number,
): string => `/${resolveWorkSegment(contentType)}/${workId}`;

/** 优先直达指定章节阅读页，无章节 ID 时回退到作品详情页。 */
export const resolveChapterReadPath = (
  contentType: ContentType | 'Manga' | 'Novel',
  chapterId: number | null,
  fallbackWorkId: number,
): string => {
  const segment = resolveWorkSegment(contentType);
  return chapterId !== null ? `/${segment}/chapter/${chapterId}` : `/${segment}/${fallbackWorkId}`;
};
