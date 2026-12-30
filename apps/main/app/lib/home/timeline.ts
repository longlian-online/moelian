import {
  ContentType,
  formatSiteDateTime,
  SITE_TIME_ZONE,
  siteDayStart,
} from '@moelian/contracts/common';
import type { PublicWorkTimelineDay } from '@moelian/contracts/public';

export const TIMELINE_DAYS_COUNT = 7;
export const TIMELINE_JUST_UPDATED_WINDOW_MS = 6 * 60 * 60 * 1000;

export interface VisibleTimelineDayEntry {
  day: PublicWorkTimelineDay;
  originalIndex: number;
}

/** 仅保留有更新的日期，并保留相对今天/昨天的原始下标用于标签与「刚刚更新」判定。 */
export const filterVisibleTimelineDays = (
  days: ReadonlyArray<PublicWorkTimelineDay>,
): Array<VisibleTimelineDayEntry> => {
  const visible: Array<VisibleTimelineDayEntry> = [];
  for (const [originalIndex, day] of days.entries()) {
    if (day.count > 0 && day.items.length > 0) {
      visible.push({ day, originalIndex });
    }
  }
  return visible;
};

const WEEKDAY_FORMATTER = new Intl.DateTimeFormat('en-US', {
  timeZone: SITE_TIME_ZONE,
  weekday: 'short',
});

const WEEKDAY_LABELS: Readonly<Record<string, string>> = {
  Sun: '周日',
  Mon: '周一',
  Tue: '周二',
  Wed: '周三',
  Thu: '周四',
  Fri: '周五',
  Sat: '周六',
};

export const formatTimelineDayLabel = (siteDate: string, index: number): string => {
  if (index === 0) return '今天';
  if (index === 1) return '昨天';
  const weekday = WEEKDAY_FORMATTER.format(siteDayStart(siteDate));
  return WEEKDAY_LABELS[weekday] ?? siteDate.slice(5);
};

export const formatTimelineShortDate = (siteDate: string): string => siteDate.slice(5);

export const formatTimelineTime = (isoDateTime: string): string => {
  try {
    return formatSiteDateTime(isoDateTime, 'minute').slice(11, 16);
  } catch {
    return '--:--';
  }
};

/** 统一格式化时间线更新章节文案：优先展示真实章节标题，空标题时回落序号。 */
export const formatTimelineUpdateText = (
  contentType: ContentType,
  sortOrder: number,
  rawTitle: string,
): string => {
  const trimmed = rawTitle.trim();
  const unit = contentType === ContentType.Novel ? '章' : '话';
  const label = trimmed.length > 0 ? trimmed : `第 ${sortOrder} ${unit}`;
  return `更新至 ${label}`;
};

export const isTimelineItemJustUpdated = (
  isoDateTime: string,
  dayIndex: number,
  nowMs = Date.now(),
): boolean => {
  if (dayIndex !== 0) return false;
  const updatedMs = Date.parse(isoDateTime);
  if (!Number.isFinite(updatedMs)) return false;
  const elapsed = nowMs - updatedMs;
  return elapsed >= -60_000 && elapsed <= TIMELINE_JUST_UPDATED_WINDOW_MS;
};
