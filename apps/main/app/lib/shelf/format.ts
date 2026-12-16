import { DAY_MS, formatSiteDate, formatSiteDateTime } from '@moelian/contracts/common';
import type {
  UserHistoryItem,
  UserReadingProgressSummary,
  UserShelfItem,
  UserShelfReadStatus,
  UserShelfWork,
} from '@moelian/contracts/user';

export type ShelfContentFilter = 'all' | 'Manga' | 'Novel';
export type ShelfSerialFilter = 'all' | UserShelfWork['serialStatus'];
export type ShelfReadFilter = 'all' | UserShelfReadStatus;

export interface HistoryDayGroup {
  dateKey: string;
  label: string;
  items: Array<UserHistoryItem>;
}

const parseSiteDateUtcMs = (dateKey: string): number => Date.parse(`${dateKey}T00:00:00Z`);

const resolveWorkUnit = (contentType: UserShelfWork['contentType']): string =>
  contentType === 'Manga' ? '话' : '章';

export const resolveWorkRoutePrefix = (
  contentType: UserShelfWork['contentType'],
): 'manga' | 'novel' => (contentType === 'Manga' ? 'manga' : 'novel');

export const resolveWorkDetailPath = (work: Pick<UserShelfWork, 'id' | 'contentType'>): string =>
  `/${resolveWorkRoutePrefix(work.contentType)}/${work.id}`;

export const resolveContinueReadPath = (
  work: Pick<UserShelfWork, 'id' | 'contentType'>,
  progress: UserReadingProgressSummary | null,
): string => {
  if (progress?.chapterAvailable && progress.chapterId !== null) {
    return `/${resolveWorkRoutePrefix(work.contentType)}/chapter/${progress.chapterId}`;
  }
  return resolveWorkDetailPath(work);
};

export const formatShelfProgressSubtext = (item: UserShelfItem): string => {
  const unit = resolveWorkUnit(item.work.contentType);
  const total = item.work.publishedChapterCount;
  if (!item.readingProgress) {
    return `共 ${total} ${unit}`;
  }
  if (item.readingProgress.chapterIndex !== null) {
    return `${item.readingProgress.chapterIndex}${unit} / ${total}${unit}`;
  }
  return `共 ${total} ${unit}`;
};

export const formatHistoryPositionText = (
  work: Pick<UserShelfWork, 'contentType'>,
  progress: UserReadingProgressSummary,
): string => {
  const unit = resolveWorkUnit(work.contentType);
  if (!progress.chapterAvailable || progress.chapterIndex === null) {
    return '章节已更新，请从目录继续';
  }
  if (progress.position.kind === 'manga') {
    const pageDisplay = progress.position.pageIndex + 1;
    return progress.position.totalPages > 0
      ? `第${progress.chapterIndex}${unit} · 第${pageDisplay}/${progress.position.totalPages}页`
      : `第${progress.chapterIndex}${unit} · 第${pageDisplay}页`;
  }
  return `第${progress.chapterIndex}${unit} · ${Math.round(progress.position.percentage * 100)}%`;
};

export const resolveHistoryMeterPercent = (progress: UserReadingProgressSummary): number => {
  if (!progress.chapterAvailable) return 0;
  if (progress.position.kind === 'manga') {
    if (progress.position.totalPages <= 0) return 0;
    return Math.min(
      100,
      Math.max(
        4,
        Math.round(((progress.position.pageIndex + 1) / progress.position.totalPages) * 100),
      ),
    );
  }
  return Math.min(100, Math.max(0, Math.round(progress.position.percentage * 100)));
};

export const formatHistoryReadTime = (iso: string): string =>
  formatSiteDateTime(iso, 'minute').slice(11, 16);

export const groupHistoryBySiteDay = (
  items: Array<UserHistoryItem>,
  now = new Date(),
): Array<HistoryDayGroup> => {
  const todayKey = formatSiteDate(now);
  const todayMs = parseSiteDateUtcMs(todayKey);
  const groupMap = new Map<string, Array<UserHistoryItem>>();

  for (const item of items) {
    const dateKey = formatSiteDate(item.readingProgress.lastReadAt);
    const list = groupMap.get(dateKey);
    if (list) {
      list.push(item);
    } else {
      groupMap.set(dateKey, [item]);
    }
  }

  return Array.from(groupMap.entries(), ([dateKey, groupItems]) => {
    const diffDays = Math.max(0, Math.round((todayMs - parseSiteDateUtcMs(dateKey)) / DAY_MS));
    let label = `${diffDays} 天前`;
    if (diffDays === 0) label = '今天';
    else if (diffDays === 1) label = '昨天';
    else if (diffDays === 2) label = '前天';
    else if (diffDays > 30) label = dateKey;
    return {
      dateKey,
      label,
      items: groupItems,
    };
  });
};
