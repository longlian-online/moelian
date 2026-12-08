import { Button, Checkbox, Input, Label, Radio, RadioGroup, TextField } from '@heroui/react';

import { TruncatedText } from '@/components/TruncatedText';
import { formatByteSize } from '@/lib/format';
import { ContentType, PublishStatus } from '@moelian/contracts/common';
import { DEFAULT_TXT_SPLIT_REGEX_SOURCE } from '@moelian/upload-engine/client';
import type {
  ConflictFormatChoice,
  DualFormatConflict,
  InspectionItem,
  TxtSplitPreview,
} from '@moelian/upload-engine/client';

import type { WorkUploadDialogContext } from './upload-dialog.store';

export interface DerivedDeliveryOptions {
  readonly autoPromote: boolean;
  readonly autoPublish: boolean;
  readonly publishWork: boolean;
  readonly isReplacingPublished: boolean;
}

export const resolveDeliveryOptions = (
  context: WorkUploadDialogContext,
  rawAutoPromote: boolean,
  rawAutoPublish: boolean,
  rawPublishWork: boolean,
): DerivedDeliveryOptions => {
  const isReplacingPublished = context.replaceChapter?.status === PublishStatus.Published;
  const autoPromote = rawAutoPromote;
  const autoPublish = autoPromote ? (isReplacingPublished ? true : rawAutoPublish) : false;
  const publishWork =
    autoPromote &&
    !isReplacingPublished &&
    autoPublish &&
    context.workStatus === PublishStatus.Draft
      ? rawPublishWork
      : false;
  return { autoPromote, autoPublish, publishWork, isReplacingPublished };
};

const isConflictChoice = (value: string): value is ConflictFormatChoice =>
  value === 'docx' || value === 'txt';

export interface DualFormatConflictPanelProps {
  readonly conflicts: ReadonlyArray<DualFormatConflict>;
  readonly choices: Readonly<Record<string, ConflictFormatChoice>>;
  readonly isBusy: boolean;
  readonly onResolveAll: (choice: ConflictFormatChoice) => void;
  readonly onResolveOne: (conflictId: string, choice: ConflictFormatChoice) => void;
}

export const DualFormatConflictPanel = ({
  conflicts,
  choices,
  isBusy,
  onResolveAll,
  onResolveOne,
}: DualFormatConflictPanelProps) => (
  <section
    className="flex flex-col gap-3 rounded-xl border border-warning/40 bg-surface p-3.5"
    data-testid="preflight-conflicts"
  >
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="text-xs font-semibold text-foreground">
        同章 .txt / .docx 双格式冲突（需择一保留）
      </span>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          isDisabled={isBusy}
          size="sm"
          type="button"
          variant="secondary"
          onPress={() => onResolveAll('docx')}
        >
          全部保留 DOCX（含插图）
        </Button>
        <Button
          isDisabled={isBusy}
          size="sm"
          type="button"
          variant="tertiary"
          onPress={() => onResolveAll('txt')}
        >
          全部保留 TXT
        </Button>
      </div>
    </div>

    <div className="flex flex-col gap-2.5">
      {conflicts.map((conflict) => {
        const selectedChoice = choices[conflict.conflictId] ?? '';
        return (
          <div
            key={conflict.conflictId}
            className="
              flex flex-col gap-1.5 rounded-lg border border-separator bg-surface-secondary/40 px-3
              py-2.5
            "
          >
            <RadioGroup
              aria-label={`选择 ${conflict.title} 保留格式`}
              isDisabled={isBusy}
              name={`conflict-${conflict.conflictId}`}
              orientation="horizontal"
              value={selectedChoice}
              variant="secondary"
              onChange={(nextValue) => {
                if (isConflictChoice(nextValue)) {
                  onResolveOne(conflict.conflictId, nextValue);
                }
              }}
            >
              <Label className="text-xs font-medium text-foreground">{conflict.title}</Label>
              <div className="flex flex-wrap gap-4 pt-1 text-xs">
                <Radio value="docx">
                  <Radio.Content>
                    <Radio.Control className="border border-border">
                      <Radio.Indicator />
                    </Radio.Control>
                    DOCX（{conflict.docxFileName} · {formatByteSize(conflict.docxSize)}）
                  </Radio.Content>
                </Radio>
                <Radio value="txt">
                  <Radio.Content>
                    <Radio.Control className="border border-border">
                      <Radio.Indicator />
                    </Radio.Control>
                    TXT（{conflict.txtFileName} · {formatByteSize(conflict.txtSize)}）
                  </Radio.Content>
                </Radio>
              </div>
            </RadioGroup>
          </div>
        );
      })}
    </div>
  </section>
);

export interface TxtSplitPreviewPanelProps {
  readonly preview: TxtSplitPreview;
  readonly pattern: string;
  readonly isPatternDirty: boolean;
  readonly isBusy: boolean;
  readonly isPreviewing: boolean;
  readonly onPatternChange: (pattern: string) => void;
  readonly onPreviewPattern: (pattern: string) => void;
}

export const TxtSplitPreviewPanel = ({
  preview,
  pattern,
  isPatternDirty,
  isBusy,
  isPreviewing,
  onPatternChange,
  onPreviewPattern,
}: TxtSplitPreviewPanelProps) => (
  <section
    className="flex flex-col gap-3 rounded-xl border border-separator bg-surface p-3.5"
    data-testid="preflight-txt-split"
  >
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
      <TruncatedText
        className="font-semibold text-foreground"
        text={`长篇 TXT 正则分章预览 · ${preview.sourceFileName}`}
        wrapperClassName="min-w-0 flex-1"
      />
      <span className="shrink-0 rounded-full bg-surface-secondary px-2 py-0.5 text-muted">
        编码：{preview.detectedEncoding} · 共 {preview.chapters.length} 章
      </span>
    </div>

    <div className="flex flex-col gap-2">
      <TextField
        fullWidth
        isDisabled={isBusy || isPreviewing}
        isInvalid={!preview.isValidPattern}
        name="txt-split-regex"
        value={pattern}
        onChange={onPatternChange}
      >
        <Label className="text-xs">分章正则表达式</Label>
        <Input placeholder="留空表示整本作为单章" variant="secondary" />
      </TextField>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          isDisabled={isBusy}
          isPending={isPreviewing}
          size="sm"
          type="button"
          variant="secondary"
          onPress={() => onPreviewPattern(pattern)}
        >
          重新预览
        </Button>
        <Button
          isDisabled={isBusy || isPreviewing}
          size="sm"
          type="button"
          variant="tertiary"
          onPress={() => {
            onPatternChange(DEFAULT_TXT_SPLIT_REGEX_SOURCE);
            onPreviewPattern(DEFAULT_TXT_SPLIT_REGEX_SOURCE);
          }}
        >
          恢复默认
        </Button>
        <Button
          isDisabled={isBusy || isPreviewing}
          size="sm"
          type="button"
          variant="tertiary"
          onPress={() => {
            onPatternChange('');
            onPreviewPattern('');
          }}
        >
          整本不分章
        </Button>
      </div>
    </div>

    {isPatternDirty ? (
      <p className="text-xs text-warning">
        正则表达式已修改，请先点击「重新预览」确认分章结果后再提交。
      </p>
    ) : null}

    {!preview.isValidPattern ? (
      <p className="text-xs text-danger">{preview.patternError ?? '正则表达式语法无效'}</p>
    ) : (
      <div className="studio-scrollbar max-h-44 space-y-1.5 overflow-y-auto pr-1">
        {preview.chapters.map((chapter) => (
          <div
            key={`${chapter.index}-${chapter.title}`}
            className="
              rounded-lg border border-separator/80 bg-surface-secondary/35 px-3 py-2 text-xs
            "
          >
            <div className="flex items-center justify-between gap-2">
              <TruncatedText
                className="font-medium text-foreground"
                text={chapter.title}
                wrapperClassName="min-w-0 flex-1"
              />
              <span className="shrink-0 text-muted tabular-nums">
                {chapter.charCount.toLocaleString('zh-CN')} 字
              </span>
            </div>
            {chapter.previewText.length > 0 ? (
              <TruncatedText className="mt-0.5 text-muted" text={chapter.previewText} />
            ) : null}
          </div>
        ))}
      </div>
    )}
  </section>
);

export interface InspectionItemsListProps {
  readonly items: ReadonlyArray<InspectionItem>;
  readonly selectedIds: ReadonlySet<string>;
  readonly isInboxMode: boolean;
  readonly isReplaceMode: boolean;
  readonly isBusy: boolean;
  readonly onToggleAll: (checked: boolean) => void;
  readonly onToggleItem: (itemId: string, checked: boolean) => void;
}

export const InspectionItemsList = ({
  items,
  selectedIds,
  isInboxMode,
  isReplaceMode,
  isBusy,
  onToggleAll,
  onToggleItem,
}: InspectionItemsListProps) => {
  const allSelected = items.length > 0 && selectedIds.size === items.length;
  const someSelected = selectedIds.size > 0 && !allSelected;

  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        {!isReplaceMode && items.length > 1 ? (
          <Checkbox
            isDisabled={isBusy}
            isIndeterminate={someSelected}
            isSelected={allSelected}
            variant="secondary"
            onChange={onToggleAll}
          >
            <Checkbox.Content className="text-xs font-medium text-foreground">
              <Checkbox.Control className="border border-border">
                <Checkbox.Indicator />
              </Checkbox.Control>
              全选 / 取消全选（已选 {selectedIds.size} / {items.length}）
            </Checkbox.Content>
          </Checkbox>
        ) : (
          <span className="text-xs font-medium text-foreground">待上传章节（{items.length}）</span>
        )}
      </div>

      <div className="studio-scrollbar max-h-56 space-y-1.5 overflow-y-auto pr-1">
        {items.map((item) => {
          const checked = selectedIds.has(item.itemId);
          const unitCountLabel =
            item.contentType === ContentType.Manga
              ? `${item.fileCount} 页`
              : `${item.fileCount} 文件`;
          const metaSummary =
            isInboxMode && item.suggestedMeta !== undefined
              ? [item.suggestedMeta.workTitle, item.suggestedMeta.author, item.suggestedMeta.group]
                  .filter((part): part is string => part !== undefined)
                  .join(' · ')
              : '';
          return (
            <div
              key={item.itemId}
              className="
                flex items-center justify-between gap-3 rounded-xl border border-separator
                bg-surface px-3 py-2 text-xs
              "
            >
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                {!isReplaceMode ? (
                  <Checkbox
                    aria-label={`选择章节 ${item.title}`}
                    isDisabled={isBusy}
                    isSelected={checked}
                    variant="secondary"
                    onChange={(nextChecked) => onToggleItem(item.itemId, nextChecked)}
                  >
                    <Checkbox.Content>
                      <Checkbox.Control className="border border-border">
                        <Checkbox.Indicator />
                      </Checkbox.Control>
                    </Checkbox.Content>
                  </Checkbox>
                ) : null}

                <div className="min-w-0 flex-1">
                  <TruncatedText className="font-medium text-foreground" text={item.title} />
                  {metaSummary.length > 0 ? (
                    <TruncatedText className="mt-0.5 text-2xs text-muted" text={metaSummary} />
                  ) : null}
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-2 tabular-nums">
                {item.flaggedTailPageCount > 0 ? (
                  <span
                    className="
                      rounded-full bg-warning/15 px-2 py-0.5 text-2xs font-medium text-warning
                    "
                  >
                    疑似尾页 {item.flaggedTailPageCount}
                  </span>
                ) : null}
                <span className="text-muted">
                  {unitCountLabel} · {formatByteSize(item.totalBytes)}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
};

export interface DeliveryOptionsPanelProps {
  readonly context: WorkUploadDialogContext;
  readonly delivery: DerivedDeliveryOptions;
  readonly flaggedTailPageCount: number;
  readonly isBusy: boolean;
  readonly onAutoPromoteChange: (next: boolean) => void;
  readonly onAutoPublishChange: (next: boolean) => void;
  readonly onPublishWorkChange: (next: boolean) => void;
}

export const DeliveryOptionsPanel = ({
  context,
  delivery,
  flaggedTailPageCount,
  isBusy,
  onAutoPromoteChange,
  onAutoPublishChange,
  onPublishWorkChange,
}: DeliveryOptionsPanelProps) => (
  <section
    className="flex flex-col gap-3 rounded-xl border border-separator bg-surface-secondary/35 p-3.5"
    data-testid="preflight-delivery-options"
  >
    <RadioGroup
      isDisabled={isBusy}
      name="delivery-mode"
      orientation="horizontal"
      value={delivery.autoPromote ? 'direct' : 'staging'}
      variant="secondary"
      onChange={(nextValue) => onAutoPromoteChange(nextValue === 'direct')}
    >
      <Label className="text-xs font-semibold text-foreground">交付方式</Label>
      <div className="flex flex-wrap gap-5 pt-1 text-xs">
        <Radio value="direct">
          <Radio.Content>
            <Radio.Control className="border border-border">
              <Radio.Indicator />
            </Radio.Control>
            无误直接入库
          </Radio.Content>
        </Radio>
        <Radio value="staging">
          <Radio.Content>
            <Radio.Control className="border border-border">
              <Radio.Indicator />
            </Radio.Control>
            先传暂存再核对
          </Radio.Content>
        </Radio>
      </div>
    </RadioGroup>

    {flaggedTailPageCount > 0 && context.replaceChapter === undefined ? (
      <p className="text-xs text-muted">
        因检测到疑似尾页，已默认选中「先传暂存再核对」，方便入库前云端快速剔除。
      </p>
    ) : null}

    {delivery.autoPromote ? (
      delivery.isReplacingPublished ? (
        <p className="text-xs text-muted">目标章节已发布，替换入库后将同步保持线上可见。</p>
      ) : (
        <div className="flex flex-col gap-2 pl-1">
          <Checkbox
            isDisabled={isBusy}
            isSelected={delivery.autoPublish}
            variant="secondary"
            onChange={onAutoPublishChange}
          >
            <Checkbox.Content className="text-xs text-foreground">
              <Checkbox.Control className="border border-border">
                <Checkbox.Indicator />
              </Checkbox.Control>
              入库后立即发布章节
            </Checkbox.Content>
          </Checkbox>

          {delivery.autoPublish && context.workStatus === PublishStatus.Draft ? (
            <div className="pl-6">
              <Checkbox
                isDisabled={isBusy}
                isSelected={delivery.publishWork}
                variant="secondary"
                onChange={onPublishWorkChange}
              >
                <Checkbox.Content className="text-xs text-foreground">
                  <Checkbox.Control className="border border-border">
                    <Checkbox.Indicator />
                  </Checkbox.Control>
                  同时点亮上架《{context.workTitle}》
                </Checkbox.Content>
              </Checkbox>
            </div>
          ) : null}
        </div>
      )
    ) : null}
  </section>
);
