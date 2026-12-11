import { Button } from '@heroui/react';
import { AlertCircle, RotateCw } from 'lucide-react';

import { resolveOrpcErrorMessage } from '@/lib/orpc/error';
import { tv } from '@/lib/tv';

export interface ErrorStateProps {
  title?: string;
  description?: string;
  error?: unknown;
  onRetry?: () => void;
  retryLabel?: string;
  compact?: boolean;
  className?: string;
}

const DEFAULT_TITLE = '加载失败';
const DEFAULT_DESCRIPTION = '请稍后重试';
const DEFAULT_RETRY_LABEL = '重试';
const MAX_ERROR_MESSAGE_LENGTH = 160;

const truncateErrorMessage = (message: string): string => {
  const firstLine = message.split('\n')[0]?.trim() ?? '';
  if (firstLine.length === 0) {
    return DEFAULT_DESCRIPTION;
  }
  return firstLine.length > MAX_ERROR_MESSAGE_LENGTH
    ? `${firstLine.slice(0, MAX_ERROR_MESSAGE_LENGTH)}…`
    : firstLine;
};

const resolveErrorDescription = (description: string | undefined, error: unknown): string => {
  if (description !== undefined && description.trim().length > 0) {
    return description;
  }
  return truncateErrorMessage(resolveOrpcErrorMessage(error, DEFAULT_DESCRIPTION));
};

const errorStateVariants = tv({
  slots: {
    root: 'flex flex-col items-center justify-center text-center',
    iconWrap: `
      flex items-center justify-center rounded-full border border-danger/20 bg-danger-soft
      text-danger-soft-foreground
    `,
    title: 'font-medium text-foreground',
    description: 'max-w-sm text-muted',
    action: 'mt-4',
  },
  variants: {
    compact: {
      false: {
        root: 'px-6 py-12',
        iconWrap: 'mb-3.5 size-12',
        title: 'text-base',
        description: 'mt-1.5 text-sm/relaxed',
      },
      true: {
        root: 'px-4 py-7',
        iconWrap: 'mb-2.5 size-10',
        title: 'text-sm',
        description: 'mt-1 text-xs/relaxed',
        action: 'mt-3',
      },
    },
  },
  defaultVariants: {
    compact: false,
  },
});

export const ErrorState = ({
  title = DEFAULT_TITLE,
  description,
  error,
  onRetry,
  retryLabel = DEFAULT_RETRY_LABEL,
  compact = false,
  className,
}: ErrorStateProps) => {
  const styles = errorStateVariants({ compact });
  const message = resolveErrorDescription(description, error);

  return (
    <div className={styles.root({ className })} role="alert">
      <div className={styles.iconWrap()}>
        <AlertCircle aria-hidden="true" className="size-5" strokeWidth={1.5} />
      </div>
      <p className={styles.title()}>{title}</p>
      <p className={styles.description()}>{message}</p>
      {onRetry ? (
        <div className={styles.action()}>
          <Button size="sm" variant="secondary" onPress={onRetry}>
            <RotateCw aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
            {retryLabel}
          </Button>
        </div>
      ) : null}
    </div>
  );
};
