import { Button, Modal, toast } from '@heroui/react';
import { Check, ChevronLeft, ChevronRight, Clock, Copy, Mail, UserRound } from 'lucide-react';
import { useState } from 'react';

import { StatusBadge } from '@/components/StatusBadge';
import { useCopyFeedback } from '@/lib/ui-hooks';
import type { AdminFeedbackListItem } from '@moelian/contracts/admin';
import { formatSiteDateTime } from '@moelian/contracts/common';

export interface FeedbackDetailDialogProps {
  readonly item: AdminFeedbackListItem | null;
  readonly onClose: () => void;
  readonly positionLabel?: string;
  readonly canPrev?: boolean;
  readonly canNext?: boolean;
  readonly onPrev?: () => void;
  readonly onNext?: () => void;
}

const countUnicodeChars = (value: string): number => {
  let count = 0;
  for (const _char of value) {
    count += 1;
  }
  return count;
};

export const FeedbackDetailDialog = ({
  item,
  onClose,
  positionLabel,
  canPrev = false,
  canNext = false,
  onPrev,
  onNext,
}: FeedbackDetailDialogProps) => {
  // 退出过渡期保留末次快照，避免过早卸载内容打断 HeroUI 退场动画与焦点恢复。
  const [cachedItem, setCachedItem] = useState<AdminFeedbackListItem | null>(item);
  if (item !== null && item !== cachedItem) {
    setCachedItem(item);
  }

  const { copiedKey, copy } = useCopyFeedback<string>();
  const displayItem = item ?? cachedItem;
  const isOpen = item !== null;

  const contact = displayItem?.contact?.trim() ?? '';
  const hasContact = contact.length > 0;
  const charCount = displayItem !== null ? countUnicodeChars(displayItem.content) : 0;
  const contactCopyKey = displayItem !== null ? `contact:${displayItem.id}` : '';
  const contentCopyKey = displayItem !== null ? `content:${displayItem.id}` : '';
  const contactCopied = contactCopyKey.length > 0 && copiedKey === contactCopyKey;
  const contentCopied = contentCopyKey.length > 0 && copiedKey === contentCopyKey;
  const showPager = onPrev !== undefined || onNext !== undefined;

  const handleCopyContact = async (): Promise<void> => {
    if (!hasContact || contactCopyKey.length === 0) {
      return;
    }
    const ok = await copy(contactCopyKey, contact);
    if (!ok) {
      toast.danger('复制失败，请手动复制');
      return;
    }
    toast.success('已复制联系方式');
  };

  const handleCopyContent = async (): Promise<void> => {
    if (displayItem === null || contentCopyKey.length === 0) {
      return;
    }
    const ok = await copy(contentCopyKey, displayItem.content);
    if (!ok) {
      toast.danger('复制失败，请手动复制');
      return;
    }
    toast.success('已复制来信正文');
  };

  return (
    <Modal.Backdrop
      isDismissable
      isOpen={isOpen}
      variant="blur"
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
    >
      <Modal.Container placement="center" size="lg">
        <Modal.Dialog
          className="
            flex max-h-[82dvh] flex-col
            sm:max-w-150
          "
          data-testid="feedback-detail-dialog"
        >
          <Modal.CloseTrigger />
          {displayItem !== null ? (
            <>
              <Modal.Header
                className="
                  flex flex-row items-center gap-3 border-b border-separator/80 pr-8 pb-3.5
                "
              >
                <Modal.Icon className="bg-accent-soft text-accent-soft-foreground">
                  <Mail aria-hidden="true" className="size-4" strokeWidth={1.75} />
                </Modal.Icon>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Modal.Heading>读者来信</Modal.Heading>
                    <span className="text-xs font-medium text-muted tabular-nums">
                      #{displayItem.id}
                    </span>
                    <StatusBadge tone={hasContact ? 'accent' : 'neutral'}>
                      {hasContact ? '留有联系方式' : '匿名来信'}
                    </StatusBadge>
                  </div>
                  <div
                    className="
                      mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted
                      tabular-nums
                    "
                  >
                    <span className="inline-flex items-center gap-1">
                      <Clock aria-hidden="true" className="size-3 opacity-75" strokeWidth={1.75} />
                      <time dateTime={displayItem.createdAt}>
                        {formatSiteDateTime(displayItem.createdAt, 'second')}
                      </time>
                    </span>
                    <span>共 {charCount.toLocaleString('zh-CN')} 字</span>
                    {positionLabel !== undefined ? <span>{positionLabel}</span> : null}
                  </div>
                </div>
              </Modal.Header>

              <Modal.Body className="m-0 mt-0! studio-scrollbar px-0 py-4">
                <div className="flex flex-col gap-4">
                  <article className="rounded-2xl border border-border/70 bg-background/70 px-5 py-4">
                    <p
                      className="
                        text-sm/7 wrap-break-word whitespace-pre-wrap text-foreground select-text
                      "
                    >
                      {displayItem.content}
                    </p>
                  </article>

                  <div
                    className="
                      flex flex-wrap items-center justify-between gap-3 rounded-xl border
                      border-border/70 bg-surface-secondary/35 px-4 py-3
                    "
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                      <UserRound
                        aria-hidden="true"
                        className="size-4 shrink-0 text-muted"
                        strokeWidth={1.75}
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-xs text-muted">联系方式</p>
                        {hasContact ? (
                          <p
                            className="
                              mt-0.5 text-sm font-medium break-all text-foreground select-all
                            "
                          >
                            {contact}
                          </p>
                        ) : (
                          <p className="mt-0.5 text-sm text-muted">匿名来信（未留联系方式）</p>
                        )}
                      </div>
                    </div>

                    {hasContact ? (
                      <Button
                        aria-label="复制来信联系方式"
                        className="min-w-28 justify-center"
                        size="sm"
                        type="button"
                        variant="secondary"
                        onPress={() => void handleCopyContact()}
                      >
                        {contactCopied ? (
                          <>
                            <Check
                              aria-hidden="true"
                              className="size-3.5 text-success"
                              strokeWidth={1.75}
                            />
                            已复制
                          </>
                        ) : (
                          <>
                            <Copy aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                            复制联系方式
                          </>
                        )}
                      </Button>
                    ) : null}
                  </div>
                </div>
              </Modal.Body>

              <Modal.Footer
                className="
                  mt-0! flex flex-wrap items-center justify-between gap-2 border-t
                  border-separator/80 pt-3.5
                "
              >
                <div className="flex items-center gap-1.5">
                  {showPager ? (
                    <>
                      <Button
                        aria-label="上一封来信"
                        isDisabled={!canPrev}
                        size="sm"
                        type="button"
                        variant="ghost"
                        onPress={onPrev}
                      >
                        <ChevronLeft aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                        上一封
                      </Button>
                      <Button
                        aria-label="下一封来信"
                        isDisabled={!canNext}
                        size="sm"
                        type="button"
                        variant="ghost"
                        onPress={onNext}
                      >
                        下一封
                        <ChevronRight aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                      </Button>
                    </>
                  ) : null}
                </div>

                <div className="flex items-center gap-2">
                  <Button
                    aria-label="复制来信正文"
                    className="min-w-26 justify-center"
                    size="sm"
                    type="button"
                    variant="tertiary"
                    onPress={() => void handleCopyContent()}
                  >
                    {contentCopied ? (
                      <>
                        <Check
                          aria-hidden="true"
                          className="size-3.5 text-success"
                          strokeWidth={1.75}
                        />
                        已复制正文
                      </>
                    ) : (
                      <>
                        <Copy aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                        复制正文
                      </>
                    )}
                  </Button>
                  <Button size="sm" type="button" variant="secondary" onPress={onClose}>
                    关闭
                  </Button>
                </div>
              </Modal.Footer>
            </>
          ) : null}
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
};
