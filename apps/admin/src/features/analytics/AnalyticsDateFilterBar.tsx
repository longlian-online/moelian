import { Button, toast } from '@heroui/react';
import { Calendar, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode, SyntheticEvent } from 'react';

import { cn } from '@/lib/tv';

import { validateCustomDateRange } from './date-range';
import type { AnalyticsDatePreset, ResolvedAnalyticsDateRange } from './date-range';

interface AnalyticsDateRangeChange {
  readonly preset: AnalyticsDatePreset;
  readonly start?: string;
  readonly end?: string;
}

export interface AnalyticsDateFilterBarProps {
  readonly range: ResolvedAnalyticsDateRange;
  readonly onDateRangeChange: (next: AnalyticsDateRangeChange) => void;
  readonly extraFilters?: ReactNode;
  readonly onRefresh?: () => void;
  readonly refreshing?: boolean;
  readonly className?: string;
}

interface CustomDateDraft {
  readonly baseKey: string;
  readonly start: string;
  readonly end: string;
}

const PRESET_OPTIONS: ReadonlyArray<{
  readonly value: AnalyticsDatePreset;
  readonly label: string;
}> = [
  { value: '7d', label: '近 7 天' },
  { value: '30d', label: '近 30 天' },
  { value: 'custom', label: '自定义' },
];

export const AnalyticsDateFilterBar = ({
  range,
  onDateRangeChange,
  extraFilters,
  onRefresh,
  refreshing = false,
  className,
}: AnalyticsDateFilterBarProps) => {
  const { preset, start, end } = range;
  const propKey = `${preset}:${start}:${end}`;
  const [customExpandedForKey, setCustomExpandedForKey] = useState<string | null>(null);
  const [draft, setDraft] = useState<CustomDateDraft | null>(null);

  const isCustomActive = preset === 'custom' || customExpandedForKey === propKey;
  const activePreset: AnalyticsDatePreset = isCustomActive ? 'custom' : preset;
  const activeDraft = draft?.baseKey === propKey ? draft : null;
  const draftStart = activeDraft?.start ?? start;
  const draftEnd = activeDraft?.end ?? end;

  const commitCustomRange = (nextStart: string, nextEnd: string): void => {
    const result = validateCustomDateRange(nextStart, nextEnd);
    if (!result.valid) {
      toast.danger(result.message);
      return;
    }
    setDraft(null);
    setCustomExpandedForKey(null);
    onDateRangeChange({ preset: 'custom', start: result.start, end: result.end });
  };

  const handleSelectPreset = (nextPreset: AnalyticsDatePreset): void => {
    if (nextPreset === 'custom') {
      setCustomExpandedForKey(propKey);
      setDraft({ baseKey: propKey, start, end });
      return;
    }
    setCustomExpandedForKey(null);
    setDraft(null);
    onDateRangeChange({ preset: nextPreset, start: undefined, end: undefined });
  };

  const handleCustomSubmit = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    commitCustomRange(draftStart, draftEnd);
  };

  return (
    <div
      className={cn(
        `
          flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border/80
          bg-surface px-3.5 py-3
        `,
        className,
      )}
    >
      <div className="flex flex-wrap items-center gap-2.5">
        <fieldset
          aria-label="日期范围预设"
          className="m-0 inline-flex rounded-xl border border-border/80 bg-surface-secondary p-1"
        >
          {PRESET_OPTIONS.map((option) => {
            const active = activePreset === option.value;
            return (
              <button
                key={option.value}
                aria-pressed={active}
                className={cn(
                  `
                    rounded-lg px-3 py-1 text-xs font-medium whitespace-nowrap transition-colors
                    focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none
                  `,
                  active
                    ? 'bg-surface text-foreground shadow-xs'
                    : `
                      text-muted
                      hover:text-foreground
                    `,
                )}
                type="button"
                onClick={() => handleSelectPreset(option.value)}
              >
                {option.label}
              </button>
            );
          })}
        </fieldset>

        {isCustomActive ? (
          <form className="flex flex-wrap items-center gap-1.5" onSubmit={handleCustomSubmit}>
            <input
              aria-label="开始日期"
              className="
                h-8 rounded-lg border border-border bg-surface-secondary/50 px-2.5 text-xs
                text-foreground tabular-nums
                focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none
              "
              type="date"
              value={draftStart}
              onChange={(event) =>
                setDraft({ baseKey: propKey, start: event.target.value, end: draftEnd })
              }
            />
            <span aria-hidden="true" className="text-xs text-muted">
              至
            </span>
            <input
              aria-label="结束日期"
              className="
                h-8 rounded-lg border border-border bg-surface-secondary/50 px-2.5 text-xs
                text-foreground tabular-nums
                focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none
              "
              type="date"
              value={draftEnd}
              onChange={(event) =>
                setDraft({ baseKey: propKey, start: draftStart, end: event.target.value })
              }
            />
            <Button size="sm" type="submit" variant="secondary">
              应用
            </Button>
          </form>
        ) : (
          <span className="inline-flex items-center gap-1.5 text-xs text-muted tabular-nums">
            <Calendar aria-hidden="true" className="size-3.5 opacity-75" strokeWidth={1.75} />
            <span>
              {start} ~ {end}
            </span>
          </span>
        )}

        {extraFilters !== undefined ? (
          <div className="flex flex-wrap items-center gap-2">{extraFilters}</div>
        ) : null}
      </div>

      {onRefresh !== undefined ? (
        <Button
          aria-label="刷新数据"
          className="shrink-0 whitespace-nowrap"
          isPending={refreshing}
          size="sm"
          type="button"
          variant="secondary"
          onPress={onRefresh}
        >
          <RefreshCw aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
          刷新
        </Button>
      ) : null}
    </div>
  );
};
