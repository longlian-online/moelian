import { Skeleton } from '@heroui/react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { ResponsiveContainer } from 'recharts';

import { cn } from '@/lib/tv';

import { ChartSurfaceContext } from './chart-surface-context';
import { EmptyState } from './EmptyState';

export const CHART_COLORS = [
  'var(--chart-1)',
  'var(--chart-2)',
  'var(--chart-3)',
  'var(--chart-4)',
  'var(--chart-5)',
] as const;

export interface ChartContainerProps {
  readonly height?: number;
  readonly loading?: boolean;
  readonly empty?: boolean;
  readonly emptyTitle?: string;
  readonly emptyDescription?: string;
  readonly className?: string;
  readonly children: ReactNode;
}

const DEFAULT_CHART_HEIGHT = 280;
const INITIAL_CHART_WIDTH = 640;

export const ChartContainer = ({
  height = DEFAULT_CHART_HEIGHT,
  loading = false,
  empty = false,
  emptyTitle = '暂无趋势数据',
  emptyDescription = '调整筛选时间或等待新的阅读记录产生。',
  className,
  children,
}: ChartContainerProps) => {
  'use no memo';

  const [surfaceElement, setSurfaceElement] = useState<HTMLDivElement | null>(null);
  const rootClassName = cn('w-full min-w-0 tabular-nums', className);

  if (loading) {
    return (
      <div
        className={cn('studio-fade-in', rootClassName)}
        data-testid="chart-container-loading"
        style={{ height }}
      >
        <Skeleton className="size-full rounded-xl" />
      </div>
    );
  }

  if (empty) {
    return (
      <div
        className={cn(
          `
            flex items-center justify-center rounded-xl border border-dashed border-border/70
            bg-surface-secondary/40 studio-fade-in
          `,
          rootClassName,
        )}
        data-testid="chart-container-empty"
        style={{ height }}
      >
        <EmptyState compact description={emptyDescription} title={emptyTitle} />
      </div>
    );
  }

  return (
    <ChartSurfaceContext value={surfaceElement}>
      <div
        ref={setSurfaceElement}
        className={cn('studio-fade-in', rootClassName)}
        style={{ height }}
      >
        <ResponsiveContainer
          height={height}
          initialDimension={{ width: INITIAL_CHART_WIDTH, height }}
          width="100%"
        >
          {children}
        </ResponsiveContainer>
      </div>
    </ChartSurfaceContext>
  );
};
