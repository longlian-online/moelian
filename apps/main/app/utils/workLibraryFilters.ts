import type { LocationQuery, LocationQueryRaw } from 'vue-router';

import { LengthType, PublicWorkSort, SerialStatus } from '@moelian/contracts/common';

export type LibraryContentKind = 'manga' | 'novel';

export interface WorkLibraryFilterState {
  sortType: PublicWorkSort;
  lengthType?: LengthType;
  serialStatus?: SerialStatus;
  tags: Array<string>;
  key: string;
  page: number;
}

export interface WorkLibraryQueryPatch {
  sortType?: PublicWorkSort;
  lengthType?: LengthType | null;
  serialStatus?: SerialStatus | null;
  tags?: Array<string>;
  key?: string | null;
  page?: number;
}

export const WORK_LENGTH_OPTIONS: Readonly<
  Record<LibraryContentKind, ReadonlyArray<{ value: LengthType; label: string; rangeHint: string }>>
> = {
  manga: [
    { value: LengthType.Short, label: '短篇', rangeHint: '<100页' },
    { value: LengthType.Medium, label: '中篇', rangeHint: '100–499页' },
    { value: LengthType.Long, label: '长篇', rangeHint: '≥500页' },
  ],
  novel: [
    { value: LengthType.Short, label: '短篇', rangeHint: '<3万字' },
    { value: LengthType.Medium, label: '中篇', rangeHint: '3–12万字' },
    { value: LengthType.Long, label: '长篇', rangeHint: '≥12万字' },
  ],
};

export const WORK_SERIAL_STATUS_OPTIONS: ReadonlyArray<{ value: SerialStatus; label: string }> = [
  { value: SerialStatus.Serializing, label: '连载中' },
  { value: SerialStatus.Completed, label: '已完结' },
];

export const WORK_LENGTH_LABELS: Readonly<Record<LengthType, string>> = {
  [LengthType.Short]: '短篇',
  [LengthType.Medium]: '中篇',
  [LengthType.Long]: '长篇',
};

export const WORK_SERIAL_STATUS_LABELS: Readonly<Record<SerialStatus, string>> = {
  [SerialStatus.Serializing]: '连载中',
  [SerialStatus.Completed]: '已完结',
};

const VALID_LENGTH_TYPES = new Set<string>(Object.values(LengthType));
const VALID_SERIAL_STATUSES = new Set<string>(Object.values(SerialStatus));
const POSITIVE_INT_RE = /^[1-9]\d*$/;

const firstQueryString = (value: LocationQuery[string] | undefined): string | undefined => {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    return value.find((item): item is string => typeof item === 'string');
  }
  return undefined;
};

const parseQueryTags = (value: LocationQuery[string] | undefined): Array<string> => {
  const raw = Array.isArray(value) ? value : [value];
  const seen = new Set<string>();
  const result: Array<string> = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (trimmed.length === 0 || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
};

const parseQueryPage = (value: LocationQuery[string] | undefined): number => {
  const raw = firstQueryString(value)?.trim();
  if (!raw || !POSITIVE_INT_RE.test(raw)) return 1;
  const parsed = Number.parseInt(raw, 10);
  return Number.isSafeInteger(parsed) && parsed >= 1 ? parsed : 1;
};

export const parseWorkLibraryQuery = (query: LocationQuery): WorkLibraryFilterState => {
  const rawSort = firstQueryString(query.sort);
  const rawLength = firstQueryString(query.length);
  const rawStatus = firstQueryString(query.status);
  const rawKey = firstQueryString(query.key) ?? '';

  return {
    sortType: rawSort === PublicWorkSort.PUBLISH ? PublicWorkSort.PUBLISH : PublicWorkSort.UPDATE,
    lengthType:
      rawLength !== undefined && VALID_LENGTH_TYPES.has(rawLength)
        ? (rawLength as LengthType)
        : undefined,
    serialStatus:
      rawStatus !== undefined && VALID_SERIAL_STATUSES.has(rawStatus)
        ? (rawStatus as SerialStatus)
        : undefined,
    tags: parseQueryTags(query.tags),
    key: rawKey,
    page: parseQueryPage(query.page),
  };
};

export const hasActiveWorkLibraryFilters = (state: WorkLibraryFilterState): boolean =>
  state.lengthType !== undefined ||
  state.serialStatus !== undefined ||
  state.tags.length > 0 ||
  state.key.trim().length > 0;

export const hasNonCanonicalWorkLibraryQuery = (state: WorkLibraryFilterState): boolean =>
  state.sortType !== PublicWorkSort.UPDATE || state.page > 1 || hasActiveWorkLibraryFilters(state);

/** 构造规范化书库查询参数；变更筛选或排序时自动重置页码回第 1 页。 */
export const buildWorkLibraryQuery = (
  currentQuery: LocationQuery,
  patch: WorkLibraryQueryPatch,
): LocationQueryRaw => {
  const current = parseWorkLibraryQuery(currentQuery);
  const nextSort = patch.sortType ?? current.sortType;
  const nextLength =
    patch.lengthType === undefined ? current.lengthType : (patch.lengthType ?? undefined);
  const nextStatus =
    patch.serialStatus === undefined ? current.serialStatus : (patch.serialStatus ?? undefined);
  const nextTags =
    patch.tags === undefined
      ? current.tags
      : [...new Set(patch.tags.map((tag) => tag.trim()).filter((tag) => tag.length > 0))];
  const nextKey = patch.key === undefined ? current.key : (patch.key ?? '');
  const trimmedKey = nextKey.trim();
  const isFilterOrSortMutation =
    patch.sortType !== undefined ||
    patch.lengthType !== undefined ||
    patch.serialStatus !== undefined ||
    patch.tags !== undefined ||
    patch.key !== undefined;
  const nextPage = patch.page ?? (isFilterOrSortMutation ? 1 : current.page);

  const nextQuery: LocationQueryRaw = { ...currentQuery };
  nextQuery.sort = nextSort === PublicWorkSort.PUBLISH ? PublicWorkSort.PUBLISH : undefined;
  nextQuery.length = nextLength;
  nextQuery.status = nextStatus;
  nextQuery.tags = nextTags.length > 0 ? nextTags : undefined;
  nextQuery.key = trimmedKey.length > 0 ? trimmedKey : undefined;
  nextQuery.page = nextPage > 1 ? String(nextPage) : undefined;
  return nextQuery;
};
