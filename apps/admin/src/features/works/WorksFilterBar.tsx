import {
  Button,
  buttonVariants,
  Header,
  ListBox,
  SearchField,
  Select,
  Separator,
  Tooltip,
} from '@heroui/react';
import type { Key } from '@heroui/react';
import { Link } from '@tanstack/react-router';
import {
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
  LayoutGrid,
  List,
  Plus,
  RotateCcw,
  Sparkles,
  Vote,
} from 'lucide-react';
import { LayoutGroup } from 'motion/react';

import { MotionIndicator } from '@/components/motion/MotionIndicator';
import { StatusBadge } from '@/components/StatusBadge';
import { STUDIO_SELECT_VALUE_CLASS, studioSelectTriggerVariants } from '@/components/StudioSelect';
import { cn } from '@/lib/tv';
import { useDebouncedSearchValue } from '@/lib/ui-hooks';
import type { WorksViewMode } from '@/stores/ui.store';
import type { AdminTagAllItem } from '@moelian/contracts/admin';
import {
  ContentTypeSchema,
  LengthTypeSchema,
  PublishStatusSchema,
  SerialStatusSchema,
  SortOrder,
  splitClassificationTags,
} from '@moelian/contracts/common';

import {
  CONTENT_TYPE_OPTIONS,
  isWorkLibrarySortKey,
  LENGTH_TYPE_OPTIONS,
  PUBLISH_STATUS_OPTIONS,
  SERIAL_STATUS_OPTIONS,
  WORK_SORT_OPTIONS,
} from './work-display';
import type { EnumOption } from './work-display';
import {
  countActiveWorkFilters,
  DEFAULT_WORKS_ORDER,
  DEFAULT_WORKS_SORT,
  normalizeWorksSearch,
  WORK_SEARCH_MAX_LENGTH,
} from './work-search-params';
import type { WorksListSearch } from './work-search-params';

export interface WorksFilterBarProps {
  readonly search: WorksListSearch;
  readonly total: number | undefined;
  readonly tags: ReadonlyArray<AdminTagAllItem>;
  readonly tagsLoading: boolean;
  readonly viewMode: WorksViewMode;
  readonly onViewModeChange: (mode: WorksViewMode) => void;
  readonly onSearchChange: (
    next: WorksListSearch,
    options?: { readonly replace?: boolean },
  ) => void;
  readonly onClearFilters: () => void;
}

interface EnumFilterSelectProps<TValue extends string> {
  readonly ariaLabel: string;
  readonly className: string;
  readonly placeholder: string;
  readonly value: TValue | undefined;
  readonly options: ReadonlyArray<EnumOption<TValue>>;
  readonly parseKey: (key: Key | null) => TValue | undefined;
  readonly onSelect: (nextValue: TValue | undefined) => void;
}

const EnumFilterSelect = <TValue extends string>({
  ariaLabel,
  className,
  placeholder,
  value,
  options,
  parseKey,
  onSelect,
}: EnumFilterSelectProps<TValue>) => (
  <Select
    aria-label={ariaLabel}
    className={className}
    placeholder={placeholder}
    value={value ?? null}
    variant="secondary"
    onChange={(key) => onSelect(parseKey(key))}
    onClear={() => onSelect(undefined)}
  >
    <Select.Trigger className={studioSelectTriggerVariants({ size: 'sm' })}>
      <Select.Value className={STUDIO_SELECT_VALUE_CLASS} />
      <Select.ClearButton />
      <Select.Indicator />
    </Select.Trigger>
    <Select.Popover>
      <ListBox>
        {options.map((option) => (
          <ListBox.Item key={option.value} id={option.value} textValue={option.label}>
            {option.label}
            <ListBox.ItemIndicator />
          </ListBox.Item>
        ))}
      </ListBox>
    </Select.Popover>
  </Select>
);

const VIEW_MODE_TABS: ReadonlyArray<{
  readonly value: WorksViewMode;
  readonly label: string;
  readonly icon: typeof LayoutGrid;
}> = [
  { value: 'gallery', label: '封面画廊', icon: LayoutGrid },
  { value: 'table', label: '紧凑表', icon: List },
];

const SEARCH_DEBOUNCE_MS = 300;

const parseSelectedTagIds = (keys: Key | Array<Key> | null): Array<number> | undefined => {
  if (!Array.isArray(keys) || keys.length === 0) {
    return undefined;
  }
  const ids = keys.map((key) => Number(key)).filter((id) => Number.isInteger(id) && id > 0);
  return ids.length > 0 ? [...new Set(ids)] : undefined;
};

export const WorksFilterBar = ({
  search,
  total,
  tags,
  tagsLoading,
  viewMode,
  onViewModeChange,
  onSearchChange,
  onClearFilters,
}: WorksFilterBarProps) => {
  const [draftQ, setDraftQ] = useDebouncedSearchValue(
    search.q,
    (nextQ) => {
      onSearchChange(
        normalizeWorksSearch({
          ...search,
          q: nextQ,
          page: undefined,
        }),
        { replace: true },
      );
    },
    SEARCH_DEBOUNCE_MS,
  );

  const effectiveSort = search.sort ?? DEFAULT_WORKS_SORT;
  const effectiveOrder = search.order ?? DEFAULT_WORKS_ORDER;
  const activeFilterCount = countActiveWorkFilters(search);
  const { genreTags, endingTags } = splitClassificationTags(tags);
  const selectedTagKeys = (search.tagIds ?? []).map(String);

  const updateFilter = (patch: Partial<WorksListSearch>): void => {
    onSearchChange(
      normalizeWorksSearch({
        ...search,
        ...patch,
        q: draftQ.trim() || undefined,
        page: undefined,
      }),
    );
  };

  return (
    <div className="flex flex-col gap-2.5">
      <div
        className="
          flex flex-col gap-2.5
          @4xl:flex-row @4xl:items-center
        "
      >
        <SearchField
          aria-label="搜索作品"
          className="
            w-full
            @4xl:min-w-48 @4xl:flex-1
          "
          name="works-search"
          value={draftQ}
          variant="secondary"
          onChange={(value) => {
            setDraftQ(value);
            if (value === '' && search.q !== undefined) {
              onSearchChange(
                normalizeWorksSearch({
                  ...search,
                  q: undefined,
                  page: undefined,
                }),
                { replace: true },
              );
            }
          }}
        >
          <SearchField.Group className="h-8 min-h-8">
            <SearchField.SearchIcon />
            <SearchField.Input
              className="text-xs"
              maxLength={WORK_SEARCH_MAX_LENGTH}
              placeholder="搜索书名、作者、汉化组或数字 ID"
            />
            <SearchField.ClearButton />
          </SearchField.Group>
        </SearchField>

        <div
          className="
            grid grid-cols-2 gap-2
            sm:flex sm:flex-wrap sm:items-center
            @4xl:shrink-0 @4xl:flex-nowrap
          "
        >
          <EnumFilterSelect
            ariaLabel="按发布状态筛选"
            className="
              w-full
              sm:w-24
            "
            options={PUBLISH_STATUS_OPTIONS}
            parseKey={(key) => {
              const parsed = PublishStatusSchema.safeParse(key);
              return parsed.success ? parsed.data : undefined;
            }}
            placeholder="状态"
            value={search.status}
            onSelect={(status) => updateFilter({ status })}
          />

          <EnumFilterSelect
            ariaLabel="按作品类型筛选"
            className="
              w-full
              sm:w-24
            "
            options={CONTENT_TYPE_OPTIONS}
            parseKey={(key) => {
              const parsed = ContentTypeSchema.safeParse(key);
              return parsed.success ? parsed.data : undefined;
            }}
            placeholder="类型"
            value={search.contentType}
            onSelect={(contentType) => updateFilter({ contentType })}
          />

          <EnumFilterSelect
            ariaLabel="按篇幅筛选"
            className="
              w-full
              sm:w-24
            "
            options={LENGTH_TYPE_OPTIONS}
            parseKey={(key) => {
              const parsed = LengthTypeSchema.safeParse(key);
              return parsed.success ? parsed.data : undefined;
            }}
            placeholder="篇幅"
            value={search.lengthType}
            onSelect={(lengthType) => updateFilter({ lengthType })}
          />

          <EnumFilterSelect
            ariaLabel="按连载态筛选"
            className="
              w-full
              sm:w-26
            "
            options={SERIAL_STATUS_OPTIONS}
            parseKey={(key) => {
              const parsed = SerialStatusSchema.safeParse(key);
              return parsed.success ? parsed.data : undefined;
            }}
            placeholder="连载态"
            value={search.serialStatus}
            onSelect={(serialStatus) => updateFilter({ serialStatus })}
          />

          <Select
            aria-label="按标签筛选"
            className="
              col-span-2 w-full
              sm:w-34
            "
            isDisabled={tagsLoading || tags.length === 0}
            placeholder={tagsLoading ? '加载标签…' : '标签（多选）'}
            selectionMode="multiple"
            value={selectedTagKeys}
            variant="secondary"
            onChange={(keys) => updateFilter({ tagIds: parseSelectedTagIds(keys) })}
            onClear={() => updateFilter({ tagIds: undefined })}
          >
            <Select.Trigger className={studioSelectTriggerVariants({ size: 'sm' })}>
              <Select.Value className={STUDIO_SELECT_VALUE_CLASS}>
                {({ defaultChildren, isPlaceholder, state }) => {
                  if (isPlaceholder || state.selectedItems.length === 0) {
                    return defaultChildren;
                  }
                  if (state.selectedItems.length === 1) {
                    return state.selectedItems[0]?.textValue ?? defaultChildren;
                  }
                  return `已选 ${state.selectedItems.length} 个标签`;
                }}
              </Select.Value>
              <Select.ClearButton />
              <Select.Indicator />
            </Select.Trigger>
            <Select.Popover className="max-h-72 overflow-y-auto">
              <ListBox selectionMode="multiple">
                {genreTags.length > 0 ? (
                  <ListBox.Section>
                    <Header>题材标签</Header>
                    {genreTags.map((tag) => (
                      <ListBox.Item key={tag.id} id={String(tag.id)} textValue={tag.name}>
                        {tag.name}
                        <ListBox.ItemIndicator />
                      </ListBox.Item>
                    ))}
                  </ListBox.Section>
                ) : null}
                {genreTags.length > 0 && endingTags.length > 0 ? <Separator /> : null}
                {endingTags.length > 0 ? (
                  <ListBox.Section>
                    <Header>结局标签</Header>
                    {endingTags.map((tag) => (
                      <ListBox.Item key={tag.id} id={String(tag.id)} textValue={tag.name}>
                        {tag.name}
                        <ListBox.ItemIndicator />
                      </ListBox.Item>
                    ))}
                  </ListBox.Section>
                ) : null}
              </ListBox>
            </Select.Popover>
          </Select>

          <Link className={buttonVariants({ size: 'sm', variant: 'primary' })} to="/works/new">
            <Plus aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
            新建作品
          </Link>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            aria-pressed={search.hasReadyDraft === true}
            className="whitespace-nowrap"
            size="sm"
            type="button"
            variant={search.hasReadyDraft === true ? 'primary' : 'secondary'}
            onPress={() =>
              updateFilter({
                hasReadyDraft: search.hasReadyDraft === true ? undefined : true,
              })
            }
          >
            <Sparkles aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
            有待发草稿
          </Button>

          <Button
            aria-pressed={search.hasClassification === true}
            className="whitespace-nowrap"
            size="sm"
            type="button"
            variant={search.hasClassification === true ? 'primary' : 'secondary'}
            onPress={() =>
              updateFilter({
                hasClassification: search.hasClassification === true ? undefined : true,
              })
            }
          >
            <Vote aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
            有读者投票
          </Button>

          {activeFilterCount > 0 ? (
            <Button
              className="whitespace-nowrap"
              size="sm"
              type="button"
              variant="tertiary"
              onPress={onClearFilters}
            >
              <RotateCcw aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
              清空筛选（{activeFilterCount}）
            </Button>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge
            className="min-w-14 justify-center whitespace-nowrap tabular-nums"
            tone="neutral"
          >
            {total === undefined ? '—' : `共 ${total} 部`}
          </StatusBadge>

          <div className="flex items-center gap-1.5">
            <Select
              aria-label="排序字段"
              className="w-30"
              value={effectiveSort}
              variant="secondary"
              onChange={(key) => {
                if (typeof key === 'string' && isWorkLibrarySortKey(key)) {
                  updateFilter({ sort: key });
                }
              }}
            >
              <Select.Trigger className={studioSelectTriggerVariants({ size: 'sm' })}>
                <Select.Value className={STUDIO_SELECT_VALUE_CLASS} />
                <Select.Indicator />
              </Select.Trigger>
              <Select.Popover>
                <ListBox>
                  {WORK_SORT_OPTIONS.map((option) => (
                    <ListBox.Item key={option.value} id={option.value} textValue={option.label}>
                      {option.label}
                      <ListBox.ItemIndicator />
                    </ListBox.Item>
                  ))}
                </ListBox>
              </Select.Popover>
            </Select>

            <Tooltip delay={150}>
              <Button
                aria-label="切换升降序"
                isIconOnly
                size="sm"
                type="button"
                variant="secondary"
                onPress={() =>
                  updateFilter({
                    sort: effectiveSort,
                    order: effectiveOrder === SortOrder.desc ? SortOrder.asc : SortOrder.desc,
                  })
                }
              >
                {effectiveOrder === SortOrder.desc ? (
                  <ArrowDownWideNarrow aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                ) : (
                  <ArrowUpNarrowWide aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                )}
              </Button>
              <Tooltip.Content showArrow>
                <Tooltip.Arrow />
                <p className="text-xs">
                  当前：{effectiveOrder === SortOrder.desc ? '降序' : '升序'}（点击切换）
                </p>
              </Tooltip.Content>
            </Tooltip>
          </div>

          <LayoutGroup id="works-view-mode">
            <div
              aria-label="书库视图切换"
              className="
                inline-flex h-8 items-center rounded-xl border border-border/75 bg-surface-secondary
                p-0.5
              "
              role="tablist"
            >
              {VIEW_MODE_TABS.map((tab) => {
                const Icon = tab.icon;
                const active = viewMode === tab.value;
                return (
                  <button
                    key={tab.value}
                    aria-selected={active}
                    className={cn(
                      `
                        relative inline-flex h-full items-center gap-1.5 rounded-lg px-2.5 text-xs
                        font-medium whitespace-nowrap transition-colors
                        focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none
                      `,
                      active
                        ? 'text-foreground'
                        : `
                          text-muted
                          hover:text-foreground
                        `,
                    )}
                    role="tab"
                    type="button"
                    onClick={() => onViewModeChange(tab.value)}
                  >
                    {active ? (
                      <MotionIndicator
                        className="absolute inset-0 rounded-lg bg-surface shadow-xs"
                        layoutId="works-view-mode-pill"
                      />
                    ) : null}
                    <span className="relative z-10 inline-flex items-center gap-1.5">
                      <Icon aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                      {tab.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </LayoutGroup>
        </div>
      </div>
    </div>
  );
};
