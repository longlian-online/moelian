import type { DateValue } from '@heroui/react';
import { Button, DateField, DateRangePicker, RangeCalendar, toast } from '@heroui/react';
import { parseDate } from '@internationalized/date';
import { Calendar, RefreshCw } from 'lucide-react';
import type { ReactNode } from 'react';
import { useState } from 'react';

import { cn } from '@/lib/tv';
import { formatSiteDate } from '@moelian/contracts/common';

import type { AnalyticsDatePreset, ResolvedAnalyticsDateRange } from './date-range';
import { validateCustomDateRange } from './date-range';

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

interface CalendarDateRange {
  start: DateValue;
  end: DateValue;
}

interface InvalidDateDraft {
  baseKey: string;
  value: CalendarDateRange;
}

const PRESET_OPTIONS: ReadonlyArray<{
  readonly value: AnalyticsDatePreset;
  readonly label: string;
}> = [
  { value: '7d', label: '近 7 天' },
  { value: '30d', label: '近 30 天' },
  { value: 'custom', label: '自定义' },
];

const parseSiteDateValue = (value: string): DateValue | null => {
  try {
    return parseDate(value);
  } catch {
    return null;
  }
};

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
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [invalidDraft, setInvalidDraft] = useState<InvalidDateDraft | null>(null);
  const [maxSiteDate] = useState<DateValue>(() => parseDate(formatSiteDate(new Date())));

  const isCustomActive = preset === 'custom' || customExpandedForKey === propKey;
  const activePreset: AnalyticsDatePreset = isCustomActive ? 'custom' : preset;
  const activeInvalidDraft = invalidDraft?.baseKey === propKey ? invalidDraft : null;

  const parsedStart = parseSiteDateValue(start);
  const parsedEnd = parseSiteDateValue(end);
  const propRangeValue: CalendarDateRange | null =
    parsedStart !== null && parsedEnd !== null ? { start: parsedStart, end: parsedEnd } : null;
  const pickerValue = activeInvalidDraft?.value ?? propRangeValue;

  const handleRangeChange = (nextValue: CalendarDateRange | null): void => {
    if (nextValue === null) {
      return;
    }
    const nextStart = nextValue.start.toString();
    const nextEnd = nextValue.end.toString();
    const result = validateCustomDateRange(nextStart, nextEnd);
    if (!result.valid) {
      setInvalidDraft({ baseKey: propKey, value: nextValue });
      toast.danger(result.message);
      return;
    }
    setInvalidDraft(null);
    setCustomExpandedForKey(null);
    setPopoverOpen(false);
    onDateRangeChange({ preset: 'custom', start: result.start, end: result.end });
  };

  const handleSelectPreset = (nextPreset: AnalyticsDatePreset): void => {
    if (nextPreset === 'custom') {
      if (isCustomActive) {
        setPopoverOpen((prev) => !prev);
        return;
      }
      setCustomExpandedForKey(propKey);
      setInvalidDraft(null);
      setPopoverOpen(true);
      return;
    }
    setCustomExpandedForKey(null);
    setInvalidDraft(null);
    setPopoverOpen(false);
    onDateRangeChange({ preset: nextPreset, start: undefined, end: undefined });
  };

  return (
    <div
      className={cn(
        !bare && 'rounded-2xl border border-border/80 bg-surface px-3.5 py-2.5',
        className,
      )}
    >
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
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

          <DateRangePicker
            aria-label="统计日期范围"
            className="w-fit"
            endName="endDate"
            firstDayOfWeek="mon"
            isInvalid={activeInvalidDraft !== null}
            isOpen={popoverOpen}
            maxValue={maxSiteDate}
            shouldForceLeadingZeros
            startName="startDate"
            value={pickerValue}
            onChange={handleRangeChange}
            onOpenChange={setPopoverOpen}
          >
            <DateField.Group
              className={cn(
                `
                  h-8 rounded-xl border ps-2.5 pe-1.5 text-xs tabular-nums
                  transition-[background-color,border-color,color,box-shadow] duration-state
                `,
                isCustomActive
                  ? `
                    border-accent/55 bg-surface text-foreground shadow-xs
                    hover:border-accent/75 hover:bg-surface
                  `
                  : `
                    border-transparent bg-surface-secondary/75 text-muted
                    hover:bg-surface-secondary
                  `,
              )}
              data-custom-active={isCustomActive ? 'true' : 'false'}
              variant="secondary"
            >
              <DateField.Input
                className="
                  p-0 text-xs
                  sm:text-xs
                "
                slot="start"
              >
                {(segment) => <DateField.Segment segment={segment} />}
              </DateField.Input>
              <DateRangePicker.RangeSeparator className="px-1.5 text-xs text-muted">
                ~
              </DateRangePicker.RangeSeparator>
              <DateField.Input
                className="
                  p-0 text-xs
                  sm:text-xs
                "
                slot="end"
              >
                {(segment) => <DateField.Segment segment={segment} />}
              </DateField.Input>
              <DateField.Suffix className="ms-1.5 me-0">
                <DateRangePicker.Trigger
                  aria-label="打开日期选择日历"
                  className={cn(
                    `
                      size-6 justify-center rounded-lg p-0
                      focus-visible:ring-offset-0
                    `,
                    isCustomActive
                      ? `
                        text-accent
                        hover:bg-accent-soft/60
                      `
                      : `
                        text-muted/80
                        hover:bg-surface/80 hover:text-foreground
                      `,
                  )}
                >
                  <DateRangePicker.TriggerIndicator>
                    <Calendar aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                  </DateRangePicker.TriggerIndicator>
                </DateRangePicker.Trigger>
              </DateField.Suffix>
            </DateField.Group>

            <DateRangePicker.Popover
              className="border border-border/80 bg-overlay p-3 shadow-overlay"
              placement="bottom start"
            >
              <RangeCalendar
                aria-label="选择统计日期区间"
                firstDayOfWeek="mon"
                maxValue={maxSiteDate}
              >
                <RangeCalendar.Header>
                  <RangeCalendar.YearPickerTrigger>
                    <RangeCalendar.YearPickerTriggerHeading />
                    <RangeCalendar.YearPickerTriggerIndicator />
                  </RangeCalendar.YearPickerTrigger>
                  <RangeCalendar.NavButton slot="previous" />
                  <RangeCalendar.NavButton slot="next" />
                </RangeCalendar.Header>
                <RangeCalendar.Grid>
                  <RangeCalendar.GridHeader>
                    {(day) => <RangeCalendar.HeaderCell>{day}</RangeCalendar.HeaderCell>}
                  </RangeCalendar.GridHeader>
                  <RangeCalendar.GridBody>
                    {(date) => <RangeCalendar.Cell date={date} />}
                  </RangeCalendar.GridBody>
                </RangeCalendar.Grid>
                <RangeCalendar.YearPickerGrid className="studio-scrollbar-auto">
                  <RangeCalendar.YearPickerGridBody>
                    {({ year }) => <RangeCalendar.YearPickerCell year={year} />}
                  </RangeCalendar.YearPickerGridBody>
                </RangeCalendar.YearPickerGrid>
              </RangeCalendar>
            </DateRangePicker.Popover>
          </DateRangePicker>

          {extraFilters !== undefined ? (
            <div className="flex flex-wrap items-center gap-2">{extraFilters}</div>
          ) : null}
        </div>

        {rightSlot !== undefined || onRefresh !== undefined ? (
          <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
            {rightSlot}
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
        ) : null}
      </div>
    </div>
  );
};
