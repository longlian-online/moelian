import { ContentType } from '@moelian/contracts/common';

export interface WorkRouteTarget {
  id: number;
  contentType: ContentType;
}

const resolveWorkSegment = (contentType: ContentType): 'manga' | 'novel' =>
  contentType === ContentType.Novel ? 'novel' : 'manga';

export const resolveWorkDetailPath = (work: WorkRouteTarget): string =>
  `/${resolveWorkSegment(work.contentType)}/${work.id}`;

/** 优先直达指定章节阅读页，无章节 ID 时回退到作品详情页。 */
export const resolveChapterReadPath = (work: WorkRouteTarget, chapterId: number | null): string => {
  const segment = resolveWorkSegment(work.contentType);
  return chapterId !== null ? `/${segment}/chapter/${chapterId}` : `/${segment}/${work.id}`;
};
