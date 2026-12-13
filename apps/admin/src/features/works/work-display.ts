import type { z } from 'zod';

import type { StatusBadgeTone } from '@/components/StatusBadge';
import {
  AdminWorkSortKey,
  AdminWorkSortKeySchema,
  ContentType,
  ContentTypeSchema,
  LengthType,
  LengthTypeSchema,
  PublishStatus,
  PublishStatusSchema,
  SerialStatus,
  SerialStatusSchema,
} from '@moelian/contracts/common';

export const WorkLibrarySortKeySchema = AdminWorkSortKeySchema.exclude([AdminWorkSortKey.bound]);
export type WorkLibrarySortKey = z.infer<typeof WorkLibrarySortKeySchema>;

export interface PublishStatusMeta {
  readonly label: string;
  readonly tone: StatusBadgeTone;
}

export interface EnumOption<TValue extends string> {
  readonly value: TValue;
  readonly label: string;
}

export type WorkSortOption = EnumOption<WorkLibrarySortKey>;

export const CONTENT_TYPE_LABELS: Readonly<Record<ContentType, string>> = {
  [ContentType.Manga]: '漫画',
  [ContentType.Novel]: '小说',
};

export const CONTENT_TYPE_BADGE_CLASSES: Readonly<Record<ContentType, string>> = {
  [ContentType.Manga]: 'border-badge-manga-border bg-badge-manga-bg text-badge-manga-fg',
  [ContentType.Novel]: 'border-badge-novel-border bg-badge-novel-bg text-badge-novel-fg',
};

export const LENGTH_TYPE_LABELS: Readonly<Record<LengthType, string>> = {
  [LengthType.Short]: '短篇',
  [LengthType.Medium]: '中篇',
  [LengthType.Long]: '长篇',
};

export const SERIAL_STATUS_LABELS: Readonly<Record<SerialStatus, string>> = {
  [SerialStatus.Serializing]: '连载中',
  [SerialStatus.Completed]: '已完结',
};

export const SERIAL_STATUS_BADGE_CLASSES: Readonly<Record<SerialStatus, string>> = {
  [SerialStatus.Serializing]:
    'border-badge-serializing-border bg-badge-serializing-bg text-badge-serializing-fg',
  [SerialStatus.Completed]:
    'border-badge-completed-border bg-badge-completed-bg text-badge-completed-fg',
};

export const PUBLISH_STATUS_META: Readonly<Record<PublishStatus, PublishStatusMeta>> = {
  [PublishStatus.Draft]: { label: '草稿', tone: 'warning' },
  [PublishStatus.Published]: { label: '已发布', tone: 'success' },
};

const WORK_SORT_LABELS: Readonly<Record<WorkLibrarySortKey, string>> = {
  [AdminWorkSortKey.createdAt]: '创建时间',
  [AdminWorkSortKey.lastChapterPublishedAt]: '最近发章',
  [AdminWorkSortKey.updatedAt]: '最近更新',
  [AdminWorkSortKey.title]: '书名',
  [AdminWorkSortKey.viewCount]: '详情阅读',
  [AdminWorkSortKey.chapterViewCount]: '章节阅读',
};

export const CONTENT_TYPE_OPTIONS: ReadonlyArray<EnumOption<ContentType>> =
  ContentTypeSchema.options.map((value) => ({
    value,
    label: CONTENT_TYPE_LABELS[value],
  }));

export const LENGTH_TYPE_OPTIONS: ReadonlyArray<EnumOption<LengthType>> =
  LengthTypeSchema.options.map((value) => ({
    value,
    label: LENGTH_TYPE_LABELS[value],
  }));

export const PUBLISH_STATUS_OPTIONS: ReadonlyArray<EnumOption<PublishStatus>> =
  PublishStatusSchema.options.map((value) => ({
    value,
    label: PUBLISH_STATUS_META[value].label,
  }));

export const SERIAL_STATUS_OPTIONS: ReadonlyArray<EnumOption<SerialStatus>> =
  SerialStatusSchema.options.map((value) => ({
    value,
    label: SERIAL_STATUS_LABELS[value],
  }));

export const WORK_SORT_OPTIONS: ReadonlyArray<WorkSortOption> =
  WorkLibrarySortKeySchema.options.map((value) => ({
    value,
    label: WORK_SORT_LABELS[value],
  }));

export const isWorkLibrarySortKey = (value: string): value is WorkLibrarySortKey =>
  WorkLibrarySortKeySchema.safeParse(value).success;

const TRAILING_SLASH_RE = /\/+$/;

const BILLION_THRESHOLD = 999_950_000;
const MILLION_THRESHOLD = 999_500;
const HUNDRED_K_THRESHOLD = 99_950;
const TEN_K_THRESHOLD = 9_995;
const THOUSAND_THRESHOLD = 1_000;

// 沿用 Umami 进位门槛，提前半个舍入单位在进位时切到下一档。
export const formatWorkCount = (value: number): string => {
  const count = Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
  if (count >= BILLION_THRESHOLD) {
    return `${(count / 1_000_000_000).toFixed(1)}b`;
  }
  if (count >= MILLION_THRESHOLD) {
    return `${(count / 1_000_000).toFixed(1)}m`;
  }
  if (count >= HUNDRED_K_THRESHOLD) {
    return `${(count / 1_000).toFixed(0)}k`;
  }
  if (count >= TEN_K_THRESHOLD) {
    return `${(count / 1_000).toFixed(1)}k`;
  }
  if (count >= THOUSAND_THRESHOLD) {
    return `${(count / 1_000).toFixed(2)}k`;
  }
  return String(count);
};

export const buildMainSiteWorkUrl = (
  mainSiteUrl: string,
  contentType: ContentType,
  workId: number,
): string => {
  const baseUrl = mainSiteUrl.trim().replace(TRAILING_SLASH_RE, '');
  const segment = contentType === ContentType.Manga ? 'manga' : 'novel';
  return `${baseUrl}/${segment}/${workId}`;
};
