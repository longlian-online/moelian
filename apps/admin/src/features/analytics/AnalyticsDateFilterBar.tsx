import { Button, toast } from '@heroui/react';
import { Calendar, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode, SyntheticEvent } from 'react';

import { cn } from '@/lib/tv';

import { validateCustomDateRange } from './date-range';
import type { AnalyticsDatePreset, ResolvedAnalyticsDateRange } from './date-range';

interface AnalyticsDateRangeChange {
  preset: AnalyticsDatePreset;
  start?: string;
  end?: string;
}

export interface AnalyticsDateFilterBarProps {
  range: ResolvedAnalyticsDateRange;
  onDateRangeChange: (next: AnalyticsDateRangeChange) => void;
  extraFilters?: ReactNode;
  rightSlot?: ReactNode;
  onRefresh?: () => void;
  refreshing?: boolean;
  bare?: boolean;
  className?: string;
}

interface CustomDateDraft {
  baseKey: string;
  start: string;
  end: string;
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
  rightSlot,
  onRefresh,
  refreshing = false,
  bare = false,
  className,
}: AnalyticsDateFilterBarProps) => {
  const { preset, start, end } = range;
  const propKey = `${preset}:${start}:${end}`;
  const [customExpandedForKey, setCustomExpandedForKey] = useState<string | null>(null);
  const [draft, setDraft] = useState<CustomDateDraft | null>(null);

  const isCustomActive = preset === 'custom' || customExpandedForKey === propKey;
  const activePreset: AnalyticsDatePreset = isCustomActive ? 'custom' : preset;
  const canInlineRightSlot = rightSlot !== undefined && !isCustomActive;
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
        '@container',
        !bare && 'rounded-2xl border border-border/80 bg-surface px-3.5 py-2.5',
        className,
      )}
    >
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="order-1 flex flex-wrap items-center gap-2.5">
          <fieldset
            aria-label="日期范围预设"
            className="
              m-0 inline-flex h-8 items-center rounded-xl border border-border/75
              bg-surface-secondary p-0.5
            "
          >
            {PRESET_OPTIONS.map((option) => {
              const active = activePreset === option.value;
              return (
                <button
                  key={option.value}
                  aria-pressed={active}
                  className={cn(
                    `
                      inline-flex h-full items-center rounded-lg px-2.5 text-xs font-medium
                      whitespace-nowrap transition-colors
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
              <div
                className="
                  inline-flex h-8 items-center gap-1.5 rounded-xl border border-border/75
                  bg-surface-secondary/80 px-2.5
                  focus-within:border-accent/60 focus-within:ring-2 focus-within:ring-focus/20
                "
              >
                <input
                  aria-label="开始日期"
                  className="
                    h-full bg-transparent text-xs text-foreground tabular-nums outline-none
                  "
                  type="date"
                  value={draftStart}
                  onChange={(event) =>
                    setDraft({ baseKey: propKey, start: event.target.value, end: draftEnd })
                  }
                />
                <span aria-hidden="true" className="text-xs text-muted">
                  ~
                </span>
                <input
                  aria-label="结束日期"
                  className="
                    h-full bg-transparent text-xs text-foreground tabular-nums outline-none
                  "
                  type="date"
                  value={draftEnd}
                  onChange={(event) =>
                    setDraft({ baseKey: propKey, start: draftStart, end: event.target.value })
                  }
                />
              </div>
              <Button size="sm" type="submit" variant="secondary">
                应用
              </Button>
            </form>
          ) : (
            <span
              className="
                inline-flex h-8 items-center gap-1.5 rounded-xl bg-surface-secondary/65 px-2.5
                text-xs text-muted tabular-nums
              "
            >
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

        {rightSlot !== undefined ? (
          <div
            className={cn(
              `
                peer order-3 flex basis-full flex-wrap items-center gap-2
                empty:hidden
              `,
              canInlineRightSlot &&
                '@[84rem]:order-2 @[84rem]:ml-auto @[84rem]:basis-auto @[84rem]:justify-end',
            )}
          >
            {rightSlot}
          </div>
        ) : null}

        {onRefresh !== undefined ? (
          <Button
            aria-label="刷新数据"
            className={cn(
              'order-2 ml-auto shrink-0 whitespace-nowrap',
              canInlineRightSlot &&
                `
                  @[84rem]:order-3
                  @[84rem]:peer-not-empty:ml-0
                `,
            )}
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
    </div>
  );
};
