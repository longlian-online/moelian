import { Button, Modal, Spinner } from '@heroui/react';
import { safe } from '@orpc/client';
import {
  AlertTriangle,
  CloudUpload,
  FileUp,
  FolderUp,
  RotateCcw,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChangeEvent, DragEvent, InputHTMLAttributes } from 'react';

import { FormAlertBanner } from '@/components/FormAlertBanner';
import { TruncatedText } from '@/components/TruncatedText';
import { formatByteSize } from '@/lib/format';
import { cn } from '@/lib/tv';
import {
  ARCHIVE_ALLOWED_EXTS,
  ContentType,
  MANGA_ALLOWED_EXTS,
  NOVEL_SOURCE_EXTS,
} from '@moelian/contracts/common';
import {
  DEFAULT_TXT_SPLIT_REGEX_SOURCE,
  INSPECTION_WARNING_CODES,
} from '@moelian/upload-engine/client';
import type {
  CommitSelection,
  ConflictFormatChoice,
  InputParadigm,
  InspectionContext,
  InspectionResult,
  TxtSplitPreview,
  UploadInputSource,
} from '@moelian/upload-engine/client';

import { formatAdminUploadError, uploadEngine } from './engine';
import { useUploadDialogStore } from './upload-dialog.store';
import type { UploadDialogContext } from './upload-dialog.store';
import {
  DeliveryOptionsPanel,
  DualFormatConflictPanel,
  InspectionItemsList,
  resolveDeliveryOptions,
  TxtSplitPreviewPanel,
} from './UploadPreFlightPanels';

const FOLDER_INPUT_ATTRS: InputHTMLAttributes<HTMLInputElement> & {
  readonly webkitdirectory?: string;
} = {
  webkitdirectory: '',
};

const PARADIGM_LABELS: Readonly<Record<InputParadigm, string>> = {
  A_BUNDLE: '范式 A · 发布合集',
  B_MANGA_MULTI: '范式 B · 多话漫画',
  C_MANGA_SINGLE: '范式 C · 单话漫画',
  D_NOVEL: '范式 D · 小说章节',
};

const toInspectionContext = (context: UploadDialogContext): InspectionContext => {
  if (context.mode === 'inbox') {
    return { mode: 'inbox' };
  }
  return {
    mode: 'work',
    workId: context.workId,
    contentType: context.contentType,
    replaceChapterId: context.replaceChapter?.id,
    replaceChapterTitle: context.replaceChapter?.title,
  };
};

const buildFileAccept = (context: UploadDialogContext): string => {
  let exts: ReadonlyArray<string>;
  if (context.mode === 'inbox') {
    exts = [...ARCHIVE_ALLOWED_EXTS, ...NOVEL_SOURCE_EXTS];
  } else if (context.contentType === ContentType.Manga) {
    exts = [...ARCHIVE_ALLOWED_EXTS, ...MANGA_ALLOWED_EXTS];
  } else if (context.replaceChapter !== undefined) {
    exts = NOVEL_SOURCE_EXTS;
  } else {
    exts = [...ARCHIVE_ALLOWED_EXTS, ...NOVEL_SOURCE_EXTS];
  }
  return exts.map((ext) => `.${ext}`).join(',');
};

const resolveDropHint = (context: UploadDialogContext): string => {
  if (context.mode === 'inbox') {
    return '支持拖入或选择合集/单话 ZIP/CBZ、单话或多话漫画目录，以及小说 TXT/DOCX/EPUB，体检后送入暂存收稿台。';
  }
  if (context.contentType === ContentType.Manga) {
    return context.replaceChapter !== undefined
      ? '支持拖入或选择单话漫画 ZIP/CBZ、图片文件夹或散图，原位替换目标章节。'
      : '支持拖入或选择多话/单话漫画 ZIP/CBZ、章节文件夹或散图，自动按自然序号排序并标记疑似尾页。';
  }
  return context.replaceChapter !== undefined
    ? '支持拖入或选择单个 TXT / DOCX / EPUB 文件，原位替换目标章节正文与插图。'
    : '支持拖入或选择多个 TXT / DOCX / EPUB、长篇单 TXT 或小说 ZIP 压缩包，自动解析分章与内嵌插图。';
};

const resolveDialogHeading = (context: UploadDialogContext): string => {
  if (context.mode === 'inbox') {
    return '上传发布包至暂存收稿台';
  }
  if (context.replaceChapter !== undefined) {
    return '替换章节内容';
  }
  return `上传章节 · ${context.workTitle}`;
};

interface UploadPreFlightBodyProps {
  readonly sessionId: number;
  readonly context: UploadDialogContext;
  readonly initialInspection: Promise<InspectionResult> | null;
  readonly isBusy: boolean;
  readonly onBusyChange: (busy: boolean) => void;
  readonly onInitialInspectionSettled: (sessionId: number) => void;
  readonly onClose: () => void;
}

const UploadPreFlightBody = ({
  sessionId,
  context,
  initialInspection,
  isBusy,
  onBusyChange,
  onInitialInspectionSettled,
  onClose,
}: UploadPreFlightBodyProps) => {
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [isInspecting, setIsInspecting] = useState(() => initialInspection !== null);
  const [isPreviewingTxt, setIsPreviewingTxt] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [inspectError, setInspectError] = useState<string | null>(null);
  const [commitError, setCommitError] = useState<string | null>(null);

  const [inspection, setInspection] = useState<InspectionResult | null>(null);
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [conflictChoices, setConflictChoices] = useState<
    Readonly<Record<string, ConflictFormatChoice>>
  >({});
  const [txtSplitPreview, setTxtSplitPreview] = useState<TxtSplitPreview | null>(null);
  const [txtPattern, setTxtPattern] = useState(DEFAULT_TXT_SPLIT_REGEX_SOURCE);

  const [rawAutoPromote, setRawAutoPromote] = useState(true);
  const [rawAutoPublish, setRawAutoPublish] = useState(false);
  const [rawPublishWork, setRawPublishWork] = useState(true);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const inspectSeqRef = useRef(0);

  const isWorkMode = context.mode === 'work';
  const replaceChapter = isWorkMode ? context.replaceChapter : undefined;
  const isReplaceMode = replaceChapter !== undefined;
  const isSingleNovelReplace =
    isWorkMode && context.contentType === ContentType.Novel && isReplaceMode;
  const fileAccept = buildFileAccept(context);

  const delivery = isWorkMode
    ? resolveDeliveryOptions(context, rawAutoPromote, rawAutoPublish, rawPublishWork)
    : null;

  const applyInspectionResult = useCallback(
    (result: InspectionResult): void => {
      setInspection(result);
      const defaults = result.items
        .filter((item) => item.selectedByDefault)
        .map((item) => item.itemId);
      setSelectedIds(new Set(isReplaceMode ? defaults.slice(0, 1) : defaults));
      setConflictChoices({});
      setTxtSplitPreview(result.txtSplitPreview);
      setTxtPattern(result.txtSplitPreview?.pattern ?? DEFAULT_TXT_SPLIT_REGEX_SOURCE);
      setRawAutoPromote(!(result.flaggedTailPageCount > 0 && !isReplaceMode));
      setRawAutoPublish(false);
      setRawPublishWork(true);
    },
    [isReplaceMode],
  );

  const resetInspection = (): void => {
    inspectSeqRef.current += 1;
    onInitialInspectionSettled(sessionId);
    setIsPreviewingTxt(false);
    setInspection(null);
    setSelectedIds(new Set());
    setConflictChoices({});
    setTxtSplitPreview(null);
    setTxtPattern(DEFAULT_TXT_SPLIT_REGEX_SOURCE);
    setInspectError(null);
    setCommitError(null);
  };

  const settleInspect = async (seq: number, pending: Promise<InspectionResult>): Promise<void> => {
    const { data, error } = await safe(pending);
    if (seq !== inspectSeqRef.current) {
      return;
    }
    setIsInspecting(false);
    onBusyChange(false);
    if (error !== null) {
      setInspectError(formatAdminUploadError(error));
      return;
    }
    applyInspectionResult(data);
  };

  useEffect(() => {
    if (initialInspection === null) {
      return undefined;
    }
    const seq = inspectSeqRef.current + 1;
    inspectSeqRef.current = seq;
    let active = true;
    const settleInitial = async (): Promise<void> => {
      const { data, error } = await safe(initialInspection);
      if (!active || seq !== inspectSeqRef.current) {
        return;
      }
      setIsInspecting(false);
      onInitialInspectionSettled(sessionId);
      if (error !== null) {
        setInspectError(formatAdminUploadError(error));
        return;
      }
      applyInspectionResult(data);
    };
    void settleInitial();
    return () => {
      active = false;
      inspectSeqRef.current += 1;
    };
  }, [applyInspectionResult, initialInspection, onInitialInspectionSettled, sessionId]);

  const startInspect = (source: UploadInputSource): void => {
    const seq = inspectSeqRef.current + 1;
    inspectSeqRef.current = seq;
    onInitialInspectionSettled(sessionId);
    setInspectError(null);
    setCommitError(null);
    setIsInspecting(true);
    onBusyChange(true);
    // 必须同步调用 inspect，确保 DragEvent 的 DataTransferItemList 在微任务前被完整捕获。
    const pending = uploadEngine.inspect(source, toInspectionContext(context));
    void settleInspect(seq, pending);
  };

  const handleFileInputChange = (event: ChangeEvent<HTMLInputElement>): void => {
    const files = [...(event.currentTarget.files ?? [])];
    event.currentTarget.value = '';
    if (files.length === 0 || isBusy) {
      return;
    }
    startInspect(files);
  };

  const handleDragLeave = (event: DragEvent<HTMLDivElement>): void => {
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) {
      return;
    }
    setIsDraggingOver(false);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    setIsDraggingOver(false);
    if (isBusy) {
      return;
    }
    startInspect(event.nativeEvent);
  };

  const runPreviewTxtSplit = async (nextPattern: string): Promise<void> => {
    if (inspection === null || isPreviewingTxt || isSubmitting) {
      return;
    }
    const seq = inspectSeqRef.current;
    setCommitError(null);
    setIsPreviewingTxt(true);
    const { data, error } = await safe(
      uploadEngine.previewTxtSplit(inspection.inspectionId, nextPattern),
    );
    if (seq !== inspectSeqRef.current) {
      return;
    }
    setIsPreviewingTxt(false);
    if (error !== null) {
      setCommitError(formatAdminUploadError(error));
      return;
    }
    setTxtSplitPreview(data);
  };

  const activeConflicts =
    inspection !== null
      ? inspection.conflicts.filter((conflict) => selectedIds.has(conflict.itemId))
      : [];
  const unresolvedConflictCount = activeConflicts.filter(
    (conflict) => conflictChoices[conflict.conflictId] === undefined,
  ).length;

  const isTxtPatternDirty = txtSplitPreview !== null && txtPattern !== txtSplitPreview.pattern;
  const hasValidTxtSplit =
    txtSplitPreview === null ||
    (!isTxtPatternDirty && txtSplitPreview.isValidPattern && txtSplitPreview.chapters.length > 0);

  const visibleWarnings =
    inspection !== null
      ? inspection.warnings.filter(
          (warning) =>
            !(
              inspection.conflicts.length > 0 &&
              warning.code === INSPECTION_WARNING_CODES.DUAL_FORMAT_CONFLICT
            ),
        )
      : [];

  const canSubmit =
    inspection !== null &&
    inspection.canCommit &&
    selectedIds.size > 0 &&
    unresolvedConflictCount === 0 &&
    hasValidTxtSplit &&
    !isInspecting &&
    !isPreviewingTxt &&
    !isSubmitting;

  const handleToggleAllItems = (checked: boolean): void => {
    if (inspection === null || isReplaceMode) {
      return;
    }
    setSelectedIds(checked ? new Set(inspection.items.map((item) => item.itemId)) : new Set());
  };

  const handleToggleItem = (itemId: string, checked: boolean): void => {
    if (isReplaceMode) {
      return;
    }
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (checked) {
        next.add(itemId);
      } else {
        next.delete(itemId);
      }
      return next;
    });
  };

  const handleResolveAllConflicts = (choice: ConflictFormatChoice): void => {
    if (inspection === null) {
      return;
    }
    const next: Record<string, ConflictFormatChoice> = {};
    for (const conflict of inspection.conflicts) {
      next[conflict.conflictId] = choice;
    }
    setConflictChoices(next);
  };

  const handleCommit = async (): Promise<void> => {
    if (inspection === null || !canSubmit) {
      return;
    }
    setCommitError(null);
    setIsSubmitting(true);
    onBusyChange(true);

    const orderedSelectedItemIds = inspection.items
      .filter((item) => selectedIds.has(item.itemId))
      .map((item) => item.itemId);

    const selection: CommitSelection = {
      selectedItemIds: orderedSelectedItemIds,
      conflictResolution:
        activeConflicts.length > 0 ? { perConflictId: conflictChoices } : undefined,
      txtSplitRegex: txtSplitPreview !== null ? txtSplitPreview.pattern : undefined,
      autoPromote: delivery?.autoPromote ?? false,
      autoPublish: delivery?.autoPublish ?? false,
      publishWork: delivery?.publishWork ?? false,
    };

    const { error } = await safe(uploadEngine.commit(inspection.inspectionId, selection));
    setIsSubmitting(false);
    onBusyChange(false);

    if (error !== null) {
      setCommitError(formatAdminUploadError(error));
      return;
    }
    onClose();
  };

  return (
    <>
      <Modal.CloseTrigger isDisabled={isBusy} />
      <Modal.Header className="flex items-start gap-3 border-b border-separator pb-3">
        <Modal.Icon className="bg-accent-soft text-accent-soft-foreground">
          <CloudUpload aria-hidden="true" className="size-4" strokeWidth={1.75} />
        </Modal.Icon>
        <div className="min-w-0 flex-1">
          <Modal.Heading className="truncate">{resolveDialogHeading(context)}</Modal.Heading>
        </div>
      </Modal.Header>

      <Modal.Body className="studio-scrollbar py-4">
        <div className="flex flex-col gap-4">
          {replaceChapter !== undefined ? (
            <div
              className="
                flex flex-wrap items-center justify-between gap-2 rounded-xl border border-accent/25
                bg-accent-soft/45 px-3.5 py-2.5 text-xs text-accent-soft-foreground
              "
              data-testid="preflight-replace-banner"
            >
              <span className="font-medium">
                替换目标：《{replaceChapter.title}》 · 保留原章节 ID 与阅读记录
              </span>
            </div>
          ) : null}

          {inspection === null ? (
            <div className="flex flex-col gap-3">
              <div
                className={cn(
                  `
                    flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed
                    px-5 py-8 text-center transition-colors
                  `,
                  isDraggingOver
                    ? 'border-accent bg-accent-soft/35'
                    : `
                      border-border bg-surface-secondary/45
                      hover:border-accent/50
                    `,
                  isBusy && 'pointer-events-none opacity-70',
                )}
                data-testid="upload-dropzone"
                onDragLeave={handleDragLeave}
                onDragOver={(event) => {
                  event.preventDefault();
                  if (!isBusy) {
                    setIsDraggingOver(true);
                  }
                }}
                onDrop={handleDrop}
              >
                <div
                  className="
                    flex size-11 items-center justify-center rounded-xl bg-accent-soft
                    text-accent-soft-foreground
                  "
                >
                  {isInspecting ? (
                    <Spinner color="accent" size="sm" />
                  ) : (
                    <CloudUpload aria-hidden="true" className="size-5" strokeWidth={1.75} />
                  )}
                </div>

                <div className="flex max-w-md flex-col gap-1">
                  <p className="text-sm font-medium text-foreground">
                    {isInspecting
                      ? '正在秒级扫描文件结构…'
                      : '拖入稿件到此，或选择本地文件与文件夹'}
                  </p>
                  <p className="text-xs/relaxed text-muted">{resolveDropHint(context)}</p>
                </div>

                <div className="flex flex-wrap items-center justify-center gap-2">
                  <input
                    ref={fileInputRef}
                    accept={fileAccept}
                    aria-label="选择上传文件"
                    className="hidden"
                    data-testid="upload-file-input"
                    multiple={!isSingleNovelReplace}
                    type="file"
                    onChange={handleFileInputChange}
                  />
                  <Button
                    isDisabled={isBusy}
                    size="sm"
                    type="button"
                    variant="primary"
                    onPress={() => fileInputRef.current?.click()}
                  >
                    <FileUp aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                    选择文件
                  </Button>

                  {!isSingleNovelReplace ? (
                    <>
                      <input
                        ref={folderInputRef}
                        {...FOLDER_INPUT_ATTRS}
                        aria-label="选择上传文件夹"
                        className="hidden"
                        data-testid="upload-folder-input"
                        multiple
                        type="file"
                        onChange={handleFileInputChange}
                      />
                      <Button
                        isDisabled={isBusy}
                        size="sm"
                        type="button"
                        variant="secondary"
                        onPress={() => folderInputRef.current?.click()}
                      >
                        <FolderUp aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                        选择文件夹
                      </Button>
                    </>
                  ) : null}
                </div>
              </div>

              {inspectError !== null ? <FormAlertBanner message={inspectError} /> : null}
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              <div
                className="
                  flex flex-wrap items-center justify-between gap-3 rounded-xl border
                  border-separator bg-surface-secondary/50 px-3.5 py-3
                "
                data-testid="preflight-summary"
              >
                <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
                  {inspection.paradigm !== null ? (
                    <span
                      className="
                        rounded-full bg-accent-soft px-2.5 py-0.5 font-medium
                        text-accent-soft-foreground
                      "
                    >
                      {PARADIGM_LABELS[inspection.paradigm]}
                    </span>
                  ) : null}
                  {inspection.sourceBundleName !== undefined ? (
                    <TruncatedText
                      className="max-w-52 font-medium text-foreground"
                      text={inspection.sourceBundleName}
                    />
                  ) : null}
                  <span className="text-muted tabular-nums">
                    {txtSplitPreview !== null
                      ? `${txtSplitPreview.chapters.length} 章`
                      : `${inspection.items.length} 话`}{' '}
                    · {inspection.totalFiles} 个文件 · {formatByteSize(inspection.totalBytes)}
                  </span>
                </div>

                <Button
                  isDisabled={isBusy}
                  size="sm"
                  type="button"
                  variant="tertiary"
                  onPress={resetInspection}
                >
                  <RotateCcw aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                  重新选择
                </Button>
              </div>

              {inspection.ignoredSystemFilesCount > 0 ? (
                <p className="text-xs text-muted tabular-nums">
                  已静默过滤 {inspection.ignoredSystemFilesCount} 个系统噪音文件
                </p>
              ) : null}

              {inspection.errors.length > 0 ? (
                <div
                  className="
                    flex flex-col gap-1.5 rounded-xl border border-danger/25 bg-danger-soft px-3.5
                    py-3 text-xs text-danger-soft-foreground
                  "
                  data-testid="preflight-errors"
                  role="alert"
                >
                  <div className="flex items-center gap-1.5 font-medium">
                    <XCircle aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
                    <span>发现 {inspection.errors.length} 项阻断问题，无法继续提交</span>
                  </div>
                  <ul className="list-disc space-y-1 pl-5">
                    {inspection.errors.map((issue, idx) => (
                      <li key={`${issue.code}-${issue.path ?? idx}`}>
                        {issue.message}
                        {issue.path !== undefined ? (
                          <span className="ml-1 opacity-75">（{issue.path}）</span>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {visibleWarnings.length > 0 ? (
                <div
                  className="
                    flex flex-col gap-1.5 rounded-xl border border-warning/35 bg-warning/10 px-3.5
                    py-2.5 text-xs text-foreground
                  "
                >
                  <div className="flex items-center gap-1.5 font-medium text-warning">
                    <AlertTriangle
                      aria-hidden="true"
                      className="size-3.5 shrink-0"
                      strokeWidth={1.75}
                    />
                    <span>体检提醒（{visibleWarnings.length}）</span>
                  </div>
                  <ul className="list-disc space-y-0.5 pl-5 text-muted">
                    {visibleWarnings.map((warning, idx) => (
                      <li key={`${warning.code}-${warning.path ?? idx}`}>{warning.message}</li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {inspection.conflicts.length > 0 ? (
                <DualFormatConflictPanel
                  choices={conflictChoices}
                  conflicts={inspection.conflicts}
                  isBusy={isBusy}
                  onResolveAll={handleResolveAllConflicts}
                  onResolveOne={(conflictId, choice) =>
                    setConflictChoices((prev) => ({ ...prev, [conflictId]: choice }))
                  }
                />
              ) : null}

              {txtSplitPreview !== null ? (
                <TxtSplitPreviewPanel
                  isBusy={isBusy}
                  isPatternDirty={isTxtPatternDirty}
                  isPreviewing={isPreviewingTxt}
                  pattern={txtPattern}
                  preview={txtSplitPreview}
                  onPatternChange={setTxtPattern}
                  onPreviewPattern={(pattern) => void runPreviewTxtSplit(pattern)}
                />
              ) : null}

              {inspection.items.length > 0 && txtSplitPreview === null ? (
                <InspectionItemsList
                  isBusy={isBusy}
                  isInboxMode={!isWorkMode}
                  isReplaceMode={isReplaceMode}
                  items={inspection.items}
                  selectedIds={selectedIds}
                  onToggleAll={handleToggleAllItems}
                  onToggleItem={handleToggleItem}
                />
              ) : null}

              {isWorkMode && delivery !== null ? (
                <DeliveryOptionsPanel
                  context={context}
                  delivery={delivery}
                  flaggedTailPageCount={inspection.flaggedTailPageCount}
                  isBusy={isBusy}
                  onAutoPromoteChange={setRawAutoPromote}
                  onAutoPublishChange={setRawAutoPublish}
                  onPublishWorkChange={setRawPublishWork}
                />
              ) : null}

              {commitError !== null ? <FormAlertBanner message={commitError} /> : null}
            </div>
          )}
        </div>
      </Modal.Body>

      <Modal.Footer className="border-t border-separator pt-3">
        <Button isDisabled={isBusy} size="sm" type="button" variant="tertiary" onPress={onClose}>
          取消
        </Button>
        <Button
          isDisabled={!canSubmit}
          isPending={isSubmitting}
          size="sm"
          type="button"
          variant="primary"
          onPress={() => void handleCommit()}
        >
          {({ isPending }) =>
            isPending ? (
              <>
                <Spinner color="current" size="sm" />
                <span>提交中…</span>
              </>
            ) : (
              <>
                <Sparkles aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                <span>{isWorkMode ? '开始上传' : '全部传入暂存区'}</span>
              </>
            )
          }
        </Button>
      </Modal.Footer>
    </>
  );
};

export const UploadPreFlightDialog = () => {
  const isOpen = useUploadDialogStore((state) => state.isOpen);
  const sessionId = useUploadDialogStore((state) => state.sessionId);
  const context = useUploadDialogStore((state) => state.context);
  const initialInspection = useUploadDialogStore((state) => state.initialInspection);
  const close = useUploadDialogStore((state) => state.close);
  const [busySessionId, setBusySessionId] = useState<number | null>(null);
  const [settledInitialSessionId, setSettledInitialSessionId] = useState<number | null>(null);
  // 退出过渡期保活末次上下文，避免 HeroUI Modal 退场动画期间提前卸载弹窗内容。
  const [cachedContext, setCachedContext] = useState<UploadDialogContext | null>(context);
  if (context !== null && context !== cachedContext) {
    setCachedContext(context);
  }

  const effectiveOpen = isOpen && context !== null;
  const displayContext = context ?? cachedContext;
  const isInitialInspecting =
    effectiveOpen && initialInspection !== null && settledInitialSessionId !== sessionId;
  const isBusy = effectiveOpen && (busySessionId === sessionId || isInitialInspecting);

  const handleOpenChange = (nextOpen: boolean): void => {
    if (!nextOpen && !isBusy) {
      close();
    }
  };

  return (
    <Modal.Backdrop
      isDismissable={!isBusy}
      isKeyboardDismissDisabled={isBusy}
      isOpen={effectiveOpen}
      variant="blur"
      onOpenChange={handleOpenChange}
    >
      <Modal.Container placement="center" size="lg">
        <Modal.Dialog
          className="
            flex max-h-[88dvh] flex-col
            sm:max-w-185
          "
          data-testid="upload-preflight-dialog"
        >
          {displayContext !== null ? (
            <UploadPreFlightBody
              key={sessionId}
              context={displayContext}
              initialInspection={initialInspection}
              isBusy={isBusy}
              sessionId={sessionId}
              onBusyChange={(busy) =>
                setBusySessionId((prev) => (busy ? sessionId : prev === sessionId ? null : prev))
              }
              onClose={close}
              onInitialInspectionSettled={setSettledInitialSessionId}
            />
          ) : null}
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
};
