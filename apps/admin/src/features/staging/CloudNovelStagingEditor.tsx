import { Button, Input, Spinner, toast } from '@heroui/react';
import { safe } from '@orpc/client';
import { Eraser, RotateCcw, Save } from 'lucide-react';
import { useImperativeHandle, useState } from 'react';

import {
  areEditableBlocksEqual,
  NovelBlockEditor,
  validateEditableNovelBlocks,
} from '@/features/chapters/NovelBlockEditor';
import type { NovelEditableBlock } from '@/features/chapters/NovelBlockEditor';
import { formatAdminUploadError } from '@/features/upload/engine';
import { orpcClient } from '@/lib/orpc';
import { queryClient } from '@/lib/query-client';
import { UPLOAD_LIMITS } from '@moelian/contracts/common';
import type { NovelIndexBlock } from '@moelian/contracts/common';

import {
  classifyStagingSaveError,
  invalidateStagingCaches,
  resolveActiveWorkbenchError,
} from './staging-helpers';
import type {
  ScopedWorkbenchError,
  StagingWorkbenchProps,
  WorkbenchSaveOptions,
} from './staging-helpers';
import { StagingWorkbenchAlert } from './StagingWorkbenchAlert';

export const buildEditableBlocksFromStaging = (
  blocks: ReadonlyArray<NovelIndexBlock> | null,
  imageUrls: Readonly<Record<string, string>> | null,
  keyPrefix: string,
): Array<NovelEditableBlock> => {
  if (blocks === null || blocks.length === 0) {
    return [{ id: `${keyPrefix}-empty-0`, type: 'text', content: '' }];
  }
  return blocks.map((block, index) => {
    const id = `${keyPrefix}-${index}`;
    if (block.type === 'text') {
      return { id, type: 'text', content: block.content };
    }
    return {
      id,
      type: 'img',
      imageKey: block.url,
      previewUrl: imageUrls?.[block.url] ?? null,
    };
  });
};

interface NovelStagingDraft {
  readonly unitId: string;
  readonly baseVersion: number;
  readonly blocksSavedAtVersion: number | null;
  readonly title: string;
  readonly blocks: ReadonlyArray<NovelEditableBlock>;
}

export const CloudNovelStagingEditor = ({
  unit,
  onRequestRefresh,
  onDirtyChange,
  saveHandleRef,
}: StagingWorkbenchProps) => {
  const [draft, setDraft] = useState<NovelStagingDraft | null>(null);
  const [submitError, setSubmitError] = useState<ScopedWorkbenchError | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [paperFormatSignal, setPaperFormatSignal] = useState(0);

  const baseBlocks = buildEditableBlocksFromStaging(
    unit.novelBlocks,
    unit.novelImageUrls,
    `${unit.id}-v${unit.version}`,
  );
  // 允许 baseVersion >= unit.version，确保两步链式保存第 1 步升版后第 2 步失败时不丢标题草稿。
  const activeDraft =
    draft !== null && draft.unitId === unit.id && draft.baseVersion >= unit.version ? draft : null;
  const activeError = resolveActiveWorkbenchError(submitError, unit.id, unit.version);

  const effectiveVersion = activeDraft !== null ? activeDraft.baseVersion : unit.version;
  const effectiveTitle = activeDraft?.title ?? unit.title;
  const effectiveBlocks = activeDraft?.blocks ?? baseBlocks;
  const titleDirty = effectiveTitle.trim() !== unit.title.trim();
  const blocksDirty =
    activeDraft?.blocksSavedAtVersion === effectiveVersion
      ? false
      : !areEditableBlocksEqual(effectiveBlocks, baseBlocks);
  const isDirty = titleDirty || blocksDirty;
  const isConflict = activeError?.kind === 'conflict' || activeError?.kind === 'expired';
  const isDisabled = isSaving || isRefreshing || isConflict;

  const updateDraft = (
    nextTitle: string,
    nextBlocks: ReadonlyArray<NovelEditableBlock>,
    blocksEdited: boolean,
  ): void => {
    const nextBlocksSavedVersion = blocksEdited
      ? null
      : (activeDraft?.blocksSavedAtVersion ?? null);
    setDraft({
      unitId: unit.id,
      baseVersion: effectiveVersion,
      blocksSavedAtVersion: nextBlocksSavedVersion,
      title: nextTitle,
      blocks: nextBlocks,
    });
    if (activeError?.kind === 'error') {
      setSubmitError(null);
    }
    const nextBlocksDirty =
      nextBlocksSavedVersion === effectiveVersion
        ? false
        : !areEditableBlocksEqual(nextBlocks, baseBlocks);
    const nextDirty = nextTitle.trim() !== unit.title.trim() || nextBlocksDirty;
    onDirtyChange?.({ unitId: unit.id, version: effectiveVersion, dirty: nextDirty });
  };

  const handleCleanEmptyParagraphs = (): void => {
    setPaperFormatSignal((prev) => prev + 1);
    const cleaned = effectiveBlocks.filter(
      (item) => item.type === 'img' || item.content.trim().length > 0,
    );
    if (cleaned.length === effectiveBlocks.length) {
      toast.info('当前没有可清理的空白段落');
      return;
    }
    if (cleaned.length === 0) {
      const firstBlock = effectiveBlocks[0];
      if (firstBlock !== undefined) {
        updateDraft(effectiveTitle, [firstBlock], true);
      }
      toast.warning('至少保留 1 个正文段落或插图');
      return;
    }
    const removedCount = effectiveBlocks.length - cleaned.length;
    updateDraft(effectiveTitle, cleaned, true);
    toast.success(`已清理 ${removedCount} 个空白段落`);
  };

  const handleReset = (): void => {
    setDraft(null);
    setSubmitError(null);
    onDirtyChange?.({ unitId: unit.id, version: unit.version, dirty: false });
  };

  const handleRefreshLatest = async (): Promise<void> => {
    setIsRefreshing(true);
    const { error } = await safe(onRequestRefresh());
    setIsRefreshing(false);
    if (error !== null) {
      toast.danger(formatAdminUploadError(error, '刷新暂存单元失败，请稍后重试'));
      return;
    }
    setDraft(null);
    setSubmitError(null);
    onDirtyChange?.({ unitId: unit.id, version: unit.version, dirty: false });
  };

  const handleSave = async (options?: WorkbenchSaveOptions): Promise<number | null> => {
    if (isDisabled) {
      return null;
    }
    if (!isDirty) {
      return effectiveVersion;
    }

    const trimmedTitle = effectiveTitle.trim();
    if (trimmedTitle.length === 0) {
      setSubmitError({
        unitId: unit.id,
        baseVersion: effectiveVersion,
        error: { kind: 'error', message: '章节标题不能为空', isSessionInvalidated: false },
      });
      return null;
    }

    let validatedBlocks: Array<NovelIndexBlock> | null = null;
    let savedWordCount: number | null = null;
    if (blocksDirty) {
      const validation = validateEditableNovelBlocks(effectiveBlocks);
      if (!validation.ok) {
        setSubmitError({
          unitId: unit.id,
          baseVersion: effectiveVersion,
          error: { kind: 'error', message: validation.message, isSessionInvalidated: false },
        });
        return null;
      }
      validatedBlocks = validation.blocks;
      savedWordCount = validation.wordCount;
    }

    setSubmitError(null);
    setIsSaving(true);
    let currentVersion = effectiveVersion;

    // 正文与标题同时修改时必须严格串行链式提交，取回新 version 再更新标题避免自我触发 409。
    if (validatedBlocks !== null) {
      const { data: indexData, error: indexError } = await safe(
        orpcClient.admin.stagingUnits.updateNovelIndex({
          params: { id: unit.id },
          body: {
            version: currentVersion,
            blocks: validatedBlocks,
          },
        }),
      );
      if (indexError !== null) {
        setIsSaving(false);
        const classified = classifyStagingSaveError(indexError, '保存小说正文失败，请稍后重试');
        if (!classified.isSessionInvalidated) {
          setSubmitError({ unitId: unit.id, baseVersion: currentVersion, error: classified });
          if (classified.kind === 'expired') {
            invalidateStagingCaches(queryClient, unit.workId);
          }
        }
        return null;
      }
      currentVersion = indexData.version;
      savedWordCount = indexData.wordCount;
    }

    if (titleDirty) {
      const { data: metaData, error: metaError } = await safe(
        orpcClient.admin.stagingUnits.update({
          params: { id: unit.id },
          body: {
            version: currentVersion,
            title: trimmedTitle,
          },
        }),
      );
      if (metaError !== null) {
        setIsSaving(false);
        const classified = classifyStagingSaveError(metaError, '保存章节标题失败，请稍后重试');
        if (classified.isSessionInvalidated) {
          return null;
        }
        const partialSaved = validatedBlocks !== null;
        if (partialSaved) {
          setDraft({
            unitId: unit.id,
            baseVersion: currentVersion,
            blocksSavedAtVersion: currentVersion,
            title: trimmedTitle,
            blocks: effectiveBlocks,
          });
          onDirtyChange?.({ unitId: unit.id, version: currentVersion, dirty: true });
        }
        const partialPrefix = partialSaved ? '小说正文已保存，但标题更新失败：' : '';
        setSubmitError({
          unitId: unit.id,
          baseVersion: currentVersion,
          error: {
            ...classified,
            message:
              partialSaved && classified.kind === 'conflict'
                ? '小说正文已保存，但更新标题时发生版本冲突，请刷新最新版本后重新确认标题。'
                : `${partialPrefix}${classified.message}`,
          },
        });
        if (partialSaved && classified.kind !== 'conflict') {
          invalidateStagingCaches(queryClient, unit.workId);
        } else if (classified.kind === 'expired') {
          invalidateStagingCaches(queryClient, unit.workId);
        }
        return null;
      }
      currentVersion = metaData.version;
    }

    setIsSaving(false);
    setDraft(null);
    setSubmitError(null);
    onDirtyChange?.({ unitId: unit.id, version: currentVersion, dirty: false });
    if (options?.deferInvalidate !== true) {
      invalidateStagingCaches(queryClient, unit.workId);
    }
    if (options?.silentToast !== true) {
      toast.success(
        savedWordCount !== null
          ? `已保存小说暂存修改（共 ${savedWordCount.toLocaleString('zh-CN')} 字）`
          : '已保存章节标题修改',
      );
    }
    return currentVersion;
  };

  useImperativeHandle(saveHandleRef, () => ({
    save: handleSave,
  }));

  return (
    <div
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
      data-testid="cloud-novel-staging-editor"
    >
      <div
        className="
          flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-separator/80
          bg-surface-secondary/30 px-5 py-3
        "
      >
        <div
          className="
            flex min-w-52 flex-1 items-center gap-2
            sm:max-w-105
          "
        >
          <label
            className="shrink-0 text-xs font-medium text-muted"
            htmlFor={`staging-novel-title-${unit.id}`}
          >
            章节名
          </label>
          <Input
            aria-label="小说暂存章节标题"
            className="h-8 min-w-0 flex-1 text-sm"
            disabled={isDisabled}
            id={`staging-novel-title-${unit.id}`}
            maxLength={UPLOAD_LIMITS.MAX_CHAPTER_TITLE_LENGTH}
            value={effectiveTitle}
            variant="secondary"
            onChange={(event) => updateDraft(event.target.value, effectiveBlocks, false)}
          />
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Button
            isDisabled={isDisabled}
            size="sm"
            type="button"
            variant="secondary"
            onPress={handleCleanEmptyParagraphs}
          >
            <Eraser aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
            清理空白段
          </Button>
          <Button
            isDisabled={!isDirty || isDisabled}
            size="sm"
            type="button"
            variant="tertiary"
            onPress={handleReset}
          >
            <RotateCcw aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
            还原
          </Button>
          <Button
            isDisabled={!isDirty || isConflict}
            isPending={isSaving}
            size="sm"
            type="button"
            variant="primary"
            onPress={() => void handleSave()}
          >
            {({ isPending }) =>
              isPending ? (
                <>
                  <Spinner color="current" size="sm" />
                  <span>保存中…</span>
                </>
              ) : (
                <>
                  <Save aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                  <span>保存修改</span>
                </>
              )
            }
          </Button>
        </div>
      </div>

      <div
        className="
          studio-scrollbar min-h-0 flex-1 overflow-y-auto p-6
          sm:p-8
        "
      >
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
          <StagingWorkbenchAlert
            error={activeError}
            isRefreshing={isRefreshing}
            onRefresh={() => void handleRefreshLatest()}
          />

          <NovelBlockEditor
            formatSignal={paperFormatSignal}
            isDisabled={isDisabled}
            isDirty={isDirty}
            items={effectiveBlocks}
            onChange={(nextBlocks) => updateDraft(effectiveTitle, nextBlocks, true)}
          />
        </div>
      </div>
    </div>
  );
};
