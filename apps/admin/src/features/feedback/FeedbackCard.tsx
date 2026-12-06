import { Button, Card, toast } from '@heroui/react';
import { Check, Copy, Mail, Maximize2 } from 'lucide-react';

import { TruncatedText } from '@/components/TruncatedText';
import { cn } from '@/lib/tv';
import { useCopyFeedback } from '@/lib/ui-hooks';
import type { AdminFeedbackListItem } from '@moelian/contracts/admin';
import { formatSiteDateTime } from '@moelian/contracts/common';

export interface FeedbackCardProps {
  readonly item: AdminFeedbackListItem;
  readonly onOpenDetail?: (item: AdminFeedbackListItem) => void;
}

export const FeedbackCard = ({ item, onOpenDetail }: FeedbackCardProps) => {
  const { copiedKey, copy } = useCopyFeedback<'contact'>();
  const copied = copiedKey === 'contact';

  const contact = item.contact?.trim() ?? '';
  const hasContact = contact.length > 0;

  const handleCopyContact = async (): Promise<void> => {
    if (!hasContact) {
      return;
    }
    const ok = await copy('contact', contact);
    if (!ok) {
      toast.danger('复制失败，请手动复制');
      return;
    }
    toast.success('已复制联系方式');
  };

  return (
    <Card
      className={cn(
        'gap-0 overflow-hidden border border-border/80 bg-surface p-0 shadow-xs',
        onOpenDetail !== undefined &&
          `
            transition-[border-color,box-shadow] duration-state
            hover:border-accent/35 hover:shadow-sm
          `,
      )}
    >
      <Card.Header
        className="
          flex min-h-13 flex-row flex-wrap items-center justify-between gap-2.5 border-b
          border-separator/70 bg-surface-secondary/35 px-4 py-2.5
        "
      >
        <div className="flex items-center gap-2 text-xs text-muted">
          <Mail aria-hidden="true" className="size-3.5 shrink-0 text-accent" strokeWidth={1.75} />
          <time className="font-medium text-foreground/85 tabular-nums" dateTime={item.createdAt}>
            {formatSiteDateTime(item.createdAt, 'minute')}
          </time>
          <span className="text-muted/70 tabular-nums">#{item.id}</span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {hasContact ? (
            <>
              <TruncatedText
                className="
                  rounded-lg border border-border/70 bg-surface px-2.5 py-1 text-xs text-foreground
                  select-all
                "
                text={contact}
                wrapperClassName="
                  max-w-xs
                  sm:max-w-sm
                "
              />
              <Button
                aria-label={`复制第 ${item.id} 条来信联系方式`}
                className="min-w-28 justify-center"
                size="sm"
                type="button"
                variant="secondary"
                onPress={() => void handleCopyContact()}
              >
                {copied ? (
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
            </>
          ) : (
            <span className="text-xs text-muted">匿名来信（未留联系方式）</span>
          )}

          {onOpenDetail !== undefined ? (
            <Button
              aria-label={`查看第 ${item.id} 条来信详情`}
              size="sm"
              type="button"
              variant="ghost"
              onPress={() => onOpenDetail(item)}
            >
              <Maximize2 aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
              详情
            </Button>
          ) : null}
        </div>
      </Card.Header>

      {onOpenDetail !== undefined ? (
        <Card.Content className="gap-0 p-0">
          <button
            aria-label={`打开第 ${item.id} 条来信全文弹窗`}
            className="
              block w-full cursor-pointer px-4 py-3.5 text-left transition-colors duration-state
              hover:bg-surface-secondary/20
              focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent
            "
            type="button"
            onClick={() => onOpenDetail(item)}
          >
            <span
              className="
                line-clamp-4 text-sm/relaxed wrap-break-word whitespace-pre-line text-foreground
              "
            >
              {item.content}
            </span>
          </button>
        </Card.Content>
      ) : (
        <Card.Content className="gap-0 px-4 py-3.5">
          <p className="text-sm/relaxed wrap-break-word whitespace-pre-line text-foreground">
            {item.content}
          </p>
        </Card.Content>
      )}
    </Card>
  );
};
