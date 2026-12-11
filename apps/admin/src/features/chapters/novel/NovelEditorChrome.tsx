import { FileText, ImageOff, Rows3 } from 'lucide-react';
import { LayoutGroup } from 'motion/react';
import { useId, useState } from 'react';

import { MotionIndicator } from '@/components/motion/MotionIndicator';
import { cn } from '@/lib/tv';
import type { NovelEditorMode } from '@/stores/ui.store';

const EDITOR_MODE_TABS: ReadonlyArray<{
  readonly value: NovelEditorMode;
  readonly label: string;
  readonly icon: typeof FileText;
}> = [
  { value: 'paper', label: '稿纸', icon: FileText },
  { value: 'blocks', label: '逐段', icon: Rows3 },
];

export interface NovelEditorHeaderBarProps {
  textBlockCount: number | null;
  imageBlockCount: number | null;
  wordCount: number | null;
  isDirty?: boolean;
  mode: NovelEditorMode;
  onModeChange: (mode: NovelEditorMode) => void;
}

export const NovelEditorHeaderBar = ({
  textBlockCount,
  imageBlockCount,
  wordCount,
  isDirty = false,
  mode,
  onModeChange,
}: NovelEditorHeaderBarProps) => {
  const modeSwitchId = useId();

  return (
    <div
      className="
        flex flex-wrap items-center justify-between gap-2 border-b border-separator/70 pb-3 text-xs
      "
    >
      <div className="flex flex-wrap items-center gap-3 text-muted tabular-nums">
        <span>文本段 {textBlockCount ?? '\u2014'}</span>
        <span>插图 {imageBlockCount ?? '\u2014'}</span>
        <span
          className="font-medium text-foreground"
          data-testid={textBlockCount !== null ? 'novel-editor-word-count' : undefined}
        >
          共 {wordCount !== null ? wordCount.toLocaleString('zh-CN') : '\u2014'} 字
        </span>
        {isDirty ? (
          <span className="rounded-full bg-warning/15 px-2 py-0.5 text-2xs font-medium text-warning">
            有未保存修改
          </span>
        ) : null}
      </div>

      <LayoutGroup id={`novel-editor-mode-${modeSwitchId}`}>
        <div
          aria-label="小说编辑模式"
          className="
            inline-flex h-7 shrink-0 items-center rounded-lg border border-border/75
            bg-surface-secondary p-0.5
          "
          role="tablist"
        >
          {EDITOR_MODE_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = mode === tab.value;
            return (
              <button
                key={tab.value}
                aria-selected={active}
                className={cn(
                  `
                    relative inline-flex h-full items-center gap-1 rounded-md px-2.5 text-xs
                    font-medium whitespace-nowrap transition-colors duration-state
                    focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none
                  `,
                  active
                    ? 'text-foreground'
                    : `
                      text-muted
                      hover:text-foreground
                    `,
                )}
                role="tab"
                type="button"
                onClick={() => onModeChange(tab.value)}
              >
                {active ? (
                  <MotionIndicator
                    className="absolute inset-0 rounded-md bg-surface shadow-xs"
                    layoutId={`novel-editor-mode-pill-${modeSwitchId}`}
                  />
                ) : null}
                <span className="relative z-10 inline-flex items-center gap-1">
                  <Icon aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                  {tab.label}
                </span>
              </button>
            );
          })}
        </div>
      </LayoutGroup>
    </div>
  );
};

export const NovelImageThumbnail = ({
  previewUrl,
  imageKey,
}: {
  previewUrl: string | null;
  imageKey: string;
}) => {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  if (previewUrl === null || failedSrc === previewUrl) {
    return (
      <div
        className="
          flex size-16 shrink-0 items-center justify-center rounded-lg border border-border/70
          bg-surface-secondary text-muted
        "
      >
        <ImageOff aria-hidden="true" className="size-4 opacity-75" strokeWidth={1.5} />
      </div>
    );
  }

  return (
    <img
      alt={`插图 ${imageKey}`}
      className="
        size-16 shrink-0 rounded-lg border border-border/70 bg-surface-secondary object-cover
      "
      decoding="async"
      loading="lazy"
      src={previewUrl}
      onError={() => setFailedSrc(previewUrl)}
    />
  );
};
