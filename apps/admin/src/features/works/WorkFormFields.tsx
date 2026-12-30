import {
  Button,
  Description,
  FieldError,
  Input,
  Label,
  Radio,
  RadioGroup,
  SearchField,
  Skeleton,
  TextArea,
  TextField,
} from '@heroui/react';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, Lock, RotateCw, Tags, X } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';

import { StatusBadge } from '@/components/StatusBadge';
import { useContextCopy } from '@/hooks/useContextCopy';
import { orpc } from '@/lib/orpc/client';
import { cn } from '@/lib/tv';
import {
  ContentTypeSchema,
  LengthTypeSchema,
  SerialStatusSchema,
  splitClassificationTags,
} from '@moelian/contracts/common';

import type { WorkFormApi } from './hooks/useWorkForm';
import { CONTENT_TYPE_OPTIONS, LENGTH_TYPE_OPTIONS, SERIAL_STATUS_OPTIONS } from './work-display';
import type { EnumOption } from './work-display';
import {
  resolveFirstFormError,
  WORK_AUTHOR_MAX_LENGTH,
  WORK_DESCRIPTION_MAX_LENGTH,
  WORK_GROUP_MAX_LENGTH,
  WORK_TITLE_MAX_LENGTH,
} from './work-form.schema';
import type { WorkFormValues } from './work-form.schema';

const TAG_PILL_BASE_CLASS = `
  inline-flex studio-press items-center rounded-full border px-3 py-1.5 text-xs font-medium
  whitespace-nowrap transition-colors
  focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none
  disabled:opacity-50
`;
const TAG_LOAD_ERROR_CLASS = `
  flex flex-wrap items-center justify-between gap-2 rounded-xl border border-danger/25
  bg-danger-soft/20 px-3 py-2.5 text-xs text-danger
`;
const ENDING_PILL_SELECTED_CLASS = 'border-accent bg-accent text-accent-foreground shadow-xs';
const ENDING_PILL_IDLE_CLASS = `
  border-border/80 bg-surface text-foreground
  hover:border-accent/50
`;
const GENRE_PILL_SELECTED_CLASS = 'border-accent/40 bg-accent-soft text-accent-soft-foreground';
const GENRE_PILL_IDLE_CLASS = `
  border-border/80 bg-surface text-foreground
  hover:border-accent/40
`;
const GENRE_SEARCH_CLASS = `
  w-full
  sm:w-52
`;

export interface WorkFormFieldsProps {
  form: WorkFormApi;
  isSubmitting: boolean;
  contentTypeLocked?: boolean;
  contentTypeLockedHint?: string;
  titleServerError?: string | null;
  onClearServerError?: () => void;
  onFieldManualChange?: (field: keyof WorkFormValues) => void;
}

interface EnumRadioGroupFieldProps<TValue extends string> {
  label: string;
  name: string;
  value: TValue;
  options: ReadonlyArray<EnumOption<TValue>>;
  isDisabled: boolean;
  errorText: string | null;
  description?: ReactNode;
  parseValue: (raw: string) => TValue | null;
  onSelect: (nextValue: TValue) => void;
}

const EnumRadioGroupField = <TValue extends string>({
  label,
  name,
  value,
  options,
  isDisabled,
  errorText,
  description,
  parseValue,
  onSelect,
}: EnumRadioGroupFieldProps<TValue>) => (
  <RadioGroup
    className="flex flex-col gap-1.5"
    isDisabled={isDisabled}
    isInvalid={errorText !== null}
    name={name}
    orientation="horizontal"
    value={value}
    variant="secondary"
    onChange={(nextValue) => {
      const parsed = parseValue(nextValue);
      if (parsed !== null) {
        onSelect(parsed);
      }
    }}
  >
    <Label>{label}</Label>
    <div className="flex flex-wrap gap-x-3.5 gap-y-2 pt-0.5">
      {options.map((option) => (
        <Radio key={option.value} className="whitespace-nowrap" value={option.value}>
          <Radio.Content>
            <Radio.Control className="border border-border">
              <Radio.Indicator />
            </Radio.Control>
            {option.label}
          </Radio.Content>
        </Radio>
      ))}
    </div>
    {description}
    {errorText !== null ? <FieldError>{errorText}</FieldError> : null}
  </RadioGroup>
);

export const WorkFormFields = ({
  form,
  isSubmitting,
  contentTypeLocked = false,
  contentTypeLockedHint = '已有章节时不可切换作品类型',
  titleServerError = null,
  onClearServerError,
  onFieldManualChange,
}: WorkFormFieldsProps) => {
  const { createContextCopyHandler } = useContextCopy();
  const [genreQuery, setGenreQuery] = useState('');
  const [tagsExpanded, setTagsExpanded] = useState(false);

  const tagsQuery = useQuery(orpc.admin.tags.listAll.queryOptions());
  const allTags = tagsQuery.data ?? [];
  const tagsLoading = tagsQuery.isPending;
  const tagsLoadError = tagsQuery.isError;
  const { genreTags, endingTags } = splitClassificationTags(allTags);

  const normalizedGenreQuery = genreQuery.trim().toLowerCase();
  const visibleGenreTags =
    normalizedGenreQuery.length > 0
      ? genreTags.filter((tag) => tag.name.toLowerCase().includes(normalizedGenreQuery))
      : genreTags;

  return (
    <div className="flex flex-col gap-6">
      <div
        className="
          grid grid-cols-1 gap-5
          sm:grid-cols-[minmax(0,1fr)_minmax(0,1.45fr)_minmax(0,1fr)]
        "
      >
        <form.Field name="contentType">
          {(field) => (
            <EnumRadioGroupField
              description={
                contentTypeLocked ? (
                  <Description className="inline-flex items-center gap-1 whitespace-nowrap">
                    <Lock aria-hidden="true" className="size-3 shrink-0" strokeWidth={1.75} />
                    <span>{contentTypeLockedHint}</span>
                  </Description>
                ) : null
              }
              errorText={resolveFirstFormError(field.state.meta.errors)}
              isDisabled={isSubmitting || contentTypeLocked}
              label="作品类型"
              name="work-content-type"
              options={CONTENT_TYPE_OPTIONS}
              parseValue={(raw) => {
                const parsed = ContentTypeSchema.safeParse(raw);
                return parsed.success ? parsed.data : null;
              }}
              value={field.state.value}
              onSelect={(nextValue) => {
                field.handleChange(nextValue);
                onFieldManualChange?.('contentType');
                onClearServerError?.();
              }}
            />
          )}
        </form.Field>

        <form.Field name="lengthType">
          {(field) => (
            <EnumRadioGroupField
              errorText={resolveFirstFormError(field.state.meta.errors)}
              isDisabled={isSubmitting}
              label="篇幅"
              name="work-length-type"
              options={LENGTH_TYPE_OPTIONS}
              parseValue={(raw) => {
                const parsed = LengthTypeSchema.safeParse(raw);
                return parsed.success ? parsed.data : null;
              }}
              value={field.state.value}
              onSelect={(nextValue) => {
                field.handleChange(nextValue);
                onFieldManualChange?.('lengthType');
                onClearServerError?.();
              }}
            />
          )}
        </form.Field>

        <form.Field name="serialStatus">
          {(field) => (
            <EnumRadioGroupField
              errorText={resolveFirstFormError(field.state.meta.errors)}
              isDisabled={isSubmitting}
              label="连载态"
              name="work-serial-status"
              options={SERIAL_STATUS_OPTIONS}
              parseValue={(raw) => {
                const parsed = SerialStatusSchema.safeParse(raw);
                return parsed.success ? parsed.data : null;
              }}
              value={field.state.value}
              onSelect={(nextValue) => {
                field.handleChange(nextValue);
                onFieldManualChange?.('serialStatus');
                onClearServerError?.();
              }}
            />
          )}
        </form.Field>
      </div>

      <div
        className="
          grid grid-cols-1 gap-4
          sm:grid-cols-2
        "
      >
        <form.Field name="title">
          {(field) => {
            const errorText = titleServerError ?? resolveFirstFormError(field.state.meta.errors);
            return (
              <TextField
                className="sm:col-span-2"
                fullWidth
                isDisabled={isSubmitting}
                isInvalid={errorText !== null}
                isRequired
                name="work-title"
                value={field.state.value}
                onChange={(value) => {
                  field.handleChange(value);
                  onFieldManualChange?.('title');
                  onClearServerError?.();
                }}
              >
                <Label>书名</Label>
                <Input
                  maxLength={WORK_TITLE_MAX_LENGTH}
                  placeholder={`输入作品书名（最多 ${WORK_TITLE_MAX_LENGTH} 字）`}
                  variant="secondary"
                  onContextMenu={createContextCopyHandler(field.state.value, '作品标题')}
                />
                {errorText !== null ? <FieldError>{errorText}</FieldError> : null}
              </TextField>
            );
          }}
        </form.Field>

        <form.Field name="author">
          {(field) => {
            const errorText = resolveFirstFormError(field.state.meta.errors);
            return (
              <TextField
                fullWidth
                isDisabled={isSubmitting}
                isInvalid={errorText !== null}
                isRequired
                name="work-author"
                value={field.state.value}
                onChange={(value) => {
                  field.handleChange(value);
                  onFieldManualChange?.('author');
                  onClearServerError?.();
                }}
              >
                <Label>作者</Label>
                <Input
                  maxLength={WORK_AUTHOR_MAX_LENGTH}
                  placeholder={`输入作者名（最多 ${WORK_AUTHOR_MAX_LENGTH} 字）`}
                  variant="secondary"
                  onContextMenu={createContextCopyHandler(field.state.value, '作者')}
                />
                {errorText !== null ? <FieldError>{errorText}</FieldError> : null}
              </TextField>
            );
          }}
        </form.Field>

        <form.Field name="group">
          {(field) => {
            const errorText = resolveFirstFormError(field.state.meta.errors);
            return (
              <TextField
                fullWidth
                isDisabled={isSubmitting}
                isInvalid={errorText !== null}
                name="work-group"
                value={field.state.value}
                onChange={(value) => {
                  field.handleChange(value);
                  onFieldManualChange?.('group');
                  onClearServerError?.();
                }}
              >
                <Label>汉化组（可选）</Label>
                <Input
                  maxLength={WORK_GROUP_MAX_LENGTH}
                  placeholder={`选填，留空自动清空（最多 ${WORK_GROUP_MAX_LENGTH} 字）`}
                  variant="secondary"
                  onContextMenu={createContextCopyHandler(field.state.value, '汉化组')}
                />
                {errorText !== null ? <FieldError>{errorText}</FieldError> : null}
              </TextField>
            );
          }}
        </form.Field>
      </div>

      <form.Field name="description">
        {(field) => {
          const errorText = resolveFirstFormError(field.state.meta.errors);
          return (
            <TextField
              fullWidth
              isDisabled={isSubmitting}
              isInvalid={errorText !== null}
              name="work-description"
              value={field.state.value}
              onChange={(value) => {
                field.handleChange(value);
                onFieldManualChange?.('description');
                onClearServerError?.();
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <Label>简介（可选）</Label>
                <span className="text-xs text-muted tabular-nums">
                  {field.state.value.length} / {WORK_DESCRIPTION_MAX_LENGTH}
                </span>
              </div>
              <TextArea
                fullWidth
                maxLength={WORK_DESCRIPTION_MAX_LENGTH}
                placeholder="选填，可留空直接建档"
                rows={4}
                variant="secondary"
                onContextMenu={createContextCopyHandler(field.state.value, '简介')}
              />
              {errorText !== null ? <FieldError>{errorText}</FieldError> : null}
            </TextField>
          );
        }}
      </form.Field>

      <form.Subscribe
        selector={(state) => ({
          endingTagId: state.values.endingTagId,
          genreCount: state.values.genreTagIds.length,
          genreErrorText: resolveFirstFormError(state.fieldMeta.genreTagIds?.errors ?? []),
        })}
      >
        {({ endingTagId, genreCount, genreErrorText }) => {
          const selectedEnding =
            endingTagId !== null ? endingTags.find((tag) => tag.id === endingTagId) : undefined;
          const hasTagSelection = endingTagId !== null || genreCount > 0;
          const isTagsBodyVisible = !tagsLoadError && tagsExpanded;

          return (
            <div className="rounded-2xl border border-separator bg-surface-secondary/35">
              <button
                aria-expanded={isTagsBodyVisible}
                className="
                  flex w-full items-center justify-between gap-3 rounded-2xl px-4 py-3 text-left
                  transition-colors
                  hover:bg-surface-secondary/60
                  focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none
                  disabled:cursor-default
                  disabled:hover:bg-transparent
                "
                disabled={tagsLoadError}
                type="button"
                onClick={() => setTagsExpanded((prev) => !prev)}
              >
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <Tags
                    aria-hidden="true"
                    className="size-4 shrink-0 text-muted"
                    strokeWidth={1.75}
                  />
                  <span className="text-sm font-medium text-foreground">作品标签</span>
                  {hasTagSelection ? (
                    <>
                      {selectedEnding !== undefined ? (
                        <StatusBadge className="whitespace-nowrap" tone="accent">
                          结局：{selectedEnding.name}
                        </StatusBadge>
                      ) : endingTagId !== null ? (
                        <StatusBadge className="whitespace-nowrap" tone="accent">
                          {tagsLoading ? '标签加载中…' : '已选结局'}
                        </StatusBadge>
                      ) : null}
                      {genreCount > 0 ? (
                        <StatusBadge className="whitespace-nowrap tabular-nums" tone="neutral">
                          题材 {genreCount} 个
                        </StatusBadge>
                      ) : null}
                    </>
                  ) : !tagsLoadError ? (
                    <span className="text-xs text-muted">未设定</span>
                  ) : null}
                  {tagsLoadError ? (
                    <StatusBadge className="whitespace-nowrap" tone="danger">
                      加载失败
                    </StatusBadge>
                  ) : null}
                  {genreErrorText !== null ? (
                    <StatusBadge className="whitespace-nowrap" tone="danger">
                      请检查标签
                    </StatusBadge>
                  ) : null}
                </div>
                {!tagsLoadError ? (
                  <span className="inline-flex shrink-0 items-center gap-1 text-xs text-muted">
                    <span>{isTagsBodyVisible ? '收起' : '展开'}</span>
                    <ChevronDown
                      aria-hidden="true"
                      className={cn(
                        'size-4 transition-transform duration-state',
                        isTagsBodyVisible && 'rotate-180',
                      )}
                      strokeWidth={1.75}
                    />
                  </span>
                ) : null}
              </button>

              {tagsLoadError ? (
                <div className="border-t border-separator/70 p-4">
                  <div className={TAG_LOAD_ERROR_CLASS}>
                    <span>标签列表加载失败，暂无法选择或调整标签</span>
                    <Button
                      size="sm"
                      type="button"
                      variant="secondary"
                      onPress={() => {
                        setTagsExpanded(true);
                        void tagsQuery.refetch();
                      }}
                    >
                      <RotateCw aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                      重试加载
                    </Button>
                  </div>
                </div>
              ) : isTagsBodyVisible ? (
                <div className="flex flex-col gap-5 border-t border-separator/70 p-4">
                  <form.Field name="endingTagId">
                    {(field) => (
                      <div className="flex flex-col gap-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-medium text-foreground">结局标签</span>
                            <StatusBadge className="whitespace-nowrap" tone="accent">
                              单选互斥
                            </StatusBadge>
                          </div>
                          <Button
                            isDisabled={isSubmitting || field.state.value === null}
                            size="sm"
                            type="button"
                            variant="tertiary"
                            onPress={() => {
                              field.handleChange(null);
                              onFieldManualChange?.('endingTagId');
                              onClearServerError?.();
                            }}
                          >
                            <X aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                            不设定
                          </Button>
                        </div>

                        {tagsLoading ? (
                          <div className="flex flex-wrap gap-2">
                            <Skeleton className="h-8 w-16 rounded-full" />
                            <Skeleton className="h-8 w-16 rounded-full" />
                          </div>
                        ) : endingTags.length === 0 ? (
                          <p className="text-xs text-muted">暂无结局标签，可前往标签页创建</p>
                        ) : (
                          <fieldset
                            aria-label="结局标签"
                            className="flex flex-wrap gap-2 border-0 p-0"
                          >
                            {endingTags.map((tag) => {
                              const selected = field.state.value === tag.id;
                              return (
                                <button
                                  key={tag.id}
                                  aria-pressed={selected}
                                  className={cn(
                                    TAG_PILL_BASE_CLASS,
                                    selected ? ENDING_PILL_SELECTED_CLASS : ENDING_PILL_IDLE_CLASS,
                                  )}
                                  disabled={isSubmitting}
                                  type="button"
                                  onClick={() => {
                                    field.handleChange(selected ? null : tag.id);
                                    onFieldManualChange?.('endingTagId');
                                    onClearServerError?.();
                                  }}
                                >
                                  {tag.name}
                                </button>
                              );
                            })}
                          </fieldset>
                        )}
                      </div>
                    )}
                  </form.Field>

                  <form.Field name="genreTagIds">
                    {(field) => {
                      const selectedSet = new Set(field.state.value);
                      const errorText = resolveFirstFormError(field.state.meta.errors);
                      return (
                        <div className="flex flex-col gap-2.5 border-t border-separator/70 pt-4">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-medium text-foreground">题材标签</span>
                              <StatusBadge
                                className="whitespace-nowrap tabular-nums"
                                tone="neutral"
                              >
                                已选 {field.state.value.length} 个
                              </StatusBadge>
                            </div>

                            {genreTags.length > 0 ? (
                              <SearchField
                                aria-label="筛选题材标签"
                                className={GENRE_SEARCH_CLASS}
                                name="work-genre-filter"
                                value={genreQuery}
                                variant="secondary"
                                onChange={setGenreQuery}
                              >
                                <SearchField.Group className="h-8 min-h-8">
                                  <SearchField.SearchIcon />
                                  <SearchField.Input className="text-xs" placeholder="搜索题材…" />
                                  <SearchField.ClearButton />
                                </SearchField.Group>
                              </SearchField>
                            ) : null}
                          </div>

                          {tagsLoading ? (
                            <div className="flex flex-wrap gap-2">
                              <Skeleton className="h-8 w-20 rounded-full" />
                              <Skeleton className="h-8 w-24 rounded-full" />
                              <Skeleton className="h-8 w-16 rounded-full" />
                            </div>
                          ) : visibleGenreTags.length === 0 ? (
                            <p className="text-xs text-muted">
                              {genreTags.length === 0
                                ? '暂无题材标签，可前往标签页创建'
                                : '没有匹配的题材标签'}
                            </p>
                          ) : (
                            <fieldset
                              aria-label="题材标签"
                              className="flex flex-wrap gap-2 border-0 p-0"
                            >
                              {visibleGenreTags.map((tag) => {
                                const selected = selectedSet.has(tag.id);
                                return (
                                  <button
                                    key={tag.id}
                                    aria-pressed={selected}
                                    className={cn(
                                      TAG_PILL_BASE_CLASS,
                                      selected ? GENRE_PILL_SELECTED_CLASS : GENRE_PILL_IDLE_CLASS,
                                    )}
                                    disabled={isSubmitting}
                                    type="button"
                                    onClick={() => {
                                      const nextIds = selected
                                        ? field.state.value.filter((id) => id !== tag.id)
                                        : [...field.state.value, tag.id];
                                      field.handleChange(nextIds);
                                      onFieldManualChange?.('genreTagIds');
                                      onClearServerError?.();
                                    }}
                                  >
                                    {tag.name}
                                  </button>
                                );
                              })}
                            </fieldset>
                          )}

                          {errorText !== null ? (
                            <p className="text-xs text-danger" role="alert">
                              {errorText}
                            </p>
                          ) : null}
                        </div>
                      );
                    }}
                  </form.Field>
                </div>
              ) : genreErrorText !== null ? (
                <p
                  className="border-t border-separator/70 px-4 py-2.5 text-xs text-danger"
                  role="alert"
                >
                  {genreErrorText}
                </p>
              ) : null}
            </div>
          );
        }}
      </form.Subscribe>
    </div>
  );
};
