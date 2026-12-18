import { ContentType, DAY_MS, formatSiteDate, formatSiteDateTime } from '@moelian/contracts/common';
import type {
  UserHistoryItem,
  UserReadingPosition,
  UserReadingProgressSummary,
  UserShelfItem,
  UserShelfWork,
} from '@moelian/contracts/user';

const MIN_MANGA_METER_PERCENT = 4;
const RELATIVE_DAY_CUTOFF = 30;
const TIME_SLICE_START = 11;
const TIME_SLICE_END = 16;

export type ShelfContentFilter = 'all' | ContentType;
export type ShelfTab = 'shelf' | 'history';

export interface HistoryDayGroup {
  dateKey: string;
  label: string;
  items: Array<UserHistoryItem>;
}

const parseSiteDateUtcMs = (dateKey: string): number => Date.parse(`${dateKey}T00:00:00Z`);

export const resolveShelfTabLocation = (
  tab: ShelfTab,
): string | { path: '/shelf'; query: { tab: 'history' } } =>
  tab === 'history' ? { path: '/shelf', query: { tab: 'history' } } : '/shelf';

const resolveWorkUnit = (contentType: ContentType): string =>
  contentType === ContentType.Manga ? '话' : '章';

const resolveWorkRoutePrefix = (contentType: ContentType): 'manga' | 'novel' =>
  contentType === ContentType.Manga ? 'manga' : 'novel';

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

export const isMatchingChapterPosition = <TKind extends UserReadingPosition['kind']>(
  progress: UserReadingProgressSummary | null,
  targetChapterId: number,
  kind: TKind,
): progress is UserReadingProgressSummary & {
  position: Extract<UserReadingPosition, { kind: TKind }>;
} =>
  Boolean(
    progress?.chapterAvailable &&
    progress.chapterId === targetChapterId &&
    progress.position.kind === kind,
  );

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
  work: Pick<UserShelfWork, 'contentType' | 'publishedChapterCount'>,
  progress: UserReadingProgressSummary,
): string => {
  const unit = resolveWorkUnit(work.contentType);
  const total = work.publishedChapterCount;
  if (!progress.chapterAvailable || progress.chapterIndex === null) {
    return `章节已更新/更新至${total}${unit}`;
  }
  return `看到${progress.chapterIndex}${unit}/更新至${total}${unit}`;
};

export const resolveHistoryMeterPercent = (progress: UserReadingProgressSummary): number => {
  if (!progress.chapterAvailable) return 0;
  if (progress.position.kind === 'manga') {
    if (progress.position.totalPages <= 0) return 0;
    return Math.min(
      100,
      Math.max(
        MIN_MANGA_METER_PERCENT,
        Math.round(((progress.position.pageIndex + 1) / progress.position.totalPages) * 100),
      ),
    );
  }
  return Math.min(100, Math.max(0, Math.round(progress.position.percentage * 100)));
};

export const formatHistoryReadTime = (iso: string): string =>
  formatSiteDateTime(iso, 'minute').slice(TIME_SLICE_START, TIME_SLICE_END);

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
    else if (diffDays > RELATIVE_DAY_CUTOFF) label = dateKey;
    return {
      dateKey,
      label,
      items: groupItems,
    };
  });
};
