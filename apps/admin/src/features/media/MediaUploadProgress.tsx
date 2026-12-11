import { Button, Label, ProgressBar } from '@heroui/react';
import { X } from 'lucide-react';

import type { UploadProgress } from './useStagedMedia';

export interface MediaUploadProgressProps {
  progress: UploadProgress | null;
  label: string;
  ariaLabel: string;
  onAbort?: () => void;
}

export const MediaUploadProgress = ({
  progress,
  label,
  ariaLabel,
  onAbort,
}: MediaUploadProgressProps) => {
  if (progress === null) {
    return null;
  }

  const bar = (
    <ProgressBar aria-label={ariaLabel} color="accent" size="sm" value={progress.percent}>
      <Label className="text-xs text-muted">
        {label}（{progress.speed}）
      </Label>
      <ProgressBar.Output className="text-xs tabular-nums" />
      <ProgressBar.Track>
        <ProgressBar.Fill />
      </ProgressBar.Track>
    </ProgressBar>
  );

  if (onAbort === undefined) {
    return bar;
  }

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-separator bg-surface-secondary/50 p-3">
      {bar}
      <Button className="self-end" size="sm" type="button" variant="tertiary" onPress={onAbort}>
        <X aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
        取消上传
      </Button>
    </div>
  );
};
