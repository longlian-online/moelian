import { Card } from '@heroui/react';
import { useState } from 'react';
import type { ReactNode } from 'react';

import { IconBadge } from '@/components/IconBadge';
import { cn } from '@/lib/tv';

export interface ChartPortalCardProps {
  icon: ReactNode;
  title: string;
  titleSuffix?: ReactNode;
  headerAction?: ReactNode;
  portalTestId: string;
  compact?: boolean;
  children: (portalContainer: HTMLDivElement | null) => ReactNode;
}

export const ChartPortalCard = ({
  icon,
  title,
  titleSuffix,
  headerAction,
  portalTestId,
  compact = false,
  children,
}: ChartPortalCardProps) => {
  const [portalContainer, setPortalContainer] = useState<HTMLDivElement | null>(null);

  return (
    <div className="relative h-full min-w-0">
      <Card className="h-full overflow-hidden border border-border/80 bg-surface">
        <Card.Header
          className={cn(
            'flex flex-row flex-wrap items-center justify-between gap-2.5',
            compact && 'px-4 pt-3.5 pb-1',
          )}
        >
          <div className="flex min-w-0 items-center gap-2">
            <IconBadge icon={icon} size="sm" tone="accent" />
            <Card.Title className={compact ? 'text-sm' : undefined}>{title}</Card.Title>
            {titleSuffix}
          </div>
          {headerAction}
        </Card.Header>
        <Card.Content className={compact ? 'px-3 pt-1 pb-3' : undefined}>
          {children(portalContainer)}
        </Card.Content>
      </Card>

      <div
        ref={setPortalContainer}
        className="pointer-events-none absolute inset-0 z-30 overflow-visible"
        data-testid={portalTestId}
      />
    </div>
  );
};
