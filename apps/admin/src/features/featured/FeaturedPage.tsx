import {
  Avatar,
  Button,
  Card,
  Input,
  ListBox,
  Select,
  Skeleton,
  Spinner,
  TextField,
  toast,
} from '@heroui/react';
import { safe } from '@orpc/client';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { GripVertical, Plus, RotateCcw, Save, Search, Star, Trash2 } from 'lucide-react';
import { useState } from 'react';

import { SortableProvider, useSortableItem } from '@/components/dnd/SortableProvider';
import { EmptyState } from '@/components/EmptyState';
import { ErrorState } from '@/components/ErrorState';
import { StatusBadge } from '@/components/StatusBadge';
import { STUDIO_SELECT_VALUE_CLASS, studioSelectTriggerVariants } from '@/components/studio-select';
import { WorkCover } from '@/components/WorkCover';
import { WorkspaceShell } from '@/components/WorkspaceShell';
import { resolveAdminAvatarInitial } from '@/features/auth/admin-avatar';
import { useDebouncedSearchValue } from '@/hooks/useDebouncedSearchValue';
import { useDirtyLeaveBlocker } from '@/hooks/useDirtyLeaveBlocker';
import { isSessionInvalidatedError, orpc, orpcClient } from '@/lib/orpc/client';
import { resolveOrpcErrorMessage } from '@/lib/orpc/error';
import { cn } from '@/lib/tv';
import type {
  AdminFeaturedUpdateBody,
  AdminListItem,
  AdminWorkListItem,
} from '@moelian/contracts/admin';
import {
  ContentType,
  FEATURED_HEADLINE_MAX_LENGTH,
  FEATURED_MAX_ITEMS,
  FEATURED_NOTE_MAX_LENGTH,
  formatSiteDateTime,
  PublishStatus,
} from '@moelian/contracts/common';

import {
  areFeaturedDraftsEqual,
  stateToDraftSlots,
  validateFeaturedDraft,
  workListItemToSnapshot,
} from './featured-form';
import type { FeaturedDraftSlot } from './featured-form';
import {
  buildFeaturedCuratorsQueryOptions,
  buildFeaturedStateQueryOptions,
  buildFeaturedWorkPickerQueryOptions,
} from './search';

const NO_CURATOR_KEY = 'none';

interface FeaturedSlotCardProps {
  slot: FeaturedDraftSlot;
  index: number;
  curators: ReadonlyArray<AdminListItem>;
  disabled: boolean;
  onChangeHeadline: (workId: number, headline: string) => void;
  onChangeCurator: (workId: number, curatorAdminId: number | null) => void;
  onRemove: (workId: number) => void;
}

const FeaturedSlotRow = ({
  slot,
  index,
  curators,
  disabled,
  onChangeHeadline,
  onChangeCurator,
  onRemove,
}: FeaturedSlotCardProps) => {
  const { ref, handleRef, isDragging } = useSortableItem({
    id: slot.workId,
    index,
    disabled,
  });

  const isUnavailable = slot.work === null || slot.work.status !== PublishStatus.Published;
  const selectedCurator =
    slot.curatorAdminId !== null
      ? curators.find((admin) => admin.id === slot.curatorAdminId)
      : undefined;
  const selectValue =
    slot.curatorAdminId === null
      ? NO_CURATOR_KEY
      : selectedCurator !== undefined
        ? String(selectedCurator.id)
        : null;

  return (
    <div
      ref={ref}
      className={cn(
        'rounded-2xl border border-separator bg-surface p-3.5 transition-shadow',
        isDragging && 'opacity-40 shadow-sm',
        isUnavailable && 'border-danger/45 bg-danger/5',
      )}
    >
      <div className="flex items-start gap-3">
        <button
          ref={handleRef}
          aria-label={`拖拽排序第 ${index + 1} 条精选`}
          className={`
            mt-1 flex size-7 shrink-0 cursor-grab touch-none items-center justify-center rounded-lg
            text-muted transition-colors
            hover:bg-default/60 hover:text-foreground
            active:cursor-grabbing
          `}
          disabled={disabled}
          type="button"
        >
          <GripVertical className="size-4" strokeWidth={1.75} />
        </button>

        <div className="flex w-7 shrink-0 flex-col items-center pt-1">
          <span className="text-xs font-semibold text-muted tabular-nums">#{index + 1}</span>
        </div>

        <WorkCover
          alt={slot.work?.title ?? `作品 #${slot.workId}`}
          className="w-12 shrink-0 rounded-lg"
          src={slot.work?.coverUrl ?? null}
        />

        <div className="min-w-0 flex-1 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="truncate text-sm font-semibold text-foreground">
                  {slot.work?.title ?? `已删除作品 #${slot.workId}`}
                </span>
                {slot.work !== null ? (
                  <StatusBadge
                    tone={slot.work.contentType === ContentType.Manga ? 'accent' : 'neutral'}
                  >
                    {slot.work.contentType === ContentType.Manga ? '漫画' : '小说'}
                  </StatusBadge>
                ) : null}
                {isUnavailable ? <StatusBadge tone="danger">未上架 / 已失效</StatusBadge> : null}
              </div>
              {slot.work !== null ? (
                <p className="mt-0.5 truncate text-xs text-muted">
                  作者：{slot.work.author} · 已发布 {slot.work.publishedChapterCount}{' '}
                  {slot.work.contentType === ContentType.Novel ? '章' : '话'}
                </p>
              ) : null}
            </div>

            <Button
              isIconOnly
              aria-label={`移除 ${slot.work?.title ?? `作品 #${slot.workId}`}`}
              isDisabled={disabled}
              size="sm"
              variant="ghost"
              onPress={() => onRemove(slot.workId)}
            >
              <Trash2 className="size-4 text-muted" strokeWidth={1.75} />
            </Button>
          </div>

          <div
            className={`
              grid grid-cols-1 gap-2.5
              sm:grid-cols-[minmax(0,1fr)_180px]
            `}
          >
            <TextField
              aria-label={`第 ${index + 1} 条推荐语`}
              isDisabled={disabled}
              maxLength={FEATURED_HEADLINE_MAX_LENGTH}
              value={slot.headline}
              onChange={(value) => onChangeHeadline(slot.workId, value)}
            >
              <Input placeholder="可选：填写一句编辑推荐语（最多 80 字）" variant="secondary" />
            </TextField>

            <Select
              aria-label={`第 ${index + 1} 条推荐人`}
              isDisabled={disabled}
              placeholder="不展示推荐人"
              value={selectValue}
              variant="secondary"
              onChange={(nextKey) => {
                if (nextKey === NO_CURATOR_KEY || nextKey === null) {
                  onChangeCurator(slot.workId, null);
                  return;
                }
                const parsedId = Number(nextKey);
                if (Number.isInteger(parsedId) && parsedId > 0) {
                  onChangeCurator(slot.workId, parsedId);
                }
              }}
            >
              <Select.Trigger className={studioSelectTriggerVariants({ size: 'md' })}>
                <Select.Value className={STUDIO_SELECT_VALUE_CLASS}>
                  {slot.curatorAdminId === null ? (
                    <span className="text-muted">不展示推荐人</span>
                  ) : selectedCurator !== undefined ? (
                    <span className="inline-flex items-center gap-1.5">
                      <Avatar className="size-4 shrink-0" color="accent" size="sm" variant="soft">
                        {selectedCurator.avatarUrl !== null ? (
                          <Avatar.Image
                            alt={selectedCurator.nickname}
                            src={selectedCurator.avatarUrl}
                          />
                        ) : null}
                        <Avatar.Fallback>
                          {resolveAdminAvatarInitial(
                            selectedCurator.nickname,
                            selectedCurator.username,
                          )}
                        </Avatar.Fallback>
                      </Avatar>
                      <span className="truncate">{selectedCurator.nickname}</span>
                    </span>
                  ) : (
                    '推荐人已失效'
                  )}
                </Select.Value>
                <Select.Indicator />
              </Select.Trigger>
              <Select.Popover>
                <ListBox>
                  <ListBox.Item id={NO_CURATOR_KEY} textValue="不展示推荐人">
                    <span className="text-xs text-muted">不展示推荐人</span>
                    <ListBox.ItemIndicator />
                  </ListBox.Item>
                  {curators.map((admin) => (
                    <ListBox.Item key={admin.id} id={String(admin.id)} textValue={admin.nickname}>
                      <span className="inline-flex items-center gap-2">
                        <Avatar className="size-5 shrink-0" color="accent" size="sm" variant="soft">
                          {admin.avatarUrl !== null ? (
                            <Avatar.Image alt={admin.nickname} src={admin.avatarUrl} />
                          ) : null}
                          <Avatar.Fallback>
                            {resolveAdminAvatarInitial(admin.nickname, admin.username)}
                          </Avatar.Fallback>
                        </Avatar>
                        <span className="truncate text-xs">{admin.nickname}</span>
                      </span>
                      <ListBox.ItemIndicator />
                    </ListBox.Item>
                  ))}
                </ListBox>
              </Select.Popover>
            </Select>
          </div>
        </div>
      </div>
    </div>
  );
};

interface DraftEnvelope {
  readonly baseVersion: number | null;
  readonly slots: Array<FeaturedDraftSlot>;
}

export const FeaturedPage = () => {
  const queryClient = useQueryClient();

  const stateQuery = useQuery(buildFeaturedStateQueryOptions());
  const curatorsQuery = useQuery(buildFeaturedCuratorsQueryOptions());

  const [committedKeyword, setCommittedKeyword] = useState<string | undefined>(undefined);
  const [pickerKeyword, setPickerKeyword] = useDebouncedSearchValue(
    committedKeyword,
    setCommittedKeyword,
    220,
  );
  const worksQuery = useQuery({
    ...buildFeaturedWorkPickerQueryOptions(committedKeyword ?? ''),
    placeholderData: keepPreviousData,
  });

  const [draftEnvelope, setDraftEnvelope] = useState<DraftEnvelope | null>(null);
  const [note, setNote] = useState('');

  const liveState = stateQuery.data;
  const liveVersion = liveState?.version ?? null;
  const liveSlots = liveState !== undefined ? stateToDraftSlots(liveState) : [];
  const activeDraftSlots = draftEnvelope !== null ? draftEnvelope.slots : liveSlots;
  const hasRemoteUpdate =
    draftEnvelope !== null && draftEnvelope.baseVersion !== liveVersion && liveVersion !== null;

  const isDirty = liveState !== undefined && !areFeaturedDraftsEqual(activeDraftSlots, liveSlots);
  useDirtyLeaveBlocker({ isDirty });

  const curators = curatorsQuery.data?.items ?? [];
  const activeAdminIds = new Set(curators.map((admin) => admin.id));
  const selectedWorkIds = new Set(activeDraftSlots.map((slot) => slot.workId));

  const updateDraftSlots = (
    updater: (prev: Array<FeaturedDraftSlot>) => Array<FeaturedDraftSlot>,
  ) => {
    setDraftEnvelope((current) => {
      const baseVersion = current !== null ? current.baseVersion : liveVersion;
      const nextSlots = updater(current !== null ? current.slots : liveSlots);
      if (baseVersion === liveVersion && areFeaturedDraftsEqual(nextSlots, liveSlots)) {
        return null;
      }
      return {
        baseVersion,
        slots: nextSlots,
      };
    });
  };

  const handleAddWork = (work: AdminWorkListItem) => {
    if (selectedWorkIds.has(work.id)) return;
    if (activeDraftSlots.length >= FEATURED_MAX_ITEMS) {
      toast.warning(`精选最多配置 ${FEATURED_MAX_ITEMS} 部作品`);
      return;
    }
    updateDraftSlots((prev) => [
      ...prev,
      {
        workId: work.id,
        headline: '',
        curatorAdminId: null,
        work: workListItemToSnapshot(work),
      },
    ]);
  };

  const handleChangeHeadline = (workId: number, headline: string) => {
    updateDraftSlots((prev) =>
      prev.map((slot) => (slot.workId === workId ? { ...slot, headline } : slot)),
    );
  };

  const handleChangeCurator = (workId: number, curatorAdminId: number | null) => {
    updateDraftSlots((prev) =>
      prev.map((slot) => (slot.workId === workId ? { ...slot, curatorAdminId } : slot)),
    );
  };

  const handleRemoveSlot = (workId: number) => {
    updateDraftSlots((prev) => prev.filter((slot) => slot.workId !== workId));
  };

  const handleReset = () => {
    setDraftEnvelope(null);
    setNote('');
  };

  const saveMutation = useMutation({
    mutationFn: async (body: AdminFeaturedUpdateBody) => {
      const { data, error } = await safe(orpcClient.admin.featured.update({ body }));
      if (error !== null) {
        throw error;
      }
      return data;
    },
    onSuccess: (updated) => {
      queryClient.setQueryData(orpc.admin.featured.get.queryKey(), updated);
      setDraftEnvelope(null);
      setNote('');
      toast.success('精选轮播已保存并实时生效');
    },
    onError: (error) => {
      if (isSessionInvalidatedError(error)) return;
      toast.danger(resolveOrpcErrorMessage(error, '保存精选配置失败'));
    },
  });

  const handleSave = () => {
    const validated = validateFeaturedDraft(activeDraftSlots, activeAdminIds, note);
    if (!validated.ok) {
      toast.warning(validated.message);
      return;
    }
    saveMutation.mutate(validated.body);
  };

  const toolbar = (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap items-center gap-2.5">
        <StatusBadge tone="accent">
          已选 {activeDraftSlots.length} / {FEATURED_MAX_ITEMS}
        </StatusBadge>
        {liveState?.version !== null && liveState?.version !== undefined ? (
          <StatusBadge tone="neutral">v{liveState.version}</StatusBadge>
        ) : (
          <StatusBadge tone="neutral">尚未配置</StatusBadge>
        )}
        {liveState?.updatedAt !== null && liveState?.updatedAt !== undefined ? (
          <span className="text-xs text-muted tabular-nums">
            上次更新：{formatSiteDateTime(liveState.updatedAt, 'minute')}
            {liveState.operatorNickname !== null ? ` · ${liveState.operatorNickname}` : ''}
          </span>
        ) : null}
      </div>

      <div className="flex items-center gap-2">
        {hasRemoteUpdate ? (
          <StatusBadge tone="danger">
            线上已更新至 v{liveVersion}，可点重置同步或直接保存覆盖
          </StatusBadge>
        ) : null}
        {isDirty ? <StatusBadge tone="warning">有未保存改动</StatusBadge> : null}
      </div>
    </div>
  );

  const footer = (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <TextField
        aria-label="变更备注"
        className={`
          min-w-56 flex-1
          sm:max-w-md
        `}
        isDisabled={saveMutation.isPending}
        maxLength={FEATURED_NOTE_MAX_LENGTH}
        value={note}
        onChange={setNote}
      >
        <Input placeholder="可选：填写本次精选更新备注" variant="secondary" />
      </TextField>

      <div className="flex items-center gap-2">
        <Button
          isDisabled={(!isDirty && !hasRemoteUpdate) || saveMutation.isPending}
          size="sm"
          variant="secondary"
          onPress={handleReset}
        >
          <RotateCcw className="size-4" strokeWidth={1.75} />
          重置
        </Button>
        <Button
          isDisabled={!isDirty || saveMutation.isPending}
          isPending={saveMutation.isPending}
          size="sm"
          variant="primary"
          onPress={handleSave}
        >
          <Save className="size-4" strokeWidth={1.75} />
          保存精选
        </Button>
      </div>
    </div>
  );

  if (stateQuery.isError) {
    return (
      <WorkspaceShell maxWidth="7xl" toolbar={toolbar}>
        <ErrorState
          description={resolveOrpcErrorMessage(stateQuery.error, '无法加载精选轮播配置')}
          onRetry={() => {
            void stateQuery.refetch();
          }}
        />
      </WorkspaceShell>
    );
  }

  return (
    <WorkspaceShell footer={footer} maxWidth="7xl" toolbar={toolbar}>
      {stateQuery.isPending ? (
        <div
          className={`
            grid grid-cols-1 gap-6
            lg:grid-cols-[minmax(0,1fr)_360px]
          `}
        >
          <div className="space-y-3">
            <Skeleton className="h-28 w-full rounded-2xl" />
            <Skeleton className="h-28 w-full rounded-2xl" />
            <Skeleton className="h-28 w-full rounded-2xl" />
          </div>
          <Skeleton className="h-96 w-full rounded-2xl" />
        </div>
      ) : (
        <div
          className={`
            grid grid-cols-1 items-start gap-6
            lg:grid-cols-[minmax(0,1fr)_360px]
          `}
        >
          <section className="space-y-3">
            {activeDraftSlots.length === 0 ? (
              <Card className="p-8">
                <EmptyState
                  description="从右侧选择已上架作品加入精选，可选填推荐语和推荐人；未配置时主站会自动兜底展示底部作品与简介，清空时会隐藏精选模块。"
                  icon={<Star aria-hidden="true" className="size-5" strokeWidth={1.5} />}
                  title="暂未配置首页精选"
                />
              </Card>
            ) : (
              <SortableProvider
                disabled={saveMutation.isPending}
                getItemId={(item) => item.workId}
                items={activeDraftSlots}
                renderOverlay={(item, index) => (
                  <div
                    className={`
                      flex items-center gap-3 rounded-2xl border border-accent/50 bg-surface px-4
                      py-3 shadow-lg
                    `}
                  >
                    <span className="text-xs font-semibold text-muted tabular-nums">
                      #{index + 1}
                    </span>
                    <WorkCover
                      alt={item.work?.title ?? `作品 #${item.workId}`}
                      className="w-9 shrink-0 rounded-md"
                      src={item.work?.coverUrl ?? null}
                    />
                    <span className="truncate text-sm font-semibold text-foreground">
                      {item.work?.title ?? `作品 #${item.workId}`}
                    </span>
                  </div>
                )}
                onCommit={(nextItems) => {
                  updateDraftSlots(() => nextItems);
                }}
              >
                {({ items }) => (
                  <div className="space-y-3">
                    {items.map((slot, index) => (
                      <FeaturedSlotRow
                        key={slot.workId}
                        curators={curators}
                        disabled={saveMutation.isPending}
                        index={index}
                        slot={slot}
                        onChangeCurator={handleChangeCurator}
                        onChangeHeadline={handleChangeHeadline}
                        onRemove={handleRemoveSlot}
                      />
                    ))}
                  </div>
                )}
              </SortableProvider>
            )}
          </section>

          <Card
            className={`
              gap-0 overflow-hidden p-0
              lg:sticky lg:top-0
            `}
          >
            <div className="border-b border-separator px-4 py-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-foreground">添加已上架作品</h2>
                {worksQuery.isFetching ? <Spinner size="sm" /> : null}
              </div>
              <div className="mt-2.5">
                <TextField
                  aria-label="搜索已上架作品"
                  value={pickerKeyword}
                  onChange={setPickerKeyword}
                >
                  <div className="relative">
                    <Search
                      className={`
                        pointer-events-none absolute top-1/2 left-3 z-10 size-4 -translate-y-1/2
                        text-muted
                      `}
                      strokeWidth={1.75}
                    />
                    <Input className="pl-9" placeholder="按书名或作者搜索…" variant="secondary" />
                  </div>
                </TextField>
              </div>
            </div>

            <div className="studio-scrollbar max-h-130 divide-y divide-separator/70 overflow-y-auto">
              {worksQuery.isPending ? (
                <div className="space-y-2.5 p-4">
                  <Skeleton className="h-14 w-full rounded-xl" />
                  <Skeleton className="h-14 w-full rounded-xl" />
                  <Skeleton className="h-14 w-full rounded-xl" />
                </div>
              ) : (worksQuery.data?.items.length ?? 0) === 0 ? (
                <div className="px-4 py-10 text-center text-xs text-muted">
                  未找到匹配的已上架作品
                </div>
              ) : (
                worksQuery.data?.items.map((work) => {
                  const alreadyAdded = selectedWorkIds.has(work.id);
                  return (
                    <div
                      key={work.id}
                      className={`
                        flex items-center gap-3 px-4 py-2.5 transition-colors
                        hover:bg-default/35
                      `}
                    >
                      <WorkCover
                        alt={work.title}
                        className="w-10 shrink-0 rounded-md"
                        src={work.coverUrl}
                      />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-semibold text-foreground">
                          {work.title}
                        </p>
                        <p className="mt-0.5 truncate text-xs text-muted">
                          {work.contentType === ContentType.Manga ? '漫画' : '小说'} · {work.author}
                        </p>
                      </div>
                      <Button
                        isDisabled={
                          alreadyAdded ||
                          activeDraftSlots.length >= FEATURED_MAX_ITEMS ||
                          saveMutation.isPending
                        }
                        size="sm"
                        variant={alreadyAdded ? 'ghost' : 'secondary'}
                        onPress={() => handleAddWork(work)}
                      >
                        {alreadyAdded ? (
                          '已加入'
                        ) : (
                          <>
                            <Plus className="size-3.5" strokeWidth={1.75} />
                            加入
                          </>
                        )}
                      </Button>
                    </div>
                  );
                })
              )}
            </div>
          </Card>
        </div>
      )}
    </WorkspaceShell>
  );
};
