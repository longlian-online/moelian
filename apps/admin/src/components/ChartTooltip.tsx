import { use, useLayoutEffect, useRef } from 'react';

import { cn } from '@/lib/tv';

import { ChartSurfaceContext } from './chart-surface-context';

export interface ChartTooltipPayloadItem {
  readonly name?: string | number;
  readonly value?: number | string | ReadonlyArray<number | string>;
  readonly color?: string;
  readonly dataKey?: string | number;
  readonly unit?: string;
}

export interface ChartTooltipProps {
  readonly active?: boolean;
  readonly label?: string | number;
  readonly payload?: ReadonlyArray<ChartTooltipPayloadItem>;
  readonly coordinate?: { readonly x?: number; readonly y?: number };
  readonly portal?: HTMLElement | null;
  readonly labelFormatter?: (label: string | number) => string;
  readonly valueFormatter?: (value: number | string, item: ChartTooltipPayloadItem) => string;
  readonly className?: string;
}

const PORTAL_OFFSET_X = 14;
const VIEWPORT_EDGE_MARGIN = 12;

const formatRawValue = (
  raw: ChartTooltipPayloadItem['value'],
  item: ChartTooltipPayloadItem,
  valueFormatter?: ChartTooltipProps['valueFormatter'],
): string => {
  if (raw === undefined) {
    return '-';
  }
  if (Array.isArray(raw)) {
    return raw.map((part) => String(part)).join(' ~ ');
  }
  const scalar = raw as number | string;
  if (valueFormatter !== undefined) {
    return valueFormatter(scalar, item);
  }
  const formatted = typeof scalar === 'number' ? scalar.toLocaleString('zh-CN') : scalar;
  return item.unit ? `${formatted}${item.unit}` : formatted;
};

export const ChartTooltip = ({
  active = false,
  label,
  payload,
  coordinate,
  portal,
  labelFormatter,
  valueFormatter,
  className,
}: ChartTooltipProps) => {
  const chartSurface = use(ChartSurfaceContext);
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const isPortaled = portal instanceof HTMLElement;

  useLayoutEffect(() => {
    const node = tooltipRef.current;
    if (
      !active ||
      node === null ||
      !isPortaled ||
      chartSurface === null ||
      coordinate?.x === undefined ||
      coordinate.y === undefined
    ) {
      return;
    }

    const chartRect = chartSurface.getBoundingClientRect();
    const portalRect = portal.getBoundingClientRect();
    const anchorX = chartRect.left - portalRect.left + coordinate.x;
    const anchorY = chartRect.top - portalRect.top + coordinate.y;
    const tooltipWidth = node.offsetWidth || 168;
    const tooltipHeight = node.offsetHeight || 72;
    const projectedRight = chartRect.left + coordinate.x + PORTAL_OFFSET_X + tooltipWidth;
    const xOffset =
      projectedRight > window.innerWidth - VIEWPORT_EDGE_MARGIN
        ? -(tooltipWidth + PORTAL_OFFSET_X)
        : PORTAL_OFFSET_X;
    const minY = -anchorY + 4;
    const maxY = chartRect.bottom - portalRect.top - tooltipHeight - anchorY;
    const yOffset = Math.max(minY, Math.min(-tooltipHeight / 2, maxY));

    node.style.transform = `translate3d(${Math.round(anchorX + xOffset)}px, ${Math.round(anchorY + yOffset)}px, 0)`;
  }, [active, chartSurface, coordinate?.x, coordinate?.y, isPortaled, portal]);

  if (!active || payload === undefined || payload.length === 0) {
    return null;
  }

  const formattedLabel =
    label === undefined
      ? null
      : labelFormatter !== undefined
        ? labelFormatter(label)
        : String(label);

  return (
    <div
      ref={tooltipRef}
      className={cn(
        `
          min-w-36 rounded-xl border border-border bg-overlay px-3.5 py-2.5 text-xs
          text-overlay-foreground tabular-nums shadow-overlay
        `,
        isPortaled && 'pointer-events-none absolute top-0 left-0 z-30 will-change-transform',
        className,
      )}
      data-testid="chart-tooltip"
    >
      {formattedLabel !== null ? (
        <p className="mb-1.5 border-b border-separator/80 pb-1 font-medium text-foreground">
          {formattedLabel}
        </p>
      ) : null}
      <ul className="flex flex-col gap-1">
        {payload.map((item) => {
          const itemKey = String(item.dataKey ?? item.name ?? 'series');
          const seriesName = item.name !== undefined ? String(item.name) : itemKey;
          return (
            <li key={itemKey} className="flex items-center justify-between gap-4">
              <span className="flex items-center gap-1.5 text-muted">
                <span
                  aria-hidden="true"
                  className="size-2 shrink-0 rounded-full"
                  style={{ backgroundColor: item.color ?? 'var(--chart-1)' }}
                />
                <span>{seriesName}</span>
              </span>
              <span className="font-medium text-foreground">
                {formatRawValue(item.value, item, valueFormatter)}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
};
