import { Button, Card, toast } from '@heroui/react';
import { Check, Copy, Mail } from 'lucide-react';

import { useCopyFeedback } from '@/lib/ui-hooks';
import type { AdminFeedbackListItem } from '@moelian/contracts/admin';
import { formatSiteDateTime } from '@moelian/contracts/common';

export interface FeedbackCardProps {
  readonly item: AdminFeedbackListItem;
}

export const FeedbackCard = ({ item }: FeedbackCardProps) => {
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
    <Card className="border border-border/80 bg-surface p-0 shadow-xs">
      <Card.Header
        className="
          flex flex-row flex-wrap items-center justify-between gap-3 border-b border-separator/70
          bg-surface-secondary/35 px-5 py-3
        "
      >
        <div className="flex items-center gap-2 text-xs text-muted">
          <Mail aria-hidden="true" className="size-3.5 shrink-0 text-accent" strokeWidth={1.75} />
          <time className="font-medium text-foreground/85 tabular-nums">
            {formatSiteDateTime(item.createdAt, 'minute')}
          </time>
          <span className="text-muted/70 tabular-nums">#{item.id}</span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {hasContact ? (
            <>
              <span
                className="
                  max-w-xs truncate rounded-lg border border-border/70 bg-surface px-2.5 py-1
                  text-xs text-foreground select-all
                  sm:max-w-sm
                "
              >
                {contact}
              </span>
              <Button
                aria-label={`复制第 ${item.id} 条来信联系方式`}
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
        </div>
      </Card.Header>

      <Card.Content className="px-5 py-4">
        <p className="text-base/relaxed wrap-break-word whitespace-pre-line text-foreground">
          {item.content}
        </p>
      </Card.Content>
    </Card>
  );
};
