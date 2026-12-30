import { Button, Label, Modal, Radio, RadioGroup, TextArea, TextField, toast } from '@heroui/react';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  BookOpen,
  Check,
  ClipboardPaste,
  Copy,
  Eraser,
  Sparkles,
} from 'lucide-react';
import { useState } from 'react';

import { StatusBadge } from '@/components/StatusBadge';
import type { StatusBadgeTone } from '@/components/StatusBadge';
import { useCopyFeedback } from '@/hooks/useCopyFeedback';
import { useDialogOpenSession } from '@/hooks/useDialogOpenSession';
import { orpc } from '@/lib/orpc/client';
import { cn } from '@/lib/tv';

import type { WorkFormValues } from './work-form.schema';
import {
  buildWorkQuickFillExample,
  parseWorkQuickFillText,
  planWorkQuickFillApply,
  WORK_QUICK_FILL_FIELD_GUIDE,
  WORK_QUICK_FILL_TEMPLATE,
} from './work-quick-fill';
import type {
  QuickFillApplyPlan,
  QuickFillConflictPolicy,
  QuickFillFieldKey,
  QuickFillPlanAction,
} from './work-quick-fill';

export interface WorkQuickFillDialogProps {
  open: boolean;
  currentValues: WorkFormValues;
  manuallyEditedFields: ReadonlySet<QuickFillFieldKey>;
  onOpenChange: (open: boolean) => void;
  onApply: (plan: QuickFillApplyPlan) => void;
}

interface ActionBadgeMeta {
  readonly label: string;
  readonly tone: StatusBadgeTone;
}

const ACTION_BADGE_META: Readonly<Record<QuickFillPlanAction, ActionBadgeMeta>> = {
  fill: { label: '将填入', tone: 'success' },
  overwrite: { label: '将覆盖原值', tone: 'warning' },
  skip: { label: '跳过（保留手动修改）', tone: 'warning' },
  unchanged: { label: '与当前一致', tone: 'neutral' },
  error: { label: '格式有误', tone: 'danger' },
};

const isConflictPolicy = (value: string): value is QuickFillConflictPolicy =>
  value === 'skip' || value === 'overwrite';

interface WorkQuickFillDialogBodyProps {
  currentValues: WorkFormValues;
  manuallyEditedFields: ReadonlySet<QuickFillFieldKey>;
  onClose: () => void;
  onApply: (plan: QuickFillApplyPlan) => void;
}

const WorkQuickFillDialogBody = ({
  currentValues,
  manuallyEditedFields,
  onClose,
  onApply,
}: WorkQuickFillDialogBodyProps) => {
  const [rawText, setRawText] = useState('');
  const [conflictPolicy, setConflictPolicy] = useState<QuickFillConflictPolicy>('skip');
  const [guideOpen, setGuideOpen] = useState(false);
  const copyFeedback = useCopyFeedback<'template'>();

  const tagsQuery = useQuery(orpc.admin.tags.listAll.queryOptions());
  const allTags = tagsQuery.data ?? [];
  const tagsReady = !tagsQuery.isPending && !tagsQuery.isError;

  const parseResult = parseWorkQuickFillText(rawText, {
    tags: allTags,
    tagsReady,
    tagsError: tagsQuery.isError,
  });

  const plan = planWorkQuickFillApply({
    parseResult,
    currentValues,
    manuallyEditedFields,
    conflictPolicy,
    tags: allTags,
  });

  const handleCopyTemplate = async (): Promise<void> => {
    const ok = await copyFeedback.copy('template', WORK_QUICK_FILL_TEMPLATE);
    if (ok) {
      toast.success('已复制标准模板');
    } else {
      toast.warning('复制失败，请手动复制格式模板');
    }
  };

  const handleInsertExample = (): void => {
    setRawText(buildWorkQuickFillExample(allTags));
  };

  const handleConfirmApply = (): void => {
    if (plan.appliedCount === 0) {
      return;
    }
    onApply(plan);
    onClose();
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Modal.CloseTrigger />
      <Modal.Header>
        <Modal.Icon className="bg-accent-soft text-accent-soft-foreground">
          <ClipboardPaste aria-hidden="true" className="size-5" strokeWidth={1.75} />
        </Modal.Icon>
        <Modal.Heading>一键填充作品资料</Modal.Heading>
      </Modal.Header>

      <Modal.Body className="studio-scrollbar py-4">
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted">
              按「字段：值」逐行粘贴即可批量填入，支持从文档、表格或群消息直接复制。
            </p>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                size="sm"
                type="button"
                variant="secondary"
                onPress={() => void handleCopyTemplate()}
              >
                {copyFeedback.copiedKey === 'template' ? (
                  <>
                    <Check aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                    <span>已复制模板</span>
                  </>
                ) : (
                  <>
                    <Copy aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                    <span>复制模板</span>
                  </>
                )}
              </Button>
              <Button size="sm" type="button" variant="secondary" onPress={handleInsertExample}>
                <Sparkles aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                <span>填入示例</span>
              </Button>
              <Button
                aria-expanded={guideOpen}
                size="sm"
                type="button"
                variant="tertiary"
                onPress={() => setGuideOpen((prev) => !prev)}
              >
                <BookOpen aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                <span>{guideOpen ? '收起格式说明' : '格式说明'}</span>
              </Button>
            </div>
          </div>

          {guideOpen ? (
            <div className="rounded-xl border border-separator bg-surface-secondary/50 p-3.5">
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-foreground">支持的字段与格式约定</span>
                <span className="text-xs text-muted">
                  支持全角/半角冒号、Tab 分隔及【字段】写法；简介自动吸收后续多行
                </span>
              </div>
              <div
                className="
                  grid grid-cols-1 gap-x-4 gap-y-1.5 text-xs
                  sm:grid-cols-2
                "
              >
                {WORK_QUICK_FILL_FIELD_GUIDE.map((item) => (
                  <div key={item.label} className="flex items-baseline gap-1.5">
                    <span className="shrink-0 font-medium text-foreground">{item.label}</span>
                    <span className="text-muted">
                      （{item.aliases}）· {item.hint}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          <div
            className="
              grid grid-cols-1 items-start gap-4
              lg:grid-cols-2
            "
          >
            <div className="flex flex-col gap-2">
              <TextField
                fullWidth
                name="work-quick-fill-text"
                value={rawText}
                onChange={setRawText}
              >
                <div className="flex items-center justify-between gap-2">
                  <Label>粘贴文本</Label>
                  <Button
                    isDisabled={rawText.length === 0}
                    size="sm"
                    type="button"
                    variant="tertiary"
                    onPress={() => setRawText('')}
                  >
                    <Eraser aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                    <span>清空</span>
                  </Button>
                </div>
                <TextArea
                  fullWidth
                  placeholder={WORK_QUICK_FILL_TEMPLATE}
                  rows={13}
                  variant="secondary"
                />
              </TextField>
            </div>

            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-medium text-foreground">解析预览</span>
                {!parseResult.isEmpty ? (
                  <div className="flex flex-wrap items-center gap-1.5 tabular-nums">
                    <StatusBadge tone={plan.appliedCount > 0 ? 'success' : 'neutral'}>
                      将填入 {plan.appliedCount} 项
                    </StatusBadge>
                    {plan.conflictCount > 0 ? (
                      <StatusBadge tone="warning">冲突 {plan.conflictCount} 项</StatusBadge>
                    ) : null}
                    {plan.errorCount > 0 ? (
                      <StatusBadge tone="danger">错误 {plan.errorCount} 项</StatusBadge>
                    ) : null}
                  </div>
                ) : null}
              </div>

              {plan.conflictCount > 0 ? (
                <section
                  aria-label="手动修改冲突提示"
                  className="
                    flex flex-col gap-2.5 rounded-xl border border-warning/35 bg-warning-soft/35 p-3
                  "
                >
                  <div className="flex items-start gap-2 text-xs text-warning-soft-foreground">
                    <AlertTriangle
                      aria-hidden="true"
                      className="mt-0.5 size-4 shrink-0"
                      strokeWidth={1.75}
                    />
                    <span>
                      检测到 {plan.conflictCount} 个字段已被手动修改，默认跳过不覆盖，可按需切换：
                    </span>
                  </div>
                  <RadioGroup
                    aria-label="手动修改冲突处理方式"
                    orientation="horizontal"
                    value={conflictPolicy}
                    variant="secondary"
                    onChange={(nextValue) => {
                      if (isConflictPolicy(nextValue)) {
                        setConflictPolicy(nextValue);
                      }
                    }}
                  >
                    <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                      <Radio className="whitespace-nowrap" value="skip">
                        <Radio.Content>
                          <Radio.Control className="border border-border">
                            <Radio.Indicator />
                          </Radio.Control>
                          跳过不覆盖
                        </Radio.Content>
                      </Radio>
                      <Radio className="whitespace-nowrap" value="overwrite">
                        <Radio.Content>
                          <Radio.Control className="border border-border">
                            <Radio.Indicator />
                          </Radio.Control>
                          强制覆盖
                        </Radio.Content>
                      </Radio>
                    </div>
                  </RadioGroup>
                </section>
              ) : null}

              {parseResult.warnings.length > 0 ? (
                <div
                  className="
                    flex flex-col gap-1 rounded-xl border border-warning/30 bg-warning-soft/25 px-3
                    py-2.5 text-xs text-warning-soft-foreground
                  "
                >
                  {parseResult.warnings.map((warning) => (
                    <p key={warning}>{warning}</p>
                  ))}
                </div>
              ) : null}

              {parseResult.isEmpty ? (
                <div
                  className="
                    flex min-h-56 items-center justify-center rounded-xl border border-dashed
                    border-border/80 bg-surface-secondary/30 p-5 text-center text-xs/relaxed
                    text-muted
                  "
                >
                  在左侧粘贴统一格式的文本，此处将实时展示解析结果、字段校验与冲突提示。
                </div>
              ) : plan.items.length === 0 ? (
                <div
                  className="
                    flex min-h-40 items-center justify-center rounded-xl border border-danger/25
                    bg-danger-soft/20 p-4 text-center text-xs/relaxed text-danger
                  "
                  role="alert"
                >
                  未识别到可填入的作品字段，请使用「字段：值」格式或点击上方「填入示例」参考模板。
                </div>
              ) : (
                <ul className="flex flex-col gap-2">
                  {plan.items.map(({ entry, action, hasConflict, currentDisplayValue }) => {
                    const badge = ACTION_BADGE_META[action];
                    return (
                      <li
                        key={entry.field}
                        className={cn(
                          'flex flex-col gap-1.5 rounded-xl border px-3 py-2.5 text-xs',
                          action === 'error'
                            ? 'border-danger/30 bg-danger-soft/15'
                            : hasConflict
                              ? 'border-warning/35 bg-warning-soft/15'
                              : 'border-separator bg-surface-secondary/30',
                        )}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-medium text-foreground">{entry.label}</span>
                          <StatusBadge className="whitespace-nowrap" tone={badge.tone}>
                            {badge.label}
                          </StatusBadge>
                        </div>

                        {action === 'error' && entry.error !== undefined ? (
                          <p className="text-danger" role="alert">
                            {entry.error}
                          </p>
                        ) : hasConflict && currentDisplayValue !== null ? (
                          <div className="flex flex-col gap-1 text-muted">
                            <p className="wrap-break-word whitespace-pre-wrap">
                              当前：{currentDisplayValue}
                            </p>
                            <p className="wrap-break-word whitespace-pre-wrap text-foreground">
                              文本：{entry.displayValue}
                            </p>
                          </div>
                        ) : (
                          <p className="wrap-break-word whitespace-pre-wrap text-foreground">
                            {entry.displayValue}
                          </p>
                        )}

                        {entry.warnings.map((warning) => (
                          <p key={warning} className="text-warning-soft-foreground">
                            {warning}
                          </p>
                        ))}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        </div>
      </Modal.Body>

      <Modal.Footer className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs text-muted">
          {plan.errorCount > 0 && plan.appliedCount > 0
            ? `格式有误的 ${plan.errorCount} 个字段将跳过，其余 ${plan.appliedCount} 项可直接填入`
            : plan.appliedCount === 0 && !parseResult.isEmpty && plan.skippedCount > 0
              ? '当前所有变更字段均已跳过，可切换为「强制覆盖」后填入'
              : null}
        </div>
        <div className="flex items-center gap-2">
          <Button type="button" variant="tertiary" onPress={onClose}>
            取消
          </Button>
          <Button
            isDisabled={plan.appliedCount === 0}
            type="button"
            variant="primary"
            onPress={handleConfirmApply}
          >
            {plan.appliedCount > 0 ? `确认填充（${plan.appliedCount} 项）` : '确认填充'}
          </Button>
        </div>
      </Modal.Footer>
    </div>
  );
};

export const WorkQuickFillDialog = ({
  open,
  currentValues,
  manuallyEditedFields,
  onOpenChange,
  onApply,
}: WorkQuickFillDialogProps) => {
  const openSession = useDialogOpenSession(open);

  return (
    <Modal.Backdrop isOpen={open} variant="blur" onOpenChange={onOpenChange}>
      <Modal.Container placement="center" size="lg">
        <Modal.Dialog
          className="
            max-h-[88dvh]
            sm:max-w-210
          "
        >
          <WorkQuickFillDialogBody
            key={openSession}
            currentValues={currentValues}
            manuallyEditedFields={manuallyEditedFields}
            onApply={onApply}
            onClose={() => onOpenChange(false)}
          />
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
};
